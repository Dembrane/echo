import {
  AUTH_ACTIONS,
  AUTH_EXCLUDED,
  type AuditEntry,
  type AuditTrail,
  collectOrgSignIns,
  type Identity,
  type OrgSignInNote,
  resultOf,
} from "@dembrane/audit";
import type { Context, MiddlewareHandler } from "hono";
import type { Deps, Env } from "../deps";
import { type Draft, smallJson, type Target } from "./audit";

/**
 * Entries per address for sign-in requests that end with nobody signed in. Anyone can send
 * these naming another person's address, so what they add to a trail stays bounded.
 */
export const ANONYMOUS_SIGN_INS = {
  name: "audit_anonymous_sign_in",
  capacity: 30,
  windowSeconds: 600,
};
/** The sign-in library's routes with an unknown name are recorded under their own path. */
const PLAIN_PATH = /^\/[a-z0-9-]+(\/[a-z0-9-]+)?$/;
const SECOND_STEP = /^\/two-factor\/verify-/;
/** Where Microsoft sends the browser back: a sign-in, or an admin testing the connection. */
const ORG_CALLBACK = "/org-sign-in/callback";
/** Routes whose success is a new session. */
const SIGNS_IN = new Set(["/sign-in/email", "/sign-in/email-otp"]);
/**
 * Routes about the account the request names, which a browser already signed in as someone
 * else may send.
 */
const BY_ADDRESS = new Set([
  ...SIGNS_IN,
  ORG_CALLBACK,
  "/sign-up/email",
  "/email-otp/send-verification-otp",
  "/request-password-reset",
  "/forget-password",
]);

interface Recording {
  entries(
    c: Context<Env>,
    at: Date,
    who: Identity | null,
    kind: AuditEntry["actorKind"],
    targets: readonly Target[],
    draft: Draft,
    application: string,
  ): Promise<AuditEntry[]>;
  guard<T>(c: Context<Env>, what: string, run: () => Promise<T>, or: T): Promise<T>;
}

/** A request cookie's value. The secure variant is what deployed environments set. */
function cookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name || key === `__Secure-${name}`) return decodeURIComponent(rest.join("="));
  }
  return null;
}

/** The session token the response signs the caller in with, if it signs anyone in. */
export function newSessionToken(response: Response, name: string): string | null {
  let token: string | null = null;
  for (const line of response.headers.getSetCookie()) {
    const [pair = "", ...attributes] = line.split(";");
    const [key, ...rest] = pair.split("=");
    if (key !== name && key !== `__Secure-${name}`) continue;
    const value = decodeURIComponent(rest.join("="));
    const expired = attributes.some((a) => a.trim().toLowerCase() === "max-age=0");
    token = value && !expired ? (value.split(".")[0] ?? null) : null;
  }
  return token;
}

/** The pending second step the response asks for, if it asks for one. */
function newChallenge(response: Response): string | null {
  for (const line of response.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const [key, ...rest] = pair.split("=");
    if (!key?.endsWith(".two_factor")) continue;
    const value = decodeURIComponent(rest.join("="));
    if (value) return value.slice(0, value.lastIndexOf("."));
  }
  return null;
}

/**
 * Sign-in, sign-in failure, sign-out, two-step and password changes. These requests often
 * have no session, so who they concern comes from what they carry: the address typed (only
 * when an account has it), the pending second step, the reset token, or the session the
 * answer creates. The address, token and password are never stored.
 */
