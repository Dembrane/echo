import { authorizationCodeRequest } from "better-auth/oauth2";
import { createRemoteJWKSet, errors, type JWTPayload, type JWTVerifyGetKey, jwtVerify } from "jose";

// The little of Microsoft Entra ID that sign-in needs: one tenant's endpoints, the code
// exchange and the ID token's checks. No Graph call, and no access or refresh token is kept.

export const ENTRA_AUTHORITY = "https://login.microsoftonline.com";
/** The provider id of an account made or linked by signing in through an organisation's Entra ID. */
export const ENTRA_PROVIDER_ID = "entra";

const TIMEOUT_MS = 10_000;

/** Why a Microsoft sign-in failed; the dashboard has a message for each. */
export const SSO_ERRORS = [
  "tenant_mismatch",
  "no_access",
  "domain_not_verified",
  "email_missing",
  "not_assigned",
  "consent_required",
  "cancelled",
  "idp_unavailable",
  "misconfigured",
  "secret_expired",
  "account_inactive",
  "link_expired",
] as const;
export type SsoError = (typeof SSO_ERRORS)[number];

export function entraEndpoints(authority: string, tenantId: string) {
  const base = `${authority}/${tenantId}`;
  return {
    issuer: `${base}/v2.0`,
    discovery: `${base}/v2.0/.well-known/openid-configuration`,
    authorization: `${base}/oauth2/v2.0/authorize`,
    token: `${base}/oauth2/v2.0/token`,
    keys: `${base}/discovery/v2.0/keys`,
  };
}

/** Whether Microsoft knows the tenant, asked of the tenant's own discovery document. */
export async function lookUpTenant(
  authority: string,
  tenantId: string,
): Promise<"found" | "not_found" | "unreachable"> {
  const { discovery, issuer } = entraEndpoints(authority, tenantId);
  try {
    const res = await fetch(discovery, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 500 || res.status === 429) return "unreachable";
    if (res.status !== 200) return "not_found";
    const body = (await res.json()) as { issuer?: unknown };
    return body.issuer === issuer ? "found" : "not_found";
  } catch {
    return "unreachable";
  }
}

/** The tenant every personal Microsoft account belongs to: it speaks for no organisation. */
export const PERSONAL_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";
/**
 * Microsoft's own tenants, answered for domains that have no directory of their own (what
 * gmail.com gets) and for Microsoft's services (what outlook.com gets).
 */
const MICROSOFT_RUN_TENANTS = new Set([
  "9cd80435-793b-4f48-844b-6b3f37d1c1f3",
  "f8cdef31-a31e-4b4a-93e4-5f571e91255a",
]);

export type DomainTenant =
  | { readonly status: "found" | "personal"; readonly tenantId: string }
  | { readonly status: "none" | "unreachable" };

const ISSUER_TENANT = /\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/v2\.0$/i;

/**
 * The tenant Microsoft names for an email domain. It is a guess the admin confirms: a domain
 * can be added to a directory its organisation does not use. The domain is a normalised host
 * name, so it is safe in a path.
 */
export async function discoverTenant(authority: string, domain: string): Promise<DomainTenant> {
  try {
    const res = await fetch(entraEndpoints(authority, domain).discovery, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 500 || res.status === 429) return { status: "unreachable" };
    if (res.status !== 200) return { status: "none" };
    const { issuer } = (await res.json()) as { issuer?: unknown };
    const found =
      typeof issuer === "string" && issuer.startsWith(`${authority}/`)
        ? ISSUER_TENANT.exec(issuer)?.[1]?.toLowerCase()
        : undefined;
    if (!found || MICROSOFT_RUN_TENANTS.has(found)) return { status: "none" };
    return { status: found === PERSONAL_TENANT ? "personal" : "found", tenantId: found };
  } catch {
    return { status: "unreachable" };
  }
}

export type CredentialCheck =
  | "ok"
  | "wrong_tenant"
  | "wrong_secret"
  | "secret_expired"
  | "tenant_not_found"
  | "unreachable";

