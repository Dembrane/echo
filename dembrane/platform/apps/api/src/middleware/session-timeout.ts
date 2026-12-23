import { staffKeyClaims } from "@dembrane/accounts";
import { markActive, policyFor, type TimeoutReason, verdict } from "@dembrane/auth";
import { UnauthenticatedError } from "@dembrane/core";
import { schema } from "@dembrane/db";
import type { RequestSession, TwoStepAsked } from "@dembrane/http";
import { RECHECK_MS, recheckedResponse } from "@dembrane/realtime";
import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import type { Deps, Env } from "../deps";
import { recordSessionEnd } from "./audit";
import { readSession } from "./session";
import { heldFrom } from "./two-step";

const AUTH_PREFIX = "/api/auth/";
/** Sign-in routes that answer for the session, so they say why it ended. */
const NEEDS_SESSION = new Set(
  ["get-session", "other-sessions", "other-sessions/replace-device"].map(
    (route) => AUTH_PREFIX + route,
  ),
);
const PARTICIPANT_PREFIX = "/api/participant/";
/** A bearer client has no activity ping, so its requests count, saved at most this often. */
const BEARER_MARK_EVERY_MS = 60_000;
/** A second under the bound, so the read and the timer's slack stay inside it. */
const STREAM_RECHECK_MS = RECHECK_MS - 1000;

/**
 * Ends a session that has passed the time-outs of the person's organisations, before any
 * route or sign-in itself acts on it. Ordinary requests are not activity: the dashboard
 * polls and holds event streams open, so it reports real input to /api/v2/me/activity.
 * A held session runs the same clocks from its sign-in. Staff API keys have no time-out.
 */
export function sessionTimeout(deps: Deps): MiddlewareHandler<Env> {
  return async (c, next) => {
    if (!c.req.header("cookie") && !c.req.header("authorization")) return next();
    // Sign-in's own routes refresh the session themselves and send the new cookie with it.
    const found = await readSession(deps, c.req.raw.headers, {
      disableRefresh: c.req.path.startsWith(AUTH_PREFIX),
    });
    c.set("session", found);
    if (!found || (await isStaffKey(deps, found))) return next();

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

    const { cookies, ended } = await endSession(deps, c.req.raw.headers, found.id);
    c.set("session", null);
    // Several requests can meet a session as it ends; one of them ends it and records that.
    if (ended) await recordTimeout(deps, c, { userId: found.userId, reason, orgId: policy.orgId });
    if (goesOnSignedOut(deps, c)) return next();
    for (const cookie of cookies) c.header("set-cookie", cookie, { append: true });
    throw new UnauthenticatedError("session.timed_out", { params: { reason } });
  };
}

/**
 * An event stream outlives the request that was checked, so one that needed a sign-in asks
 * again while it runs. It ends once that sign-in is over or past a time-out, or is held out
 * of an organisation it was not held out of when the stream opened.
 */
export function signedInStreams(deps: Deps): MiddlewareHandler<Env> {
  return async (c, next) => {
    await next();
    const session = c.get("session");
    if (!session || !c.get("signedIn")) return;
    if (!c.res.headers.get("content-type")?.startsWith("text/event-stream")) return;
    const asked = c.get("twoStepAsked");
    c.res = recheckedResponse(c.res, () => stillSignedIn(deps, session.id, asked), {
      everyMs: deps.streamRecheckMs ?? STREAM_RECHECK_MS,
      signal: c.req.raw.signal,
    });
  };
}

/** Reads the session row and the limits as they are now, never from the cache. */
async function stillSignedIn(
  deps: Deps,
  sessionId: string,
  asked: TwoStepAsked | undefined,
): Promise<boolean> {
  const s = schema.auth_session;
  const [row] = await deps.db
    .select({
      userId: s.userId,
      userAgent: s.userAgent,
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
      expiresAt: s.expiresAt,
      secondStepAt: s.secondStepAt,
      providerSecondStep: s.providerSecondStep,
      ssoTenantId: s.ssoTenantId,
    })
    .from(s)
    .where(eq(s.id, sessionId))
    .limit(1);
  const now = new Date();
  if (!row || row.expiresAt <= now) return false;
  if (asked) {
    const held = await heldFrom(deps.db, row, asked.alsoFor);
    if ([...held].some((orgId) => !asked.held.has(orgId))) return false;
  }
  if (await isStaffKey(deps, row)) return true;
  return !verdict(row, await policyFor(deps.db, row.userId, { fresh: true }), now);
}

/** A staff API key: a session marked as one that belongs to a staff user. */
async function isStaffKey(
  deps: Deps,
  s: Pick<RequestSession, "userId" | "userAgent" | "createdAt">,
): Promise<boolean> {
  if (!staffKeyClaims(s.userAgent, s.createdAt)) return false;
  return (await deps.principalFor(s.userId))?.isStaff === true;
}

async function countBearerRequest(
  deps: Deps,
  c: Context<Env>,
  s: RequestSession,
  now: Date,
): Promise<void> {
  if (s.held || !signedInByToken(deps, c)) return;
  if (now.getTime() - (s.lastActiveAt?.getTime() ?? 0) < BEARER_MARK_EVERY_MS) return;
  await markActive(deps.db, s.id, now);
  c.set("session", { ...s, lastActiveAt: now });
}

/**
 * Whether the bearer token is what signed this request in. A browser's session cookie
 * means its own background requests, whatever header they carry.
 */
function signedInByToken(deps: Deps, c: Context<Env>): boolean {
  if (!/^bearer\s+\S/i.test(c.req.header("authorization") ?? "")) return false;
  const name = `${deps.config.auth.cookiePrefix ?? "dembrane"}.session_token`;
  return !(c.req.header("cookie") ?? "")
    .split(";")
    .map((pair) => pair.split("=", 1)[0]?.trim())
    .some((key) => key === name || key === `__Secure-${name}`);
}

/**
 * Deletes the session and returns the cookies that clear it from the browser, and whether
 * this call is the one that deleted it.
 */
async function endSession(deps: Deps, headers: Headers, sessionId: string) {
  const gone = await deps.db
    .delete(schema.auth_session)
    .where(eq(schema.auth_session.id, sessionId))
    .returning({ id: schema.auth_session.id });
  const signedOut = await deps.auth.api.signOut({ headers, asResponse: true });
  return { cookies: signedOut.headers.getSetCookie(), ended: gone.length > 0 };
}

/**
 * Requests that must not fail because an old session came with them: signing in again or
 * out (any sign-in route but those that act for the session), and the participant portal,
 * which never needs a session.
 */
function goesOnSignedOut(deps: Deps, c: Context<Env>): boolean {
  const path = c.req.path;
  if (path.startsWith(AUTH_PREFIX)) return !NEEDS_SESSION.has(path.replace(/\/$/, ""));
  if (path.startsWith(PARTICIPANT_PREFIX)) return true;
  const { dashboardUrl, portalUrl } = deps.config.http;
  const portal = new URL(portalUrl).origin;
  return c.req.header("origin") === portal && portal !== new URL(dashboardUrl).origin;
}

/** On the log with the limit that ended it, and on the audit trail. */
async function recordTimeout(
  deps: Deps,
  c: Context<Env>,
  event: { userId: string; reason: TimeoutReason; orgId: string | null },
): Promise<void> {
  c.get("logger")?.info(event, "session timed out");
  await recordSessionEnd(deps, c, event.userId, "auth.session_timeout");
}
