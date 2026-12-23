import type { Db } from "@dembrane/db";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { bearer } from "better-auth/plugins/bearer";
import { twoFactor } from "better-auth/plugins/two-factor";
import {
  clearWrongCodes,
  countCodeAttempt,
  forgetSecondSteps,
  heldOf,
  markCodesShown,
  markSecondStep,
  markSetUp,
  passedCode,
  requiredOfPerson,
  standings,
} from "./two-step";

/**
 * Two-step sign-in beyond the password. Better Auth asks for the code after a password; the
 * same question is asked here after an emailed code and Google, using the plugin's own
 * challenge so attempt limits, lockout and recovery codes work alike. No device is trusted:
 * the plugin's offer to skip the code for a month is turned down on the way in and out. An
 * organisation's own provider is not challenged at sign-in: where it gives no grounds, the
 * organisation that requires two-step asks for the code before it opens.
 */

const ORG_CALLBACK = "/org-sign-in/callback";
/** New sign-ins the plugin does not challenge by itself. */
const ALSO_CHALLENGED = new Set(["/sign-in/email-otp", "/sign-in/social", "/callback/:id"]);
/** The one the browser arrives at by following a redirect, so the answer is one too. */
const BY_REDIRECT = new Set(["/callback/:id"]);
/** Every route that starts a sign-in: nothing is carried over from an earlier session. */
const FRESH = new Set([...ALSO_CHALLENGED, "/sign-in/email", "/sign-up/email"]);
const BACKUP_PATH = "/two-factor/verify-backup-code";
const CODE_PATHS = new Set(["/two-factor/verify-totp", BACKUP_PATH]);
const REPLACE_PATH = "/other-sessions/replace-device";
const ORG_START_PATH = "/org-sign-in/start";
const OFF_PATH = "/two-factor/disable";
const NEW_CODES_PATH = "/two-factor/generate-backup-codes";
/** Every route that takes a code, and so could be asked to trust the device. */
const TAKES_CODE = new Set([...CODE_PATHS, "/two-factor/verify-otp"]);
/**
 * Changes to two-step that a password guards, or a recent sign-in where there is none.
 * With two-step on they also need the code to have been typed in this sign-in: each of
 * them reads or replaces what the code is made from.
 */
const GUARDED = new Set([
  "/two-factor/enable",
  OFF_PATH,
  "/two-factor/get-totp-uri",
  NEW_CODES_PATH,
]);
const RECENT_MS = 10 * 60_000;

/** The request's headers without the cookie that would let a device skip the code. */
function untrusted(headers: Headers | undefined): Headers {
  const next = new Headers(headers);
  const kept = (next.get("cookie") ?? "")
    .split(";")
    .filter((pair) => !(pair.split("=")[0] ?? "").trim().endsWith("trust_device"));
  next.set("cookie", kept.join(";"));
  return next;
}

/** Set by the organisation sign-in callback only, over anything the request carried. */
export const PROVIDER_SECOND_STEP_HEADER = "x-sso-second-step";