const CREDENTIAL_CODES: Readonly<Record<string, CredentialCheck>> = {
  // The application is not in this directory.
  "700016": "wrong_tenant",
  "7000215": "wrong_secret",
  "7000222": "secret_expired",
  "90002": "tenant_not_found",
  "900023": "tenant_not_found",
};

/**
 * Asks the tenant for an app-only token, which proves the client ID and secret belong to it.
 * The token is dropped unread. Only an answer that names the credentials refuses them: any
 * other error comes after Microsoft accepted the app, and the test sign-in reports it.
 */
export async function checkCredentials(input: {
  authority: string;
  tenantId: string;
  clientId: string;
  clientSecret: string;
}): Promise<CredentialCheck> {
  let status: number;
  let body: { error?: unknown; error_description?: unknown };
  try {
    const res = await fetch(entraEndpoints(input.authority, input.tenantId).token, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: input.clientId,
        client_secret: input.clientSecret,
        scope: "https://graph.microsoft.com/.default",
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    if (status >= 500 || status === 429) return "unreachable";
    body = (await res.json()) as typeof body;
  } catch {
    return "unreachable";
  }
  if (typeof body.error !== "string") return status === 200 ? "ok" : "unreachable";
  const description = typeof body.error_description === "string" ? body.error_description : "";
  for (const [, code] of description.matchAll(/AADSTS(\d+)/g)) {
    const known = CREDENTIAL_CODES[code as string];
    if (known) return known;
  }
  if (body.error === "invalid_client") return "wrong_secret";
  if (body.error === "temporarily_unavailable" || body.error === "server_error")
    return "unreachable";
  return "ok";
}

const BY_CODE: Readonly<Record<string, SsoError>> = {
  // Signed in, but not assigned to the application.
  "50105": "not_assigned",
  "65001": "consent_required",
  "65004": "cancelled",
  "7000222": "secret_expired",
  // Unknown application, wrong secret, wrong redirect URI, unknown tenant.
  "50011": "misconfigured",
  "90002": "misconfigured",
  "700016": "misconfigured",
  "700025": "misconfigured",
  "900023": "misconfigured",
  "7000215": "misconfigured",
  "7000218": "misconfigured",
  // An account of another directory, or a personal Microsoft account.
  "50020": "tenant_mismatch",
  "50177": "tenant_mismatch",
  "50178": "tenant_mismatch",
  "90072": "tenant_mismatch",
  // The code was already used or is too old.
  "54005": "link_expired",
  "70008": "link_expired",
};

/** Microsoft's `error` and `error_description` (AADSTS codes) as one of our reasons. */
export function entraError(error: string, description: string | undefined): SsoError {
  for (const [, code] of (description ?? "").matchAll(/AADSTS(\d+)/g)) {
    const known = BY_CODE[code as string];
    if (known) return known;
  }
  if (error === "access_denied") return "cancelled";
  if (error === "consent_required") return "consent_required";
  if (error === "temporarily_unavailable" || error === "server_error") return "idp_unavailable";
  if (error === "invalid_grant") return "link_expired";
  return "misconfigured";
}

/** Swaps the authorization code for the ID token. Anything else in the answer is dropped. */
export async function exchangeCode(input: {
  authority: string;
  tenantId: string;
  clientId: string;
  clientSecret: string;
  code: string;
  codeVerifier: string;
  redirectURI: string;
}): Promise<{ idToken: string } | { error: SsoError; detail: string }> {
  const { token } = entraEndpoints(input.authority, input.tenantId);
  const request = await authorizationCodeRequest({
    code: input.code,
    codeVerifier: input.codeVerifier,
    redirectURI: input.redirectURI,
    options: { clientId: input.clientId, clientSecret: input.clientSecret },
    authentication: "post",
    tokenEndpoint: token,
  });
  let status: number;
  let body: { id_token?: unknown; error?: unknown; error_description?: unknown };
  try {
    const res = await fetch(token, {
      method: "POST",
      body: request.body,
      headers: request.headers as Record<string, string>,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    body = (await res.json()) as typeof body;
  } catch (err) {
    return { error: "idp_unavailable", detail: (err as Error).message };
  }
  if (typeof body.error === "string") {
    const description =
      typeof body.error_description === "string" ? body.error_description : undefined;
    // The AADSTS code only: the rest of the text carries trace ids and account names.
    const detail = `${body.error} ${description?.match(/AADSTS\d+/)?.[0] ?? ""}`.trim();
    return { error: entraError(body.error, description), detail };
  }
  if (status !== 200) return { error: "idp_unavailable", detail: `token endpoint ${status}` };
  if (typeof body.id_token !== "string") return { error: "misconfigured", detail: "no id_token" };
  return { idToken: body.id_token };
}

export interface EntraClaims {
  readonly tenantId: string;
  /** The person's object id in the directory: the same across app registrations. */
  readonly objectId: string;
  readonly email: string | null;
  readonly preferredUsername: string | null;
  readonly name: string;
  /** When the person last proved who they are to Microsoft, in seconds; null when not said. */
  readonly authTime: number | null;
  /** When Microsoft made the token, in seconds. */
  readonly issuedAt: number;
  /**
   * The token says a second factor was used. Entra sends `amr` in these tokens only where
   * the app registration adds it as an optional claim, so false also means "not told".
   */
  readonly secondFactor: boolean;
}

/** Each tenant's signing keys, fetched once and again when Microsoft rotates them. */
export function entraKeys(authority: string) {
  const sets = new Map<string, JWTVerifyGetKey>();
  return (tenantId: string): JWTVerifyGetKey => {
    let set = sets.get(tenantId);
    if (!set) {
      set = createRemoteJWKSet(new URL(entraEndpoints(authority, tenantId).keys), {
        timeoutDuration: TIMEOUT_MS,
      });
      sets.set(tenantId, set);
    }
    return set;
  };
}

/** How late the token of a forced sign-in may arrive: the guard's own window. */
const FORCED_TOLERANCE_S = 10 * 60;

/** Checks signature, expiry, audience, issuer, tenant and nonce. */
export async function readIdToken(input: {
  idToken: string;
  keys: JWTVerifyGetKey;
  authority: string;
  tenantId: string;
  clientId: string;
  nonce: string;
  /**
   * The sign-in was asked with max_age=0, for which Entra ends the token at the moment the
   * person signed in. Whatever they were still asked after that makes it late, so it may be.
   */
  forced?: boolean;
}): Promise<{ claims: EntraClaims } | { error: SsoError; detail: string }> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(input.idToken, input.keys, {
      audience: input.clientId,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "iss", "aud"],
      clockTolerance: input.forced ? FORCED_TOLERANCE_S : 60,
    }));
  } catch (err) {
    const detail = (err as Error).message;
    if (err instanceof errors.JWTExpired) return { error: "link_expired", detail };
    // A JOSE error of no particular kind is the key set not answering.
    const unreachable =
      err instanceof errors.JWKSTimeout ||
      !(err instanceof errors.JOSEError) ||
      err.code === "ERR_JOSE_GENERIC";
    return { error: unreachable ? "idp_unavailable" : "misconfigured", detail };
  }
  const { issuer } = entraEndpoints(input.authority, input.tenantId);
  const text = (name: string) => {
    const value = payload[name];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  if (payload.iss !== issuer || text("tid")?.toLowerCase() !== input.tenantId)
    return { error: "tenant_mismatch", detail: "issuer or tenant differs" };
  if (payload.nonce !== input.nonce) return { error: "link_expired", detail: "nonce differs" };
  const objectId = text("oid");
  if (!objectId) return { error: "misconfigured", detail: "no oid claim" };
  return {
    claims: {
      tenantId: input.tenantId,
      objectId: objectId.toLowerCase(),
      email: text("email")?.toLowerCase() ?? null,
      preferredUsername: text("preferred_username")?.toLowerCase() ?? null,
      name: text("name") ?? "",
      authTime: typeof payload.auth_time === "number" ? payload.auth_time : null,
      issuedAt: payload.iat as number,
      secondFactor: Array.isArray(payload.amr) && payload.amr.includes("mfa"),
    },
  };
}
