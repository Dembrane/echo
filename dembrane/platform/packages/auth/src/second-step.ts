import type { Db } from "@dembrane/db";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import { forgetSecondSteps, markSecondStep, requiredOfPerson } from "./two-step";

/**
 * Two-step sign-in on every way in. Better Auth asks for the code after a password; the
 * same question is asked here after an emailed code, Google and an organisation's provider
 * that gives no grounds, using the plugin's own challenge so trusted devices, attempt
 * limits, lockout and recovery codes work alike. What a sign-in proved is kept on its
 * session.
 */

const ORG_CALLBACK = "/org-sign-in/callback";
/** New sign-ins the plugin does not challenge by itself. */
const ALSO_CHALLENGED = new Set([
  "/sign-in/email-otp",
  "/sign-in/social",
  "/callback/:id",
  ORG_CALLBACK,
]);
/** The ones the browser arrives at by following a redirect, so the answer is one too. */
const BY_REDIRECT = new Set(["/callback/:id", ORG_CALLBACK]);
/** Every route that starts a sign-in: nothing is carried over from an earlier session. */
const FRESH = new Set([...ALSO_CHALLENGED, "/sign-in/email", "/sign-up/email"]);
const CODE_PATHS = new Set(["/two-factor/verify-totp", "/two-factor/verify-backup-code"]);
const OFF_PATH = "/two-factor/disable";
/** Changes to two-step that a password guards, or a recent sign-in where there is none. */
const GUARDED = new Set([
  "/two-factor/enable",
  OFF_PATH,
  "/two-factor/get-totp-uri",
  "/two-factor/generate-backup-codes",
]);
const RECENT_MS = 10 * 60_000;

/** Set by the organisation sign-in callback only, over anything the request carried. */
export const PROVIDER_SECOND_STEP_HEADER = "x-sso-second-step";
export const PROVIDER_COUNTS_HEADER = "x-sso-counts";

const PENDING = "two-step-provider-";

/** What a provider sign-in proved, held while its person types a code. */
export interface Pending {
  readonly ssoTenantId: string | null;
  readonly authenticatedAt: string | null;
  readonly providerSecondStep: boolean;
}

/** The provider sign-in a two-step code is finishing; null for any other request. */
export async function pendingProvider(
  ctx: GenericEndpointContext | null | undefined,
): Promise<Pending | null> {
  if (!ctx?.path || !CODE_PATHS.has(ctx.path) || ctx.context.session) return null;
  const cookie = ctx.context.createAuthCookie("two_factor");
  const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  if (!identifier) return null;
  const found = await ctx.context.internalAdapter.findVerificationValue(PENDING + identifier);
  if (!found || found.expiresAt < new Date()) return null;
  return JSON.parse(found.value) as Pending;
}

/** What a new session says about two-step: its own code, and its provider's. */
export function sessionSecondStep(
  ctx: GenericEndpointContext | null | undefined,
  session: { userId: string; secondStepAt?: unknown; providerSecondStep?: unknown },
  pending: Pending | null,
): { secondStepAt: Date | null; providerSecondStep: boolean } {
  const path = ctx?.path ?? "";
  if (CODE_PATHS.has(path)) {
    const before = ctx?.context.session?.session as { providerSecondStep?: unknown } | undefined;
    return {
      secondStepAt: new Date(),
      providerSecondStep: pending?.providerSecondStep ?? before?.providerSecondStep === true,
    };
  }
  if (path === ORG_CALLBACK)
    return {
      secondStepAt: null,
      providerSecondStep: ctx?.headers?.get(PROVIDER_SECOND_STEP_HEADER) === "1",
    };
  if (FRESH.has(path)) return { secondStepAt: null, providerSecondStep: false };
  // A session replacing another (a two-step setting changed) keeps what that one proved.
  const current = ctx?.context.session;
  const from = (current?.user.id === session.userId ? current.session : session) as {
    secondStepAt?: unknown;
    providerSecondStep?: unknown;
  };
  return {
    secondStepAt:
      path !== OFF_PATH && from.secondStepAt
        ? new Date(from.secondStepAt as string | number | Date)
        : null,
    providerSecondStep: from.providerSecondStep === true,
  };
}

/** The identifier of the challenge a response just set, read from its cookie. */
function challengeOf(headers: Headers | null | undefined): string | null {
  for (const line of headers?.getSetCookie() ?? []) {
    const [pair = ""] = line.split(";");
    const at = pair.indexOf("=");
    if (!pair.slice(0, at).endsWith(".two_factor")) continue;
    const value = decodeURIComponent(pair.slice(at + 1));
    if (value) return value.slice(0, value.lastIndexOf("."));
  }
  return null;
}

type Answer = { headers?: Headers | null; response?: unknown } | undefined;

/**
 * Better Auth's two-factor plugin, asked on every way in. `loginURL` is the dashboard page
 * that takes the code after a redirect.
 */
