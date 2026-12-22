import { withoutTrailingSlashes } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import {
  APIError,
  addOAuthServerContext,
  createAuthEndpoint,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { generateRandomString, symmetricDecrypt } from "better-auth/crypto";
import { revokeUnprovenAccountAccess } from "better-auth/db";
import {
  createAuthorizationURL,
  generateState,
  handleOAuthUserInfo,
  parseState,
} from "better-auth/oauth2";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { DEVICE_ID_HEADER, deviceIdFrom } from "./overlap";
import { PROVIDER_COUNTS_HEADER, PROVIDER_SECOND_STEP_HEADER } from "./second-step";
import { endLapsedBackup } from "./sso/backup";
import {
  connectionForEmail,
  connectionOfOrg,
  domainOfEmail,
  ownerKeepsPassword,
  requiresOrgSignIn,
  type SsoConnection,
  verifiedDomainsOf,
} from "./sso/domains";
import {
  ENTRA_AUTHORITY,
  ENTRA_PROVIDER_ID,
  type EntraClaims,
  entraEndpoints,
  entraError,
  entraKeys,
  exchangeCode,
  readIdToken,
  type SsoError,
} from "./sso/entra";
import { providerConfirmed } from "./two-step";

// Sign-in with an organisation's own Microsoft Entra ID tenant. Every organisation registers
// the same redirect URI; the server-side state says which connection a callback belongs to.
// An account is made only for someone who is already invited: Microsoft proves who a person
// is, never what they may join.

export { ENTRA_PROVIDER_ID };
export const ORG_SIGN_IN_CALLBACK_PATH = "/org-sign-in/callback";
const TWO_STEP_OFF_PATH = "/two-factor/disable";
/** Carries the callback's tenant to the new session. Read on the callback only, which sets it. */
const TENANT_HEADER = "x-sso-tenant";
/** The same for when the person last signed in there, in seconds. */
const AUTH_TIME_HEADER = "x-sso-auth-time";
/** Sign-ins through a provider whose proof of the person we never see the age of. */
const SOCIAL_PATHS = new Set(["/callback/:id", "/sign-in/social"]);

const SCOPES = ["openid", "profile", "email"];
const MANAGERS = ["owner", "admin"];
// Failures that say something about the connection; the others are about one attempt.
const NOT_THE_SETUP: readonly SsoError[] = ["cancelled", "link_expired", "idp_unavailable"];

export type OrgSignInEvent =
  | {
      readonly type: "signed_in";
      readonly orgId: string;
      readonly userId: string;
      readonly accountCreated: boolean;
    }
  | { readonly type: "sign_in_failed"; readonly orgId: string; readonly error: SsoError }
  | { readonly type: "test_passed"; readonly orgId: string; readonly userId: string }
  | {
      readonly type: "test_failed";
      readonly orgId: string;
      readonly userId: string;
      readonly error: SsoError;
    }
  /** Microsoft refused the client secret as expired; reported once per secret. */
  | { readonly type: "secret_expired"; readonly orgId: string };

export interface OrgSignInOptions {
  /** The dashboard's sign-in page: where a callback that cannot be trusted ends up. */
  readonly loginURL?: string | undefined;
  /**
   * Whether someone without an account may get one: they hold a pending invitation. Unset
   * creates no accounts.
   */
  readonly mayJoin?: (email: string) => Promise<boolean>;
  /** Told what happened, for the audit trail and notices. Awaited; it must not throw. */
  readonly onEvent?: (event: OrgSignInEvent) => void | Promise<void>;
  /**
   * The origin the redirect URI is on, when it is not the API's own: a deployment whose
   * dashboard forwards /api keeps its cookies on the dashboard's host, so Microsoft has to
   * send the browser back there.
   */
  readonly callbackOrigin?: string | undefined;
  /** The identity provider's origin. Only tests set it. */
  readonly authority?: string | undefined;
}

const flowSchema = z.object({
  orgId: z.string(),
  tenantId: z.string(),
  clientId: z.string(),
  errorURL: z.string(),
  deviceId: z.string().nullable(),
  /** The signed-in admin testing the connection; null for a sign-in. */
  testUserId: z.string().nullable(),
  /** The person was asked to log in again before an action that cannot be taken back. */
  again: z.boolean().optional(),
});

/**
 * The routes that sign in, or set up signing in, with a password or an emailed code. A reset
 * link request is not among them: it answers every address the same (deliverReset).
 */
const REFUSED_PATHS = new Set([
  "/sign-in/email",
  "/sign-up/email",
  "/sign-in/email-otp",
  "/email-otp/send-verification-otp",
  "/email-otp/request-password-reset",
  "/email-otp/reset-password",
  "/forget-password/email-otp",
]);

export function ssoRequired(): APIError {
  return new APIError("FORBIDDEN", {
    code: "SSO_REQUIRED",
    message: "Your organisation signs in with Microsoft",
  });
}

/** The redirect URI every app registration lists. */
export const orgSignInRedirectUri = (origin: string) =>
  `${withoutTrailingSlashes(origin)}/api/auth${ORG_SIGN_IN_CALLBACK_PATH}`;

const withParams = (url: string, params: Record<string, string>) => {
  const out = new URL(url);
  for (const [name, value] of Object.entries(params)) out.searchParams.set(name, value);
  return out.toString();
};

export function orgSignIn(
  db: Db,
  opts: OrgSignInOptions & { loginURL: string },
): BetterAuthPlugin & { id: "org-sign-in" } {
  const authority = opts.authority ?? ENTRA_AUTHORITY;
  const keys = entraKeys(authority);
  const { app_user, directus_users, org_membership, org_sso_connection } = schema;
  const redirectUri = (baseURL: string) =>
    opts.callbackOrigin
      ? orgSignInRedirectUri(opts.callbackOrigin)
      : `${baseURL}${ORG_SIGN_IN_CALLBACK_PATH}`;

  const emit = async (event: OrgSignInEvent) => {
    await opts.onEvent?.(event);
  };

  /** A hash of nothing anyone knows, checked where an address has no password of its own. */
  let noPassword: Promise<string> | undefined;

  /**
   * Whether this is an owner's way back in, with the right password. Every address has a
   * password checked the same way, so a refusal reads the same and takes as long whether or
   * not the address is an owner's.
   */
  async function backupSignIn(
    ctx: GenericEndpointContext,
    connection: SsoConnection,
    email: string,
    password: unknown,
  ): Promise<boolean> {
    const hasher = ctx.context.password;
    if (typeof password !== "string" || password.length > hasher.config.maxPasswordLength)
      return false;
    const found = await ctx.context.internalAdapter.findUserByEmail(email.toLowerCase(), {
      includeAccounts: true,
    });
    const own = found?.accounts.find(
      (a) => a.providerId === "credential" && a.accountId === found.user.id,
    )?.password;
    const owner = await ownerKeepsPassword(db, connection, email);
    noPassword ??= hasher.hash(generateRandomString(32));
    const right = await hasher
      .verify({ hash: own ?? (await noPassword), password })
      .catch(() => false);
    return right && owner && Boolean(own);
  }

  /** Whether a reset token would give a password to an address that must use Microsoft. */
  async function resetRefused(ctx: GenericEndpointContext): Promise<boolean> {
    const token =
      (ctx.body as { token?: unknown } | undefined)?.token ||
      (ctx.query as { token?: unknown } | undefined)?.token;
    if (typeof token !== "string") return false;
    const found = await ctx.context.internalAdapter.findVerificationValue(
      `reset-password:${token}`,
    );
    const user = found && (await ctx.context.internalAdapter.findUserById(found.value));
    if (!user) return false;
    const connection = await connectionForEmail(db, user.email);
    return Boolean(connection?.enforced && !(await ownerKeepsPassword(db, connection, user.email)));
  }

  /** The app user of a signed-in owner or admin of the organisation. */
  async function managerOf(orgId: string, userId: string): Promise<string | null> {
    const [row] = await db
      .select({ id: app_user.id })
      .from(app_user)
      .innerJoin(org_membership, eq(org_membership.user_id, app_user.id))
      .where(
        and(
          eq(app_user.directus_user_id, userId),
          eq(org_membership.org_id, orgId),
          inArray(org_membership.role, MANAGERS),
          isNull(org_membership.deleted_at),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  /** Marks the secret expired and says so once, when it was not already marked. */
  async function secretExpired(connection: SsoConnection) {
    const marked = await db
      .update(org_sso_connection)
      .set({ status: "secret_expired", lastError: "secret_expired" })
      .where(
        and(
          eq(org_sso_connection.orgId, connection.orgId),
          eq(org_sso_connection.updatedAt, connection.updatedAt),
          ne(org_sso_connection.status, "secret_expired"),
        ),
      )
      .returning({ orgId: org_sso_connection.orgId });
    if (marked.length) await emit({ type: "secret_expired", orgId: connection.orgId });
  }

  /** Notes that this app registration sends auth_time; the first sighting stays. */
  async function sendsAuthTime(connection: SsoConnection) {
    await db
      .update(org_sso_connection)
      .set({ authTimeSeenAt: new Date() })
      .where(
        and(
          eq(org_sso_connection.orgId, connection.orgId),
          // Not onto a registration saved while the person was at Microsoft.
          eq(org_sso_connection.tenantId, connection.tenantId),
          eq(org_sso_connection.clientId, connection.clientId),
          isNull(org_sso_connection.authTimeSeenAt),
        ),
      );
  }

  return {
    id: "org-sign-in",
    endpoints: {
      /** Answers about the address's domain only, never about whether the person exists. */
      orgSignInDiscover: createAuthEndpoint(
        "/org-sign-in/discover",
        { method: "POST", body: z.object({ email: z.string().max(320) }) },
        async (ctx) => {
          const connection = await connectionForEmail(db, ctx.body.email);
          if (!connection) return ctx.json({ required: false, start: false });
          const usable = connection.status === "ok" || connection.status === "secret_expired";
          return ctx.json({
            required: connection.enforced,
            start: connection.enforced || usable,
          });
        },
      ),

      orgSignInStart: createAuthEndpoint(
        "/org-sign-in/start",
        {
          method: "POST",
          body: z.object({
            email: z.string().max(320).optional(),
            orgId: z.uuid().optional(),
            callbackURL: z.string(),
            errorCallbackURL: z.string().optional(),
            /** An owner or admin trying the connection; nobody is signed in or created. */
            test: z.boolean().optional(),
            /** Logging in again: Microsoft asks the person rather than answering by itself. */
            again: z.boolean().optional(),
          }),
        },
        async (ctx) => {
          const { email, orgId, test, again, callbackURL, errorCallbackURL } = ctx.body;
          // Both are redirected to from here, so both must be one of ours. Checked here as
          // well as by Better Auth, whose check is off outside production builds.
          for (const url of [callbackURL, errorCallbackURL])
            if (url && !ctx.context.isTrustedOrigin(url, { allowRelativePaths: true }))
              throw new APIError("FORBIDDEN", {
                code: "INVALID_CALLBACK_URL",
                message: "Invalid callback URL",
              });
          let connection: SsoConnection | null = null;
          let testUserId: string | null = null;
          if (test) {
            const found = await getSessionFromCtx(ctx);
            const session = found?.session as { held?: boolean } | undefined;
            if (!found || session?.held) throw new APIError("UNAUTHORIZED");
            if (!orgId || !(await managerOf(orgId, found.user.id)))
              throw new APIError("FORBIDDEN", {
                code: "SSO_NOT_ALLOWED",
                message: "Organisation admins or owners only",
              });
            testUserId = found.user.id;
            connection = await connectionOfOrg(db, orgId);
          } else if (email) {
            connection = await connectionForEmail(db, email);
          } else if (orgId) {
            connection = await connectionOfOrg(db, orgId);
          }
          if (!connection)
            throw new APIError("NOT_FOUND", {
              code: "SSO_NOT_AVAILABLE",
              message: "Microsoft sign-in is not set up for this address",
            });
          const nonce = generateRandomString(32);
          await addOAuthServerContext({
            orgSignIn: {
              orgId: connection.orgId,
              tenantId: connection.tenantId,
              clientId: connection.clientId,
              errorURL: new URL(
                ctx.body.errorCallbackURL ?? opts.loginURL,
                opts.loginURL,
              ).toString(),
              deviceId: deviceIdFrom(ctx.headers),
              testUserId,
              again: Boolean(again && !test),
            } satisfies z.infer<typeof flowSchema>,
          });
          const { state, codeVerifier } = await generateState(ctx, { idTokenNonce: nonce });
          const url = await createAuthorizationURL({
            id: ENTRA_PROVIDER_ID,
            options: { clientId: connection.clientId },
            authorizationEndpoint: entraEndpoints(authority, connection.tenantId).authorization,
            redirectURI: redirectUri(ctx.context.baseURL),
            state,
            codeVerifier,
            nonce,
            scopes: SCOPES,
            ...(email && { loginHint: email.trim() }),
            // An admin testing may be signed in to Microsoft with another account.
            ...(test && { prompt: "select_account" }),
            // Kept in the flow's state too: the callback counts this sign-in as new.
            ...(again && !test && { prompt: "login", additionalParams: { max_age: "0" } }),
          });
          return ctx.json({ url: url.toString(), redirect: true });
        },
      ),

      orgSignInCallback: createAuthEndpoint(
        ORG_SIGN_IN_CALLBACK_PATH,
        {
          method: "GET",
          query: z.object({
            code: z.string().optional(),
            state: z.string().optional(),
            error: z.string().optional(),
            error_description: z.string().optional(),
          }),
          metadata: { isAction: false },
        },
        async (ctx) => {
          const expired = () =>
            ctx.redirect(withParams(opts.loginURL, { sso_error: "link_expired" }));
          // An unknown, used or old state, or one from another browser.
          const state = await parseState(ctx).catch(() => null);
          const flow = flowSchema.safeParse(state?.serverContext?.orgSignIn);
          if (!state || !flow.success || !state.idTokenNonce) throw expired();
          const { orgId, errorURL, testUserId, deviceId } = flow.data;

          const connection = await connectionOfOrg(db, orgId);
          let testerAppUserId: string | null = null;
          if (testUserId) {
            // The test belongs to the admin who started it, still signed in on this browser.
            const found = await getSessionFromCtx(ctx);
            if (found?.user.id === testUserId) testerAppUserId = await managerOf(orgId, testUserId);
            if (!testerAppUserId) throw expired();
          }

          const fail = async (error: SsoError, detail?: string) => {
            ctx.context.logger.warn(`Microsoft sign-in failed: ${error}`, { orgId, detail });
            if (testUserId) {
              if (connection && !NOT_THE_SETUP.includes(error))
                await db
                  .update(org_sso_connection)
                  .set({
                    status: error === "secret_expired" ? "secret_expired" : "failed",
                    lastError: error,
                    lastTestedAt: new Date(),
                    lastTestedBy: testerAppUserId,
                  })
                  .where(
                    and(
                      eq(org_sso_connection.orgId, orgId),
                      eq(org_sso_connection.updatedAt, connection.updatedAt),
                    ),
                  );
              await emit({ type: "test_failed", orgId, userId: testUserId, error });
            } else await emit({ type: "sign_in_failed", orgId, error });
            return ctx.redirect(
              withParams(errorURL, { sso_error: error, ...(testUserId && { sso_test: "failed" }) }),
            );
          };

          if (!connection) throw await fail("misconfigured", "the connection was removed");
          // The setup changed between leaving and coming back.
          if (
            connection.tenantId !== flow.data.tenantId ||
            connection.clientId !== flow.data.clientId
          )
            throw await fail("link_expired", "the connection changed");
          const { error, error_description, code } = ctx.query;
          // What the address bar says is not proof: only the token endpoint marks a secret.
          if (error) throw await fail(entraError(error, error_description), error);
          if (!code) throw await fail("misconfigured", "no code");

          const clientSecret = await symmetricDecrypt({
            key: ctx.context.secretConfig,
            data: connection.clientSecretEnc,
          }).catch(() => null);
          if (!clientSecret) throw await fail("misconfigured", "the stored secret cannot be read");
          const exchanged = await exchangeCode({
            authority,
            tenantId: connection.tenantId,
            clientId: connection.clientId,
            clientSecret,
            code,
            codeVerifier: state.codeVerifier,
            redirectURI: redirectUri(ctx.context.baseURL),
          });
          if ("error" in exchanged) {
            if (exchanged.error === "secret_expired") await secretExpired(connection);
            throw await fail(exchanged.error, exchanged.detail);
          }
          const read = await readIdToken({
            idToken: exchanged.idToken,
            keys: keys(connection.tenantId),
            authority,
            tenantId: connection.tenantId,
            clientId: connection.clientId,
            nonce: state.idTokenNonce,
            forced: Boolean(flow.data.again),
          });
          if ("error" in read) throw await fail(read.error, read.detail);
          // A good token says what the registration sends, whoever it turns out to be for.
          if (read.claims.authTime !== null && !connection.authTimeSeenAt)
            await sendsAuthTime(connection);

          const domains = new Set(await verifiedDomainsOf(db, orgId));
          const verified = (address: string) => domains.has(domainOfEmail(address) ?? "");
          const email = emailOf(read.claims, verified);
          // A claim that is not an address names no account.
          if (!email || !z.email().safeParse(email).success) throw await fail("email_missing");
          if (!verified(email)) throw await fail("domain_not_verified");

          if (testUserId) {
            await db
              .update(org_sso_connection)
              .set({
                status: "ok",
                lastError: null,
                lastTestedAt: new Date(),
                lastTestedBy: testerAppUserId,
              })
              .where(
                and(
                  eq(org_sso_connection.orgId, orgId),
                  eq(org_sso_connection.updatedAt, connection.updatedAt),
                ),
              );
            await emit({ type: "test_passed", orgId, userId: testUserId });
            throw ctx.redirect(
              withParams(new URL(state.callbackURL, opts.loginURL).toString(), { sso_test: "ok" }),
            );
          }

          const accountId = `${read.claims.tenantId}:${read.claims.objectId}`;
          const linked = await ctx.context.internalAdapter.findAccountOwnerByKey({
            providerId: ENTRA_PROVIDER_ID,
            accountId,
          });
          if (linked?.kind === "orphaned")
            throw await fail("no_access", "linked to a missing user");
          // A linked account is found by its directory id, whatever the token's address says,
          // so the account's own address must be on this organisation's domains too.
          if (linked && !verified(linked.user.email)) throw await fail("domain_not_verified");
          const existing =
            linked?.user ?? (await ctx.context.internalAdapter.findUserByEmail(email))?.user;
          const invited = existing ? false : Boolean(await opts.mayJoin?.(email));
          if (!existing && !invited) throw await fail("no_access");
          if (existing) {
            const [row] = await db
              .select({ status: directus_users.status })
              .from(directus_users)
              .where(eq(directus_users.id, existing.id))
              .limit(1);
            if (["draft", "suspended", "archived"].includes(row?.status ?? ""))
              throw await fail("account_inactive");
            // Whoever made an account without proving the address keeps no way into it.
            if (!linked && !existing.emailVerified) {
              await revokeUnprovenAccountAccess(ctx, existing.id);
              // The Directus row loses the same password and turns active, as a reset does.
              await db
                .update(directus_users)
                .set({ password: null, status: "active" })
                .where(
                  and(eq(directus_users.id, existing.id), eq(directus_users.status, "unverified")),
                );
            }
          }

          // The browser that started the sign-in, so the limit on browsers per account counts it.
          if (deviceId) ctx.headers?.set(DEVICE_ID_HEADER, deviceId);
          ctx.headers?.set(TENANT_HEADER, connection.tenantId);
          // Entra sends auth_time only where the app registration asks for it. Where it never
          // has, a log-in-again counts from when its token was made. Where it has, only
          // auth_time says when the person signed in, whatever was asked of Microsoft. Always
          // set, so nothing the request itself carried is read back.
          const asked = flow.data.again && !connection.authTimeSeenAt;
          const provedAt = read.claims.authTime ?? (asked ? read.claims.issuedAt : 0);
          ctx.headers?.set(AUTH_TIME_HEADER, String(provedAt));
          // Grounds for counting Microsoft as the second step: its token says one was used,
          // or an admin of this organisation confirmed that their tenant asks for one.
          // Both always set, for the same reason as above.
          const { secondFactor } = read.claims;
          const counts = secondFactor || (await providerConfirmed(db, orgId, "microsoft"));
          ctx.headers?.set(PROVIDER_SECOND_STEP_HEADER, secondFactor ? "1" : "0");
          ctx.headers?.set(PROVIDER_COUNTS_HEADER, counts ? "1" : "0");
          const result = await handleOAuthUserInfo(ctx, {
            userInfo: { id: accountId, email, name: read.claims.name, emailVerified: true },
            account: { providerId: ENTRA_PROVIDER_ID, accountId },
            callbackURL: state.callbackURL,
            disableSignUp: !invited,
            isTrustedProvider: true,
            requireExactAccountBinding: true,
            source: { method: "oauth", oauth: { providerId: ENTRA_PROVIDER_ID } },
          }).catch((err: unknown) => {
            // The session hook refuses a suspended or archived account.
            if (err instanceof APIError && err.statusCode === 403)
              return { error: "account_inactive" as const, data: null };
            throw err;
          });
          if (result.error || !result.data) {
            if (result.error === "account_inactive") throw await fail("account_inactive");
            if (result.error === "signup disabled") throw await fail("no_access");
            throw await fail("misconfigured", result.error ?? "no session");
          }
          await setSessionCookie(ctx, result.data);
          // What the latest sign-in there proved, for access that is not a session: keys
          // and agents go by it.
          await db
            .update(schema.auth_account)
            .set({ providerSecondStep: secondFactor })
            .where(
              and(
                eq(schema.auth_account.providerId, ENTRA_PROVIDER_ID),
                eq(schema.auth_account.accountId, accountId),
              ),
            );
          if (connection.status === "secret_expired")
            await db
              .update(org_sso_connection)
              .set({ status: "ok", lastError: null })
              .where(eq(org_sso_connection.orgId, orgId));
          await emit({
            type: "signed_in",
            orgId,
            userId: result.data.user.id,
            accountCreated: !existing,
          });
          throw ctx.redirect(new URL(state.callbackURL, opts.loginURL).toString());
        },
      ),
    },
    hooks: {
      after: [
        {
          matcher: (context) => context.path === TWO_STEP_OFF_PATH,
          // Better Auth swaps the session for a new one while turning two-step off, so the
          // access ends once the request is done. A refused request changes nothing here.
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.context.returned instanceof APIError) return;
            const userId = (ctx.context.newSession ?? ctx.context.session)?.user.id;
            if (userId) await db.transaction((tx) => endLapsedBackup(tx, userId, "two_step"));
          }),
        },
      ],
      before: [
        {
          matcher: (context) => REFUSED_PATHS.has(context.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            const body = ctx.body as { email?: unknown; password?: unknown } | undefined;
            const email = body?.email;
            if (typeof email !== "string") return;
            const connection = await connectionForEmail(db, email);
            if (!connection?.enforced) return;
            if (
              ctx.path === "/sign-in/email" &&
              (await backupSignIn(ctx, connection, email, body?.password))
            )
              return;
            throw ssoRequired();
          }),
        },
        {
          matcher: (context) => context.path === "/reset-password",
          handler: createAuthMiddleware(async (ctx) => {
            if (await resetRefused(ctx)) throw ssoRequired();
          }),
        },
      ],
    },
    rateLimit: [
      { pathMatcher: (path) => path === "/org-sign-in/discover", window: 60, max: 30 },
      { pathMatcher: (path) => path === "/org-sign-in/start", window: 60, max: 20 },
    ],
  };
}

