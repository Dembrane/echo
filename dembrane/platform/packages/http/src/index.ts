import type { Principal, StaffPolicy } from "@dembrane/access";
import { ForbiddenError, UnauthenticatedError } from "@dembrane/core";
import type { Logger } from "@dembrane/observability";
import type { Context } from "hono";
import { getConnInfo } from "hono/bun";
import { resolveClientIp } from "./client-ip";

export {
  CLIENT_IP_HEADER,
  type ClientIpOptions,
  PROXY_SECRET_HEADER,
  resolveClientIp,
} from "./client-ip";
export {
  projectAllows,
  projectFor,
  projectSource,
  type Surface,
  workspaceFor,
} from "./project";

/** A signed-in caller as routes see it. */
export interface Signed extends Principal {
  readonly isStaff: boolean;
  /**
   * Exactly the staff permissions the caller may use on this request, and none without it: a
   * staff member's stored grants, or a staff API key's scopes within them. Whether the caller
   * is a key is `authKind`.
   */
  readonly staffPolicies?: readonly StaffPolicy[];
  /** Policies held at read level: they count only for a GET, HEAD or OPTIONS request. */
  readonly staffReadOnly?: readonly StaffPolicy[];
  /**
   * Set on an Administrator whose session did not pass the second factor: they are signed in
   * as themselves, without staff standing, until they sign in with their authenticator code.
   */
  readonly staffNeedsSecondFactor?: boolean;
  /** A verified staff sign-in can be unlocked after inactivity with a fresh code. */
  readonly staffLocked?: boolean;
  readonly staffIdleUntil?: number;
  /** True only during the short window after this browser verified its second factor. */
  readonly staffConfirmed?: boolean;
  /** A sign-in or code on this browser. Activity never moves this deadline. */
  readonly accountConfirmedUntil?: number;
  /** A non-credential to detect a switch of account or browser during confirmation. */
  readonly accountChallenge?: { session: string; method: "totp" | "email" };
  /** Set when the caller presented a staff API key instead of signing in. */
  readonly apiKey?: { readonly id: string; readonly kind: "staff_api_key" | "legacy" };
}

/** Per-request values every route can read; set by the API's middleware. */
export type Env = {
  Variables: {
    requestId: string;
    logger: Logger;
    principal: Signed | null;
    clientIp: string;
    staffSessionId?: string;
    customerSessionId?: string;
  };
};

export type Ctx = Context<Env>;

/** The address the connection came from, or null where the server does not expose it. */
export function peerAddress(c: Context): string | null {
  try {
    return getConnInfo(c).remote.address ?? null;
  } catch {
    return null;
  }
}

/**
 * The caller's address, for rate limits and records. The API resolves it once per request
 * with its proxy settings; a route mounted without that (a package's own tests) reads the
 * chain with no proxies of ours in it.
 */
// biome-ignore lint/suspicious/noExplicitAny: routes type their context in several ways
export function clientIp(c: Context<any>): string {
  return (
    (c.get("clientIp") as string | undefined) ?? resolveClientIp(c.req.raw.headers, peerAddress(c))
  );
}

/** The signed-in caller, or 401 with the body the old API sends. */
export function requireUser(c: Ctx): Signed {
  const p = c.get("principal");
  if (!p) throw new UnauthenticatedError("auth.session_expired");
  return p;
}

/** Check after the caller's ordinary permissions. This never grants a role. */
export function requireAccountConfirmation(
  who: Pick<Signed, "authKind" | "apiKey" | "accountConfirmedUntil" | "accountChallenge">,
): void {
  if (who.apiKey || who.authKind === "staff_api_key") throw new ForbiddenError("access.forbidden");
  const until = who.accountConfirmedUntil;
  if (until === undefined || !Number.isFinite(until) || until <= Date.now())
    throw new ForbiddenError("auth.confirmation_required", {
      ...(who.accountChallenge && { details: who.accountChallenge }),
    });
}

export function requireRoleConfirmation(who: Signed, role: string, previous?: string): void {
  // Both organisation and workspace managers hold Billing permissions. Stepping
  // down or repeating a saved role adds no privilege.
  if (role === previous || previous === "owner" || (previous === "admin" && role === "billing"))
    return;
  if (role === "owner" || role === "admin" || role === "billing") requireAccountConfirmation(who);
}

export * as v from "./validate";

/**
 * A timestamp as Directus serialised it ("2026-09-01T09:00:00.000Z"). Postgres hands back
 * "2026-09-01 09:00:00+00", which some browsers do not parse; responses keep the old form.
 */
export function directusTime(v: string | null | undefined): string | null {
  return v ? new Date(v).toISOString() : null;
}