/** What a new session says about two-step: its own code, and its provider's. */
export function sessionSecondStep(
  ctx: GenericEndpointContext | null | undefined,
  session: { userId: string; secondStepAt?: unknown; providerSecondStep?: unknown },
): { secondStepAt: Date | null; providerSecondStep: boolean } {
  const path = ctx?.path ?? "";
  if (CODE_PATHS.has(path)) {
    const before = ctx?.context.session?.session as { providerSecondStep?: unknown } | undefined;
    return { secondStepAt: new Date(), providerSecondStep: before?.providerSecondStep === true };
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

type Answer = { headers?: Headers | null; response?: unknown } | undefined;

/**
 * Better Auth's two-factor plugin, asked on every way in. `loginURL` is the dashboard page
 * that takes the code after a redirect.
 */
export function twoStepSignIn(opts: { loginURL: string }) {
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
    const redirect = BY_REDIRECT.has(ctx.path)
      ? (ctx.context as { returned?: { headers?: Headers | Record<string, string> } }).returned
      : undefined;
    const answer = (await ask({ ...ctx, headers: untrusted(ctx.headers) })) ?? {};
    if (!data.user.twoFactorEnabled || !BY_REDIRECT.has(ctx.path)) return answer;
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

/** The bearer plugin's step that turns the token into the session cookie. */
type ReadBearer = {
  matcher: (context: GenericEndpointContext) => boolean;
  handler: (context: object) => Promise<{ context?: { headers?: Headers } } | undefined>;
};

/**
 * The session the route is about to act for. A before-hook sees the request as it arrived,
 * so a bearer token is read here the way the bearer plugin reads it for the route.
 */
async function sessionOfRequest(ctx: GenericEndpointContext) {
  const read = bearer().hooks.before[0] as unknown as ReadBearer;
  if (!read.matcher(ctx)) return getSessionFromCtx(ctx);
  const headers = (await read.handler({ ...ctx, returnHeaders: false }))?.context?.headers;
  return getSessionFromCtx(headers ? { ...ctx, headers } : ctx);
}

const codeFirst = () =>
  new APIError("FORBIDDEN", {
    code: "TWO_STEP_CODE_REQUIRED",
    message: "Enter your two-step sign-in code first",
  });

/** The rules around the two-factor routes: who may change two-step, and what a code marks. */
export function twoStepRules(db: Db): BetterAuthPlugin {
  return {
    id: "two-step-rules",
    hooks: {
      before: [
        {
          matcher: (context) => TAKES_CODE.has(context.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            const body = ctx.body as Record<string, unknown> | undefined;
            // The sign-in challenge counts its own attempts; a signed-in session has no
            // other limit on guessing.
            const found = await sessionOfRequest(ctx);
            // The recovery codes of a setup never finished prove nothing about anyone.
            const user = found?.user as { twoFactorEnabled?: unknown } | undefined;
            if (ctx.path === BACKUP_PATH && user && !user.twoFactorEnabled)
              throw new APIError("FORBIDDEN", {
                code: "TWO_STEP_NOT_SET_UP",
                message: "Finish setting two-step sign-in up first",
              });
            if (found && !(await countCodeAttempt(db, found.user.id)))
              throw new APIError("TOO_MANY_REQUESTS", {
                code: "ACCOUNT_TEMPORARILY_LOCKED",
                message: "Too many tries. Try again later",
              });
            // The right code switches two-step on inside this request, before the after hook
            // runs. The setup has to be dated as this one from that instant: with an older
            // date, another session of the person would count it as long standing.
            if (ctx.path === "/two-factor/verify-totp" && found && !user?.twoFactorEnabled)
              await markSetUp(db, found.user.id);
            if (body?.trustDevice) return { context: { body: { ...body, trustDevice: false } } };
          }),
        },
        {
          matcher: (context) => GUARDED.has(context.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            const found = await sessionOfRequest(ctx);
            // Whoever this is, the rules below have not been asked about them.
            if (!found) throw new APIError("UNAUTHORIZED");
            if (ctx.path === OFF_PATH && (await requiredOfPerson(db, found.user.id)))
              throw new APIError("FORBIDDEN", {
                code: "TWO_STEP_REQUIRED_BY_ORG",
                message: "An organisation you belong to requires two-step sign-in",
              });
            await recentOrPassword(ctx, found.user.id, new Date(found.session.createdAt));
            const { twoFactorEnabled } = found.user as { twoFactorEnabled?: unknown };
            const { secondStepAt } = found.session as { secondStepAt?: Date | string | null };
            const given = secondStepAt ? new Date(secondStepAt) : null;
            if (twoFactorEnabled && !(await passedCode(db, found.user.id, given)))
              throw codeFirst();
          }),
        },
        {
          // Signing another device out, and trying the organisation's Microsoft connection,
          // are not for a sign-in that still owes the code.
          matcher: (context) => context.path === REPLACE_PATH || context.path === ORG_START_PATH,
          handler: createAuthMiddleware(async (ctx) => {
            const body = ctx.body as { test?: boolean; orgId?: string } | undefined;
            if (ctx.path === ORG_START_PATH && !body?.test) return;
            const found = await sessionOfRequest(ctx);
            if (!found) throw new APIError("UNAUTHORIZED");
            const s = found.session as {
              secondStepAt?: Date | string | null;
              providerSecondStep?: boolean | null;
              ssoTenantId?: string | null;
            };
            const signIn = {
              secondStepAt: s.secondStepAt ? new Date(s.secondStepAt) : null,
              providerSecondStep: s.providerSecondStep === true,
              ssoTenantId: s.ssoTenantId ?? null,
            };
            const list = await standings(db, { userId: found.user.id, signIn });
            // The device choice comes before the setup screen can, so for it only a code
            // that is owed counts, not a setup still to be done.
            const owed =
              ctx.path === REPLACE_PATH
                ? list.some((o) => o.state === "code")
                : heldOf(list, signIn).has(body?.orgId ?? "");
            if (owed) throw codeFirst();
          }),
        },
      ],
      after: [
        {
          // A code accepted on a session that was already signed in: it has now passed.
          matcher: (context) => CODE_PATHS.has(context.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.context.returned instanceof APIError) return;
            const made = ctx.context.newSession;
            const current = made ?? ctx.context.session ?? (await getSessionFromCtx(ctx));
            if (!current) return;
            await clearWrongCodes(db, current.user.id);
            if (!made) await markSecondStep(db, current.session.id);
          }),
        },
        {
          // New codes, or the first code of a setup: either way they are on screen now.
          matcher: (context) =>
            context.path === NEW_CODES_PATH || context.path === "/two-factor/verify-totp",
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.context.returned instanceof APIError) return;
            const { session, newSession } = ctx.context;
            const setUp = Boolean(session && newSession && !session.user.twoFactorEnabled);
            if (ctx.path !== NEW_CODES_PATH && !setUp) return;
            const userId = (newSession ?? session ?? (await getSessionFromCtx(ctx)))?.user.id;
            if (!userId) return;
            if (setUp && newSession) {
              // The code that finished the setup was this sign-in's: both get one moment.
              const at = new Date();
              await markSetUp(db, userId, at);
              await markSecondStep(db, newSession.session.id, at);
            }
            await markCodesShown(db, userId);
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
