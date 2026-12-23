import type { Principal, StaffPolicy } from "@dembrane/access";
import { BadRequestError, ForbiddenError, UnauthenticatedError } from "@dembrane/core";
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
  /** Set for a staff API key: exactly the staff permissions it holds, instead of all of them. */
  readonly staffPolicies?: readonly StaffPolicy[];
}

/** The session behind a request, as sign-in read it. */
export interface RequestSession {
  readonly id: string;
  readonly userId: string;
  /** The signed-in account's address. */
  readonly email: string;
  /** A sign-in still waiting for the person to sign out another device: it is nobody. */
  readonly held: boolean;
  readonly userAgent: string | null;
  readonly createdAt: Date;
  /**
   * When the person last proved who they are to an outside provider; the epoch when that is
   * not known. Null for a sign-in dembrane checked itself.
   */
  readonly authenticatedAt: Date | null;
  /** When an authenticator or recovery code was accepted for this sign-in. */
  readonly secondStepAt: Date | null;
  /** The provider this session came through said it used a second factor. */
  readonly providerSecondStep: boolean;
  /** The organisation tenant the session came through, if it came through one. */
  readonly ssoTenantId: string | null;
  readonly lastSeenAt: Date | null;
  readonly lastActiveAt: Date | null;
}

/** Per-request values every route can read; set by the API's middleware. */
export interface TwoStepAsked {
  /** Organisations held back from the person when the request was let through. */
  readonly held: ReadonlySet<string>;
  /** Organisations the request names that are asked about beside the person's own. */
  readonly alsoFor: readonly string[];
}

export type Env = {
  Variables: {
    requestId: string;
    logger: Logger;
    principal: Signed | null;
    /** The signed-in account's address, set with the principal. */
    sessionEmail: string;
    clientIp: string;
    /** Unset until sign-in has read it; null when the request carries no session. */
    session?: RequestSession | null;
    /** A route asked for a signed-in caller, so what it answers depends on the sign-in. */
    signedIn?: boolean;
    /** What the two-step gate found on a request it let through, for a stream to ask again. */
    twoStepAsked?: TwoStepAsked;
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
  c.set("signedIn", true);
  return p;
}

/**
 * Refuses a change not sent by the pages of this URL's origin. Cookies also travel with a
 * request another site under the same domain makes, and a browser always names the page a
 * change comes from.
 */
export function requireOrigin(c: Ctx, url: string): void {
  if (c.req.header("origin") !== new URL(url).origin)
    throw new ForbiddenError("request.origin_refused");
}

/** How recent a sign-in must be for an action that cannot be taken back. */
export const FRESH_SIGN_IN_MS = 10 * 60_000;

/**
 * Whether the person proved who they are recently enough. A password or emailed code counts
 * from the session's createdAt: only signing in makes a session, and keeping one alive moves
 * its expiry, never createdAt. Microsoft and Google answer from their own session without
 * asking anything, so their sign-ins count from the time the callback could vouch for.
 */
export function signedInRecently(
  session: Pick<RequestSession, "createdAt" | "authenticatedAt">,
): boolean {
  const since = session.authenticatedAt ?? session.createdAt;
  return Date.now() - since.getTime() <= FRESH_SIGN_IN_MS;
}

/** Called by a service once it knows the request is risky, with the name it acts on. */
export type RiskGuard = (word: string, as?: "domain" | "address") => void;

/** What the person types to confirm a change to an organisation: its name as pages show it. */
export const typedName = (org: { id: string; name: string | null }) => org.name?.trim() || org.id;

/** Phones curl quotes as they are typed, in names such as 's-Hertogenbosch. */
const straightQuotes = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

/**
 * The guard on actions that lower security for everyone or destroy data for good: a person
 * at the dashboard, signed in within the last 10 minutes, who typed what the action acts on.
 * A bearer header is refused whatever else came with it, because sign-in reads it before the
 * cookie.
 */
export async function riskGuard(
  c: Ctx,
  dashboardUrl: string,
  confirmation: {
    field: "confirm" | "confirm_email";
    mismatch: "request.confirmation_mismatch" | "privacy.confirm_email_mismatch";
  } = {
    field: "confirm",
    mismatch: "request.confirmation_mismatch",
  },
): Promise<RiskGuard> {
  // The body may be absent: the same request is a one-step change when it risks nothing. A
  // DELETE never carries the confirmation, because not every proxy passes its body on.
  const body = (c.req.method === "DELETE" ? null : await c.req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const sent = body?.[confirmation.field];
  const typed = typeof sent === "string" ? sent.trim() : null;
  return (word, as) => {
    const who = requireUser(c);
    if (who.staffPolicies || /^bearer\s/i.test(c.req.header("authorization") ?? ""))
      throw new ForbiddenError("auth.browser_only");
    requireOrigin(c, dashboardUrl);
    const session = c.get("session");
    if (!session || !signedInRecently(session)) throw new ForbiddenError("auth.sign_in_again");
    // A domain or an address means the same however it is cased; a name is what was written.
    const fold = (text: string) => (as ? straightQuotes(text).toLowerCase() : straightQuotes(text));
    if (typed === null || fold(typed) !== fold(word.trim()))
      throw new BadRequestError(confirmation.mismatch);
  };
}

export * as v from "./validate";

/**
 * A timestamp as Directus serialised it ("2026-09-01T09:00:00.000Z"). Postgres hands back
 * "2026-09-01 09:00:00+00", which some browsers do not parse; responses keep the old form.
 */
export function directusTime(v: string | null | undefined): string | null {
  return v ? new Date(v).toISOString() : null;
}
