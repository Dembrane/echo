import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { ConflictError, UnavailableError } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { and, eq, gt, gte, or } from "drizzle-orm";
import type { Auth } from "./auth";

const { auth_user: users, auth_session: sessions, auth_two_factor: factors } = schema;
const CONFIRM_MS = 10 * 60_000;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type User = Pick<typeof users.$inferSelect, "id" | "email" | "emailVerified"> & {
  twoFactorEnabled?: boolean | null | undefined;
};
type Session = {
  id: string;
  createdAt: Date | string;
  expiresAt: Date | string;
  secondFactor?: boolean | null | undefined;
  accountConfirmedAt?: Date | null | undefined;
  staffConfirmedAt?: Date | null | undefined;
};

/** A switch of session, address or factor must stop a pending action. This
 * identifier cannot authenticate a request, sign anyone in or serve as a code. */
function challenge(id: string, user: User) {
  const method = user.twoFactorEnabled ? ("totp" as const) : ("email" as const);
  const session = createHash("sha256")
    .update(JSON.stringify(["account-confirmation", id, user.id, user.email, method]))
    .digest("hex");
  return { session, method };
}

/** A recent sign-in counts only if it satisfied the current factors. Never
 * count activity, session renewal or a customer check as staff verification. */
export function accountProof(user: User, session: Session, now: number) {
  if (user.emailVerified !== true || !user.email || !session.id) return {};
  const start = new Date(session.createdAt).getTime();
  const end = new Date(session.expiresAt).getTime();
  if (!(start <= now && now < end)) return {};
  const passed = session.secondFactor === true;
  const valid = (t: number) => (t >= start && t <= now ? t : 0);
  const last = Math.max(
    !user.twoFactorEnabled || passed ? start : 0,
    valid(session.accountConfirmedAt?.getTime() ?? 0),
    passed ? valid(session.staffConfirmedAt?.getTime() ?? 0) : 0,
  );
  return {
    accountChallenge: challenge(session.id, user),
    accountConfirmedUntil: last ? Math.min(last + CONFIRM_MS, end) : 0,
  };
}

type Target = { userId: string; sessionId: string; binding: string };
export const clearAccountCode = { accountCodeDigest: null, accountCodeExpiresAt: null };

/** Both kinds of confirmation lock the factor first. A code accepted on one
 * path cannot also renew another browser or cross over into staff access. */
export async function recentlyConfirmed(tx: Tx, userId: string, now: Date) {
  const since = new Date(now.getTime() - 90_000);
  const [recent] = await tx
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        or(gte(sessions.staffConfirmedAt, since), gte(sessions.accountConfirmedAt, since)),
      ),
    )
    .limit(1);
  return Boolean(recent);
}

async function lockTarget(tx: Tx, target: Target) {
  const { userId, sessionId, binding } = target;
  const [factor] = await tx
    .select({ secret: factors.secret })
    .from(factors)
    .where(and(eq(factors.userId, userId), eq(factors.verified, true)))
    .for("update");
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
  const [session] = await tx
    .select({
      accountCodeDigest: sessions.accountCodeDigest,
      accountCodeExpiresAt: sessions.accountCodeExpiresAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.id, sessionId),
        eq(sessions.userId, userId),
        eq(sessions.held, false),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .for("update");
  if (
    !user?.emailVerified ||
    !session ||
    session.expiresAt.getTime() <= Date.now() ||
    Boolean(user.twoFactorEnabled) !== Boolean(factor) ||
    challenge(sessionId, user).session !== binding
  )
    throw new ConflictError("auth.confirmation_changed");
  return { email: user.email, session, factor };
}

export function accountConfirmation(
  auth: Pick<Auth, "$context">,
  db: Db,
  totpMatches: (secret: string, code: string) => Promise<boolean>,
) {
  const digest = async (target: Target, expires: Date, code: string) =>
    createHmac("sha256", (await auth.$context).secret)
      .update(JSON.stringify(["account-code", target.binding, expires.getTime(), code]))
      .digest();

  return {
    /** Send only to the verified address read under lock. A new code replaces
     * only this browser's code. No network call holds the transaction open. */
    async issueAccountCode(target: Target, send: (email: string, code: string) => Promise<void>) {
      const code = String(randomInt(1_000_000)).padStart(6, "0");
      const { email, hash } = await db.transaction(async (tx) => {
        const { email, session, factor } = await lockTarget(tx, target);
        if (factor) throw new ConflictError("auth.confirmation_changed");
        const expires = new Date(Math.min(Date.now() + CONFIRM_MS, session.expiresAt.getTime()));
        const hash = (await digest(target, expires, code)).toString("hex");
        await tx
          .update(sessions)
          .set({ accountCodeDigest: hash, accountCodeExpiresAt: expires })
          .where(eq(sessions.id, target.sessionId));
        return { email, hash };
      });
      try {
        await send(email, code);
      } catch {
        // A delayed failure must never invalidate a newer delivery.
        await db
          .update(sessions)
          .set(clearAccountCode)
          .where(and(eq(sessions.id, target.sessionId), eq(sessions.accountCodeDigest, hash)));
        throw new UnavailableError("internal.unavailable");
      }
    },

    async confirmAccountSession(target: Target, code: string): Promise<boolean> {
      if (!/^\d{6}$/.test(code)) return false;
      return db.transaction(async (tx) => {
        const { session, factor } = await lockTarget(tx, target);
        const now = new Date();
        if (factor) {
          if (
            !(await totpMatches(factor.secret, code)) ||
            (await recentlyConfirmed(tx, target.userId, now))
          )
            return false;
        } else {
          const { accountCodeDigest: hash, accountCodeExpiresAt: expires } = session;
          if (
            !hash ||
            !expires ||
            expires <= now ||
            !/^[a-f0-9]{64}$/.test(hash) ||
            !timingSafeEqual(Buffer.from(hash, "hex"), await digest(target, expires, code))
          )
            return false;
        }
        await tx
          .update(sessions)
          .set({ ...clearAccountCode, accountConfirmedAt: now })
          .where(eq(sessions.id, target.sessionId));
        return true;
      });
    },
  };
}
