import { keyStaffPolicies, type StaffPolicy, staffForRequest } from "@dembrane/access";
import { staffKeyClaims } from "@dembrane/accounts";
import { accountProof, type StaffSessionTimes, staffWindow } from "@dembrane/auth";
import { ConflictError } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { findUsableStaffKey, STAFF_KEY_PREFIX } from "@dembrane/staff";
import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { Deps, Env, Signed } from "../deps";

/**
 * Reads the session (cookie or bearer token) once per request and exposes the principal.
 * Routes that need a user call requireUser. A retry bound to a different sign-in stops here.
 * Staff standing from a sign-in needs a session that passed the second factor and is under a
 * day old (staffSession). Read-level policies count only on a request that changes nothing.
 * A staff API key is held to its hard expiry and acts with its scope only, within what its
 * staff member holds: it is never the blanket staff flag, so it reaches no customer data
 * through staff bypasses. It works only while its holder is staff.
 */
export function session(deps: Deps): MiddlewareHandler<Env> {
  return async (c, next) => {
    const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    if (bearer?.startsWith(STAFF_KEY_PREFIX)) {
      // A hashed key is nobody's session: it is this key or nothing, and a fault is nothing.
      const keyed = await staffKeyPrincipal(deps, bearer).catch((err: unknown) => {
        deps.logger.warn({ err }, "staff API key not checked");
        return null;
      });
      if (c.req.header("x-confirmation-session") !== undefined)
        throw new ConflictError("auth.confirmation_changed");
      c.set("principal", forRequest(keyed, c.req.method, c.req.path));
      await next();
      return;
    }
    let principal: Signed | null = null;
    const found = await deps.auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
    const key = found
      ? staffKeyClaims(found.session.userAgent, new Date(found.session.createdAt))
      : null;
    const legacy = found && key ? { id: found.session.id, kind: "legacy" as const } : undefined;
    // A held session is a sign-in still waiting for the person to replace their sessions on
    // other browsers (auth/overlap.ts): until then it is nobody.
    if (found?.user && found.session.held !== true) {
      principal = await deps.principalFor(found.user.id, legacy);
      touch(deps, found.session);
    }
    // A session the CLI minted as a key. Like a hashed key it is one only while its user is
    // staff and until its hard expiry; otherwise it is nobody.
    if (principal && key && legacy)
      principal =
        principal.isStaff && key.until.getTime() > Date.now()
          ? asKey(principal, key.scope, legacy)
          : null;
    else if (principal && found) {
      principal = staffSession(
        principal,
        {
          ...found.session,
          secondFactor: found.user.twoFactorEnabled === true && found.session.secondFactor === true,
        },
        new Date(),
      );
      if (principal) {
        principal = { ...principal, ...accountProof(found.user, found.session, Date.now()) };
        c.set("customerSessionId", found.session.id);
      }
      if (principal?.isStaff || principal?.staffLocked) c.set("staffSessionId", found.session.id);
      // A staff sign-in past its day is signed out here, so the dashboard's next session
      // check finds none and shows the sign-in page.
      if (!principal)
        await deps.db
          .delete(schema.auth_session)
          .where(eq(schema.auth_session.id, found.session.id))
          .catch((err: unknown) => deps.logger.warn({ err }, "expired staff session not removed"));
    }
    const binding = c.req.header("x-confirmation-session");
    if (binding !== undefined && binding !== principal?.accountChallenge?.session)
      throw new ConflictError("auth.confirmation_changed");
    c.set("principal", forRequest(principal, c.req.method, c.req.path));
    await next();
  };
}

/** Keys cannot act through the holder's personal, project, workspace or invitation routes.
 * The only exception outside admin is read-only inspection of the key's own scopes.
 */
function forRequest(who: Signed | null, method: string, path: string): Signed | null {
  if (!who) return null;
  if (who.authKind === "staff_api_key") {
    if (!who.staffPolicies?.length && !who.staffReadOnly?.length) return null;
    if (!path.startsWith("/api/v2/admin/") && !(path === "/api/v2/me" && method === "GET"))
      return null;
  }
  return staffForRequest(who, method);
}

/**
 * Who a `dmb_sk_` key acts as, or null. The key is found by its SHA-256, must be neither
 * revoked nor expired, and its principal must be staff right now: a staff member demoted or
 * suspended a minute ago has no working key.
 */
async function staffKeyPrincipal(deps: Deps, token: string): Promise<Signed | null> {
  const key = await findUsableStaffKey(deps.db, token, new Date());
  if (!key?.scopes.length) return null;
  const credential = { id: key.id, kind: "staff_api_key" as const };
  const who = await deps.principalFor(key.principalUserId, credential);
  if (who?.isStaff !== true) return null;
  return asKey(who, key.scopes, credential);
}

/**
 * A staff member as one of their keys acts: never the blanket staff flag, and only with the
 * policies that are both in the key's scopes and held by that person right now.
 */
function asKey(
  who: Signed,
  scopes: readonly StaffPolicy[],
  apiKey: NonNullable<Signed["apiKey"]>,
): Signed {
  return {
    ...who,
    isStaff: false,
    authKind: "staff_api_key",
    ...keyStaffPolicies(scopes, who),
    apiKey,
  };
}

export { STAFF_CONFIRM_MS, STAFF_IDLE_MS, STAFF_SESSION_MS } from "@dembrane/auth";

/** An idle session keeps its own customer identity. It has no staff permissions
 * until its owner confirms again. Unverified logins must still sign in with 2FA. */
export function staffSession(who: Signed, session: StaffSessionTimes, now: Date): Signed | null {
  if (!who.isStaff) return who;
  const window = staffWindow(session, now);
  if (window.state === "expired") return null;
  if ("until" in window) {
    return { ...who, staffConfirmed: window.state === "confirmed", staffIdleUntil: window.until };
  }
  return {
    ...who,
    isStaff: false,
    staffPolicies: [],
    staffReadOnly: [],
    ...(window.state === "locked"
      ? { staffLocked: true, staffConfirmed: false }
      : { staffNeedsSecondFactor: true }),
  };
}

const SEEN_EVERY_MS = 5 * 60_000;

/**
 * Keeps auth_session.last_seen_at within a few minutes of the session's last request, so a
 * later sign-in elsewhere can tell a browser in use from one left signed in. Not awaited.
 */
function touch(deps: Deps, session: { id: string; lastSeenAt?: Date | null | undefined }): void {
  const seen = session.lastSeenAt?.getTime() ?? 0;
  if (Date.now() - seen < SEEN_EVERY_MS) return;
  void deps.db
    .update(schema.auth_session)
    .set({ lastSeenAt: new Date() })
    .where(eq(schema.auth_session.id, session.id))
    .catch((err: unknown) => deps.logger.warn({ err }, "session last seen not saved"));
}