export function authAudit(
  deps: Deps,
  trail: AuditTrail,
  { entries, guard }: Recording,
): MiddlewareHandler<Env> {
  const prefix = deps.config.auth.cookiePrefix ?? "dembrane";

  return async (c, next) => {
    const method = c.req.method;
    const path = c.req.path.slice("/api/auth".length).replace(/\/$/, "");
    const social = path.startsWith("/callback/");
    const callback = path === ORG_CALLBACK;
    const reads = social || callback || path === "/verify-email";
    if (path in AUTH_EXCLUDED || (method !== "POST" && !(method === "GET" && reads))) return next();
    const at = new Date();

    // Before the route runs: signing out and password resets destroy what says who it was.
    const before = await guard(
      c,
      "auth actor",
      async () => {
        const session = BY_ADDRESS.has(path)
          ? null
          : await deps.auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
        if (session?.user)
          return {
            signedIn: true,
            who: await trail.actors.byAccount(session.user.id),
            email: null,
          };
        const body = (await smallJson(c.req.raw)) as { email?: unknown; token?: unknown } | null;
        let account: string | null = null;
        const pending = cookie(c.req.header("cookie"), `${prefix}.two_factor`);
        if (SECOND_STEP.test(path) && pending)
          account = await trail.actors.verificationOwner(
            pending.slice(0, pending.lastIndexOf(".")),
          );
        const reset = typeof body?.token === "string" ? body.token : c.req.query("token");
        if (path === "/reset-password" && reset)
          account = await trail.actors.verificationOwner(`reset-password:${reset}`);
        const email = typeof body?.email === "string" ? body.email : null;
        return {
          signedIn: false,
          who: account
            ? await trail.actors.byAccount(account)
            : email
              ? await trail.actors.byEmail(email)
              : null,
          email,
        };
      },
      { signedIn: false, who: null, email: null },
    );

    const noted = await collectOrgSignIns(next);

    const status = c.res.status;
    const known = social ? "auth.sign_in" : AUTH_ACTIONS[path];
    if (!known && (status === 404 || !PLAIN_PATH.test(path))) return;
    const token = newSessionToken(c.res, `${prefix}.session_token`);
    const context = {
      action: known ?? path,
      requestId: c.get("requestId"),
      status,
    };

    const test = noted.find((n) => n.type === "test_passed" || n.type === "test_failed");
    if (test) {
      await trail.writer.write(() => testEntries(c, at, test), { ...context, action: "sso.test" });
      return;
    }
    /** The organisation whose Microsoft sign-in this was. */
    const through = noted[0]?.orgId;

    // Awaited, so the sign-in or account change is on record before the answer leaves.
    await trail.writer.write(async () => {
      let who = before.who;
      // A new session names its owner better than anything the request said.
      const owner = token ? await trail.actors.sessionOwner(token) : null;
      if (owner) who = await trail.actors.byAccount(owner);
      const signedInNow = owner !== null;
      const challenge = signedInNow ? null : newChallenge(c.res);
      if (challenge && !who) {
        const account = await trail.actors.verificationOwner(challenge);
        if (account) who = await trail.actors.byAccount(account);
      }
      if (
        !before.signedIn &&
        !signedInNow &&
        !(await deps.limiter.allow(ANONYMOUS_SIGN_INS, c.get("clientIp") || "unknown"))
      )
        return [];
      if (!who && path === "/sign-up/email" && before.email)
        who = await trail.actors.byEmail(before.email);

      let action = known ?? `${method} /api/auth${path}`;
      let result = resultOf(status);
      // A second step without a session is the end of a sign-in, not a check of a code.
      if (SECOND_STEP.test(path) && !before.signedIn) action = "auth.sign_in";
      // A callback answers with a redirect whether or not it signed anyone in.
      if (!signedInNow && !challenge && (callback || (social && !before.signedIn)))
        result = "failed";
      // Who it is has been proved one way and a code is still to come.
      if (challenge || (SIGNS_IN.has(path) && result === "ok" && !signedInNow)) {
        action = "auth.sign_in_second_step_needed";
        if (challenge) result = "ok";
      }

      return entries(
        c,
        at,
        who,
        who?.isStaff ? "staff" : "user",
        through ? await placesOf(who, through) : [],
        { action, object: null, status, result },
        "api",
      );
    }, context);
  };

  /**
   * A sign-in through an organisation's Microsoft reaches that organisation, with or
   * without anyone known, beside the person's own.
   */
  async function placesOf(who: Identity | null, orgId: string): Promise<Target[]> {
    const own = who?.appUserId
      ? await trail.actors.organisationsOf(who.appUserId, who.isStaff)
      : [];
    return [...new Set([orgId, ...own])].map((id) => ({
      orgId: id,
      workspaceId: null,
      projectId: null,
    }));
  }

  /** An admin's test of the connection: on that organisation's trail only. */
  async function testEntries(c: Context<Env>, at: Date, test: OrgSignInNote) {
    const who = test.userId ? await trail.actors.byAccount(test.userId) : null;
    return entries(
      c,
      at,
      who,
      who?.isStaff ? "staff" : "user",
      [{ orgId: test.orgId, workspaceId: null, projectId: null }],
      {
        action: "sso.test",
        object: { type: "sso_connection", id: test.orgId },
        status: c.res.status,
        result: test.type === "test_passed" ? "ok" : "failed",
      },
      "api",
    );
  }
}
