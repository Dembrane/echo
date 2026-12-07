import { deadlines, markActive, NO_SESSION_POLICY, policyFor } from "@dembrane/auth";
import { UnauthenticatedError } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import {
  type Ctx,
  type Env,
  FRESH_SIGN_IN_MS,
  type RequestSession,
  requireUser,
  v,
} from "@dembrane/http";
import { eq } from "drizzle-orm";
import { Hono } from "hono";

/** The oldest input a ping may report; the dashboard keeps back anything older. */
const MAX_INPUT_AGE_MS = 60_000;
const activityBody = { input_age_ms: v.int({ ge: 0 }) };

/**
 * The caller's own sign-in: how long it lasts under their organisations' time-outs, and
 * the ping that says the person is still there. Staff API keys have no time-out.
 */
export function sessionRoutes(db: Db) {
  const current = (c: Ctx) => {
    const who = requireUser(c);
    const session = c.get("session");
    if (!session) throw new UnauthenticatedError("auth.session_expired");
    return { who, session };
  };

  const state = async (userId: string, session: RequestSession, exempt: boolean) => {
    const policy = exempt ? NO_SESSION_POLICY : await policyFor(db, userId);
    const { idleAt, absoluteAt } = deadlines(session, policy);
    const [named] = policy.orgId
      ? await db
          .select({ name: schema.org.name })
          .from(schema.org)
          .where(eq(schema.org.id, policy.orgId))
          .limit(1)
      : [];
    return {
      idle_minutes: policy.idleMinutes,
      absolute_minutes: policy.absoluteMinutes,
      idle_expires_at: idleAt?.toISOString() ?? null,
      absolute_expires_at: absoluteAt?.toISOString() ?? null,
      strictest_org_name: named?.name ?? null,
      // Whose sign-in this is, and whether it is recent enough for a risky action, by the
      // rule that action is checked against (riskGuard).
      email: session.email,
      recent_sign_in: !exempt && Date.now() - session.createdAt.getTime() <= FRESH_SIGN_IN_MS,
      // The dashboard counts down against this clock, not the computer's.
      server_time: new Date().toISOString(),
    };
  };

  return new Hono<Env>()
    .get("/api/v2/me/session", async (c) => {
      const { who, session } = current(c);
      return c.json(await state(session.userId, session, Boolean(who.staffPolicies)));
    })
    .post("/api/v2/me/activity", async (c) => {
      const { who, session } = current(c);
      const { body } = await v.validate(c, { body: activityBody });
      // Idle runs from the person's last input, not from when the ping about it arrived.
      const age = Math.min(body.input_age_ms, MAX_INPUT_AGE_MS);
      const lastActiveAt = await markActive(db, session.id, new Date(Date.now() - age));
      return c.json(
        await state(session.userId, { ...session, lastActiveAt }, Boolean(who.staffPolicies)),
      );
    });
}
