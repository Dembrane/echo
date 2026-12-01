import { staffKeyClaims } from "@dembrane/accounts";
import { markActive, policyFor, type TimeoutReason, verdict } from "@dembrane/auth";
import { UnauthenticatedError } from "@dembrane/core";
import { schema } from "@dembrane/db";
import type { RequestSession } from "@dembrane/http";
import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import type { Deps, Env } from "../deps";
import { readSession } from "./session";

const AUTH_PREFIX = "/api/auth/";
const GET_SESSION = "/api/auth/get-session";
const PARTICIPANT_PREFIX = "/api/participant/";
/** A bearer client has no activity ping, so its requests count, saved at most this often. */
const BEARER_MARK_EVERY_MS = 60_000;

/**
 * Ends a session that has passed the time-outs of the person's organisations, before any
 * route or sign-in itself acts on it. Ordinary requests are not activity: the dashboard
 * polls and holds event streams open, so it reports real input to /api/v2/me/activity.
 * Staff API keys and held sessions have no time-out.
 */
export function sessionTimeout(deps: Deps): MiddlewareHandler<Env> {
  return async (c, next) => {
    if (!c.req.header("cookie") && !c.req.header("authorization")) return next();
    // Sign-in's own routes refresh the session themselves and send the new cookie with it.
    const found = await readSession(deps, c.req.raw.headers, {
      disableRefresh: c.req.path.startsWith(AUTH_PREFIX),
    });
    c.set("session", found);
    if (!found || found.held || (await isStaffKey(deps, found))) return next();

    const now = new Date();
    const cached = await policyFor(deps.db, found.userId);
    if (!verdict(found, cached, now)) {
      await countBearerRequest(deps, c, found, now);
      return next();
    }
    // Ending a session cannot be undone, so a limit loosened a moment ago counts.
    const policy = await policyFor(deps.db, found.userId, { fresh: true });
    const reason = verdict(found, policy, now);
    if (!reason) return next();

    const cookies = await endSession(deps, c.req.raw.headers, found.id);
    c.set("session", null);
    recordTimeout(c, { userId: found.userId, reason, orgId: policy.orgId });
    if (goesOnSignedOut(deps, c)) return next();
    for (const cookie of cookies) c.header("set-cookie", cookie, { append: true });
    throw new UnauthenticatedError("session.timed_out", { params: { reason } });
  };
}

/** A staff API key: a session marked as one that belongs to a staff user. */
async function isStaffKey(deps: Deps, s: RequestSession): Promise<boolean> {
  if (!staffKeyClaims(s.userAgent, s.createdAt)) return false;
  return (await deps.principalFor(s.userId))?.isStaff === true;
}

async function countBearerRequest(
  deps: Deps,
  c: Context<Env>,
  s: RequestSession,
  now: Date,
): Promise<void> {
  if (!/^bearer\s+\S/i.test(c.req.header("authorization") ?? "")) return;
  if (now.getTime() - (s.lastActiveAt?.getTime() ?? 0) < BEARER_MARK_EVERY_MS) return;
  await markActive(deps.db, s.id, now);
  c.set("session", { ...s, lastActiveAt: now });
}

/** Deletes the session and returns the cookies that clear it from the browser. */
async function endSession(deps: Deps, headers: Headers, sessionId: string): Promise<string[]> {
  await deps.db.delete(schema.auth_session).where(eq(schema.auth_session.id, sessionId));
  const signedOut = await deps.auth.api.signOut({ headers, asResponse: true });
  return signedOut.headers.getSetCookie();
}

/**
 * Requests that must not fail because an old session came with them: signing in again or
 * out (any sign-in route but the one that asks who is signed in), and the participant
 * portal, which never needs a session.
 */
function goesOnSignedOut(deps: Deps, c: Context<Env>): boolean {
  const path = c.req.path;
  if (path.startsWith(AUTH_PREFIX)) return path.replace(/\/$/, "") !== GET_SESSION;
  if (path.startsWith(PARTICIPANT_PREFIX)) return true;
  const { dashboardUrl, portalUrl } = deps.config.http;
  const portal = new URL(portalUrl).origin;
  return c.req.header("origin") === portal && portal !== new URL(dashboardUrl).origin;
}

/**
 * AUDIT TRAIL: the one place a time-out is recorded. When the audit package lands, write
 * `auth.session_timeout` here with the user as actor. The policy change itself,
 * `session_policy.update`, is a route rule for PUT /api/v2/orgs/:org_id/session-policy.
 */
function recordTimeout(
  c: Context<Env>,
  event: { userId: string; reason: TimeoutReason; orgId: string | null },
): void {
  c.get("logger")?.info(event, "session timed out");
}
