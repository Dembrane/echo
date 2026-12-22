import { staffKeyClaims } from "@dembrane/accounts";
import { schema } from "@dembrane/db";
import type { RequestSession } from "@dembrane/http";
import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { Deps, Env, Signed } from "../deps";

/** The session a request carries (cookie or bearer token), or null. */
export async function readSession(
  deps: Deps,
  headers: Headers,
  opts: { disableRefresh?: boolean } = {},
): Promise<RequestSession | null> {
  const found = await deps.auth.api
    .getSession({ headers, ...(opts.disableRefresh && { query: { disableRefresh: true } }) })
    .catch(() => null);
  if (!found?.user) return null;
  const s = found.session;
  return {
    id: s.id,
    userId: found.user.id,
    email: found.user.email,
    held: s.held === true,
    userAgent: s.userAgent ?? null,
    createdAt: new Date(s.createdAt),
    authenticatedAt: s.authenticatedAt ? new Date(s.authenticatedAt) : null,
    secondStepAt: s.secondStepAt ? new Date(s.secondStepAt) : null,
    providerSecondStep: s.providerSecondStep === true,
    ssoTenantId: s.ssoTenantId ?? null,
    lastSeenAt: s.lastSeenAt ? new Date(s.lastSeenAt) : null,
    lastActiveAt: s.lastActiveAt ? new Date(s.lastActiveAt) : null,
  };
}

/**
 * Reads the session once per request (session-timeout.ts may have already) and exposes the
 * principal.
 * It never rejects: routes that need a user call requireUser from @dembrane/http.
 * A staff API key is held to its hard expiry and acts with its scope only: it is never
 * the blanket staff flag, so it reaches no customer data through staff bypasses.
 * It works only while its holder is staff.
 */
export function session(deps: Deps): MiddlewareHandler<Env> {
  return async (c, next) => {
    let principal: Signed | null = null;
    let found = c.get("session");
    if (found === undefined) {
      found = await readSession(deps, c.req.raw.headers);
      c.set("session", found);
    }
    // A held session is a sign-in still waiting for the person to replace their sessions on
    // other browsers (auth/overlap.ts): until then it is nobody.
    if (found && !found.held) {
      principal = await deps.principalFor(found.userId);
      touch(deps, found);
    }
    const key = found ? staffKeyClaims(found.userAgent, found.createdAt) : null;
    if (principal && key)
      principal =
        principal.isStaff && key.until.getTime() > Date.now()
          ? { ...principal, isStaff: false, staffPolicies: key.scope }
          : null;
    c.set("principal", principal);
    c.set("sessionEmail", found?.email ?? "");
    await next();
  };
}

const SEEN_EVERY_MS = 5 * 60_000;

/**
 * Keeps auth_session.last_seen_at within a few minutes of the session's last request, so a
 * later sign-in elsewhere can tell a browser in use from one left signed in. Not awaited.
 */
function touch(deps: Deps, session: Pick<RequestSession, "id" | "lastSeenAt">): void {
  const seen = session.lastSeenAt?.getTime() ?? 0;
  if (Date.now() - seen < SEEN_EVERY_MS) return;
  void deps.db
    .update(schema.auth_session)
    .set({ lastSeenAt: new Date() })
    .where(eq(schema.auth_session.id, session.id))
    .catch((err: unknown) => deps.logger.warn({ err }, "session last seen not saved"));
}