/** The `email` claim; the username stands in only when it is an address on a verified domain. */
function emailOf(claims: EntraClaims, verified: (address: string) => boolean): string | null {
  if (claims.email) return claims.email;
  const username = claims.preferredUsername;
  return username && verified(username) ? username : null;
}

/**
 * Sign-ins through another provider (Google) are refused for addresses that must use their
 * organisation's Microsoft account: before an account is made, and before a session is.
 */
export async function refuseOtherProviders(
  db: Db,
  path: string | undefined,
  email: () => Promise<string | undefined>,
): Promise<void> {
  if (!SOCIAL_PATHS.has(path ?? "")) return;
  const address = await email();
  if (address && (await requiresOrgSignIn(db, address))) throw ssoRequired();
}

/**
 * Sends a password reset link, which goes to an address that must use Microsoft only when it
 * is an owner's way back in. For those addresses the send is not awaited, so the request
 * takes as long for an owner as for anyone else.
 */
export async function deliverReset(
  db: Db,
  email: string,
  send: () => Promise<void>,
  failed: (err: unknown) => void,
): Promise<void> {
  const connection = await connectionForEmail(db, email);
  if (!connection?.enforced) return send();
  if (await ownerKeepsPassword(db, connection, email)) void send().catch(failed);
}

/**
 * The tenant a new session came through: the callback's, or the one of the signed-in session
 * it replaces (a changed password or two-step setting makes a new session).
 */