export function twoStepSignIn(db: Db, opts: { loginURL: string }) {
  const plugin = twoFactor({
    issuer: "dembrane",
    // Code, Google and Microsoft accounts have no password; `recentOrPassword` below
    // asks them for a recent sign-in instead.
    allowPasswordless: true,
  });
  const [challenge] = plugin.hooks.after;
  if (!challenge) throw new Error("the two-factor plugin has no sign-in challenge to extend");
  const ask = challenge.handler as unknown as (ctx: GenericEndpointContext) => Promise<Answer>;

  // Better Auth reads the answer of a hook, so there is always an object to read.
  const everyWayIn = async (ctx: GenericEndpointContext): Promise<NonNullable<Answer>> => {
    const data = ctx.context.newSession;
    if (!data) return {};
    // The organisation's provider counts where there are grounds that it asked itself.
    if (ctx.path === ORG_CALLBACK && ctx.headers?.get(PROVIDER_COUNTS_HEADER) === "1") return {};
    const redirect = BY_REDIRECT.has(ctx.path)
      ? (ctx.context as { returned?: { headers?: Headers | Record<string, string> } }).returned
      : undefined;
    const answer = (await ask(ctx)) ?? {};
    if (!data.user.twoFactorEnabled) return answer;
    if (ctx.context.newSession) {
      // Let through without a code: a device the person asked to be trusted.
      await markSecondStep(db, data.session.id);
      return answer;
    }
    const identifier = challengeOf(answer?.headers);
    const session = data.session as {
      ssoTenantId?: string | null;
      authenticatedAt?: Date | string | null;
      providerSecondStep?: boolean;
    };
    if (identifier && (session.ssoTenantId || session.authenticatedAt))
      await ctx.context.internalAdapter.createVerificationValue({
        identifier: PENDING + identifier,
        value: JSON.stringify({
          ssoTenantId: session.ssoTenantId ?? null,
          authenticatedAt: session.authenticatedAt
            ? new Date(session.authenticatedAt).toISOString()
            : null,
          providerSecondStep: session.providerSecondStep === true,
        } satisfies Pending),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      });
    if (!BY_REDIRECT.has(ctx.path)) return answer;
    const next = new Headers(redirect?.headers).get("location");
    const url = new URL(opts.loginURL);
    url.searchParams.set("two_step", "code");
    if (next) url.searchParams.set("next", next);
    const headers = new Headers(answer?.headers ?? undefined);
    headers.set("location", url.toString());
    return { headers, response: new APIError("FOUND", undefined, { location: url.toString() }) };
  };

  return {
    ...plugin,
    hooks: {
      after: [
        {
          matcher: (context: Parameters<typeof challenge.matcher>[0]) =>
            challenge.matcher(context) || ALSO_CHALLENGED.has(context.path ?? ""),
          handler: everyWayIn as unknown as typeof challenge.handler,
        },
      ],
    },
  };
}

/** A password proves the person for the two-step routes; without one, a recent sign-in does. */
async function recentOrPassword(ctx: GenericEndpointContext, userId: string, createdAt: Date) {
  const accounts = await ctx.context.internalAdapter.findAccounts(userId);
  if (accounts.some((a) => a.providerId === "credential" && a.password)) return;
  if (Date.now() - createdAt.getTime() > RECENT_MS)
    throw new APIError("FORBIDDEN", {
      code: "TWO_STEP_SIGN_IN_AGAIN",
      message: "Sign in again to change two-step sign-in",
    });
}

/** The rules around the two-factor routes: who may change two-step, and what a code marks. */
export function twoStepRules(db: Db): BetterAuthPlugin {
  return {
    id: "two-step-rules",
    hooks: {
      before: [
        {
          matcher: (context) => GUARDED.has(context.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            const found = await getSessionFromCtx(ctx);
            // Without a session the route itself refuses.
            if (!found) return;
            if (ctx.path === OFF_PATH && (await requiredOfPerson(db, found.user.id)))
              throw new APIError("FORBIDDEN", {
                code: "TWO_STEP_REQUIRED_BY_ORG",
                message: "An organisation you belong to requires two-step sign-in",
              });
            await recentOrPassword(ctx, found.user.id, new Date(found.session.createdAt));
          }),
        },
      ],
      after: [
        {
          // A code accepted on a session that was already signed in: it has now passed.
          matcher: (context) => CODE_PATHS.has(context.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.context.returned instanceof APIError || ctx.context.newSession) return;
            const current = ctx.context.session ?? (await getSessionFromCtx(ctx));
            if (current) await markSecondStep(db, current.session.id);
          }),
        },
        {
          matcher: (context) => context.path === OFF_PATH,
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.context.returned instanceof APIError) return;
            const userId = (ctx.context.newSession ?? ctx.context.session)?.user.id;
            if (!userId) return;
            await forgetSecondSteps(db, userId);
          }),
        },
      ],
    },
  };
}
