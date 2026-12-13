import { render, subjectOf } from "@dembrane/account";
import { BadRequestError, ConflictError, ForbiddenError } from "@dembrane/core";
import { type Ctx, requireAccountConfirmation, requireUser } from "@dembrane/http";
import { localeOfEmail } from "@dembrane/i18n";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Deps, Env } from "../deps";

const request = z.strictObject({ session: z.string().regex(/^[a-f0-9]{64}$/) });
const verify = request.extend({ code: z.string().regex(/^\d{6}$/) });
const sends = { name: "account.confirm.send", capacity: 1, windowSeconds: 60 };
const attempts = { name: "account.confirm.verify", capacity: 5, windowSeconds: 300 };

/** A browser proving an existing sign-in, never a login or a change of identity. */
export function installAccountConfirmation(app: Hono<Env>, deps: Deps) {
  function target(c: Ctx, binding: string) {
    const who = requireUser(c);
    const sessionId = c.get("customerSessionId");
    const origin = c.req.header("origin");
    if (
      !sessionId ||
      who.apiKey ||
      who.authKind === "staff_api_key" ||
      (origin && origin !== new URL(deps.config.http.dashboardUrl).origin) ||
      c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
    )
      throw new ForbiddenError("access.forbidden");
    if (binding !== who.accountChallenge?.session)
      throw new ConflictError("auth.confirmation_changed");
    return { userId: who.directusUserId, sessionId, binding };
  }

  // Check before uploading a support ticket or sending an invitation batch.
  // This id detects a change of browser. The write still checks its own permission.
  app.post("/api/v2/me/confirmation/check", bodyLimit({ maxSize: 128 }), async (c) => {
    c.header("cache-control", "private, no-store");
    if (!z.strictObject({}).safeParse(await c.req.json().catch(() => null)).success)
      throw new BadRequestError("request.invalid");
    const who = requireUser(c);
    if (!who.accountChallenge) throw new ForbiddenError("access.forbidden");
    const { session } = who.accountChallenge;
    target(c, session);
    requireAccountConfirmation(who);
    return c.json({ session });
  });

  app.post("/api/v2/me/confirmation/code", bodyLimit({ maxSize: 1024 }), async (c) => {
    c.header("cache-control", "private, no-store");
    const input = request.safeParse(await c.req.json().catch(() => null));
    if (!input.success) throw new BadRequestError("request.invalid");
    const browser = target(c, input.data.session);
    await deps.limiter.checkSensitive(sends, browser.userId);
    await deps.identity.issueAccountCode(browser, async (email, code) => {
      const language = await localeOfEmail(deps.db, email).catch(() => null);
      const mail = { template: "account_confirmation_code", data: { code } } as const;
      const result = await deps.mailer.send({
        to: email,
        subject: subjectOf(mail, language) as string,
        ...render(mail, language),
        tags: [mail.template],
      });
      if (result.suppressed) throw new Error("Confirmation mail suppressed");
    });
    return c.json({ ok: true });
  });

  app.post("/api/v2/me/confirmation/verify", bodyLimit({ maxSize: 1024 }), async (c) => {
    c.header("cache-control", "private, no-store");
    // Parse locally. Never include a submitted code in errors or audit events.
    const input = verify.safeParse(await c.req.json().catch(() => null));
    if (!input.success) throw new BadRequestError("account.otp_invalid");
    const browser = target(c, input.data.session);
    await deps.limiter.checkSensitive(attempts, browser.userId);
    if (!(await deps.identity.confirmAccountSession(browser, input.data.code)))
      throw new BadRequestError("account.otp_invalid");
    return c.json({ ok: true });
  });
}