export function sessionTenant(
  ctx: GenericEndpointContext | null | undefined,
  session: { userId: string; ssoTenantId?: unknown },
): string | null {
  if (ctx?.path === ORG_SIGN_IN_CALLBACK_PATH) return ctx.headers?.get(TENANT_HEADER) ?? null;
  const current = ctx?.context.session;
  const kept =
    current?.user.id === session.userId
      ? (current.session.ssoTenantId ?? session.ssoTenantId)
      : session.ssoTenantId;
  return typeof kept === "string" ? kept : null;
}

/**
 * When the person behind a new session last proved who they are, where a provider did the
 * proving: the time the callback took from its token, or the epoch. Null where dembrane checked a
 * password or a code itself, and the session's own createdAt says when. A session that
 * replaces another (a changed password or two-step setting) is no newer than the one before.
 */
export function sessionAuthenticatedAt(
  ctx: GenericEndpointContext | null | undefined,
  session: { userId: string; authenticatedAt?: unknown },
): Date | null {
  const path = ctx?.path ?? "";
  if (path === ORG_SIGN_IN_CALLBACK_PATH) {
    const said = Number(ctx?.headers?.get(AUTH_TIME_HEADER) ?? 0) * 1000;
    // A time ahead of ours is the clocks differing, never a sign-in still to come.
    return new Date(Number.isFinite(said) ? Math.min(Math.max(said, 0), Date.now()) : 0);
  }
  if (SOCIAL_PATHS.has(path)) return new Date(0);
  if (path.startsWith("/sign-in/")) return null;
  const current = ctx?.context.session;
  const kept =
    current?.user.id === session.userId
      ? (current.session.authenticatedAt ?? session.authenticatedAt)
      : session.authenticatedAt;
  return kept ? new Date(kept as string | number | Date) : null;
}

/**
 * A two-step code finishes a password sign-in that may have begun before Microsoft was
 * required, so the requirement is asked again before the session is made. Turning two-step
 * off is no sign-in: its session is made, and ended after the request.
 */
export async function refuseSecondStep(
  db: Db,
  path: string | undefined,
  userId: string,
  tenantId: string | null,
): Promise<void> {
  if (!path?.startsWith("/two-factor/") || path === TWO_STEP_OFF_PATH || tenantId) return;
  const [user] = await db
    .select({ email: schema.auth_user.email })
    .from(schema.auth_user)
    .where(eq(schema.auth_user.id, userId))
    .limit(1);
  const connection = user && (await connectionForEmail(db, user.email));
  if (connection?.enforced && !(await ownerKeepsPassword(db, connection, user?.email ?? "")))
    throw ssoRequired();
}
