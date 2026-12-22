import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  newId,
  RateLimitedError,
  UnauthenticatedError,
  ValidationError,
} from "@dembrane/core";
import { type Ctx, type Env, requireUser, v } from "@dembrane/http";
import { Hono } from "hono";
import type { AccountDeps } from "./deps";
import { passwordProblems } from "./password";
import { cleanName } from "./service";
import { accountStorage } from "./storage";

/**
 * Uploads that land in a public folder must be images a browser renders inertly: raster
 * formats only, no SVG (spec L-23), and a size cap.
 */
const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

// One count per person across every place settings checks a password or a six-digit code:
// without it, whoever holds an open session can try them one after another.
const CREDENTIAL_LIMIT = { name: "account_credential_check", capacity: 10, windowSeconds: 900 };

/**
 * /api/user-settings: the caller's own profile, password, two-factor, avatar, whitelabel
 * logo and account deletion. Every write targets the caller's own ids from the session;
 * no route takes a user id, so nobody can change another user's email, role or password.
 */
export function settingsRoutes(deps: AccountDeps) {
  const store = accountStorage(deps.db);
  const base = "/api/user-settings";

  const upload = async (c: Ctx, folderName: string, field: "avatar" | "whitelabel_logo") => {
    const who = requireUser(c);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const file = form.file;
    if (!(file instanceof File)) {
      const issues = [
        {
          type: "missing",
          loc: ["body", "file"],
          msg: "Field required",
          input: null,
          url: "https://errors.pydantic.dev/2.12/v/missing",
        },
      ];
      throw new ValidationError("validation.invalid_input", {
        details: issues,
        params: { fields: v.fieldProblems(issues) },
      });
    }
    const type = file.type || "image/png";
    const ext = IMAGE_TYPES[type];
    if (!ext) throw new BadRequestError("account.image_type");
    if (file.size > MAX_UPLOAD_BYTES)
      throw new BadRequestError("account.image_too_large", { params: { max_mb: 5 } });

    const now = new Date();
    const folderId = (await store.folderId(folderName)) ?? (await store.createFolder(folderName));
    const id = newId();
    const key = `${id}.${ext}`;
    await deps.files.put(key, await file.arrayBuffer(), type);
    await store.insertFile(
      {
        id,
        storage: deps.settings.directusStorageLocation,
        filename_disk: key,
        filename_download: file.name || key,
        title: fileTitle(file.name || key),
        type,
        folder: folderId,
        uploaded_by: who.directusUserId,
        filesize: file.size,
      },
      now,
    );
    await store.updateDirectusUser(who.directusUserId, { [field]: id });
    if (field === "avatar") await deps.identity.setImage(who.directusUserId, id);
    return c.json({ file_id: id });
  };

  const remove = async (c: Ctx, field: "avatar" | "whitelabel_logo") => {
    const who = requireUser(c);
    const current = await store.directusFileRef(who.directusUserId, field);
    await store.updateDirectusUser(who.directusUserId, { [field]: null });
    if (current && field === "avatar") await deps.identity.setImage(who.directusUserId, null);
    if (current) {
      try {
        const disk = await store.deleteFile(current);
        if (disk) await deps.files.delete(disk);
      } catch (err) {
        deps.logger?.warn({ err, fileId: current }, "old upload not deleted");
      }
    }
    return c.json({ status: "ok" });
  };

  return new Hono<Env>()
    .get(`${base}/me`, async (c) => {
      const who = requireUser(c);
      const p = await store.settingsProfile(who.directusUserId);
      if (!p) throw new NotFoundError("account.user_not_found");
      return c.json({ ...p, tfa_enabled: await deps.identity.totpEnabled(who.directusUserId) });
    })
    .patch(`${base}/password`, async (c) => {
      const who = requireUser(c);
      const signedIn = await deps.auth.api.getSession({ headers: c.req.raw.headers });
      const { body } = await v.validate(c, {
        body: { current_password: v.str(), new_password: v.str() },
      });
      const problems = passwordProblems(body.new_password);
      if (problems.length)
        throw new BadRequestError("account.password_weak", {
          params: { problems: problems.join("; ") },
        });
      await deps.limiter.check(CREDENTIAL_LIMIT, who.directusUserId);
      const r = await deps.identity.changePassword(
        who.directusUserId,
        body.current_password,
        body.new_password,
        signedIn?.session.id ?? null,
      );
      if (r === "wrong_current") throw new BadRequestError("account.password_incorrect");
      return c.json({ status: "ok" });
    })
    .post(`${base}/tfa/generate`, async (c) => {
      const who = requireUser(c);
      const { body } = await v.validate(c, { body: { password: v.str() } });
      await deps.limiter.check(CREDENTIAL_LIMIT, who.directusUserId);
      const r = await deps.identity.generateTotp(who.directusUserId, body.password, "dembrane");
      if (r === "wrong_password") throw new UnauthenticatedError("account.credentials_invalid");
      if (r === "already_enabled") throw new BadRequestError("account.tfa_already_enabled");
      return c.json(r);
    })
    .post(`${base}/tfa/enable`, async (c) => {
      const who = requireUser(c);
      const { body } = await v.validate(c, { body: { otp: v.str(), secret: v.str() } });
      if (await deps.identity.totpEnabled(who.directusUserId))
        throw new BadRequestError("account.tfa_already_enabled");
      await deps.limiter.check(CREDENTIAL_LIMIT, who.directusUserId);
      const signedIn = await deps.auth.api.getSession({ headers: c.req.raw.headers });
      const r = await deps.identity.enableTotp(
        who.directusUserId,
        body.otp,
        signedIn?.session.id ?? null,
      );
      if (r !== "ok") throw new BadRequestError("account.otp_invalid");
      const codes = await deps.identity.recoveryCodes(who.directusUserId);
      return c.json({ status: "ok", backup_codes: codes });
    })
    .post(`${base}/tfa/disable`, async (c) => {
      const who = requireUser(c);
      const { body } = await v.validate(c, { body: { otp: v.str() } });
      await deps.limiter.check(CREDENTIAL_LIMIT, who.directusUserId);
      const r = await deps.identity.disableTotp(who.directusUserId, body.otp);
      if (r === "not_enabled")
        throw new BadRequestError("account.tfa_not_enabled", {
          params: { user_id: who.directusUserId },
        });
      if (r === "required_by_org") throw new ForbiddenError("two_step.required_by_org");
      if (r === "locked")
        throw new RateLimitedError("rate_limit.exceeded", {
          params: { retry_after_seconds: 15 * 60 },
        });
      if (r === "invalid") throw new BadRequestError("account.otp_invalid");
      return c.json({ status: "ok" });
    })
    .post(`${base}/whitelabel-logo`, (c) => upload(c, "custom_logos", "whitelabel_logo"))
    .delete(`${base}/whitelabel-logo`, (c) => remove(c, "whitelabel_logo"))
    .patch(`${base}/name`, async (c) => {
      const who = requireUser(c);
      const { body } = await v.validate(c, { body: { first_name: v.str() } });
      // Both names: the Directus profile, and app_user.display_name, which the app shows.
      await store.updateDirectusUser(who.directusUserId, { first_name: body.first_name });
      const cleaned = cleanName(body.first_name);
      const app = await store.appUser(who.directusUserId);
      if (app && cleaned) await store.updateAppUserDisplayName(app.id, cleaned, new Date());
      return c.json({ status: "ok" });
    })
    .post(`${base}/avatar`, (c) => upload(c, "avatars", "avatar"))
    .delete(`${base}/avatar`, (c) => remove(c, "avatar"))
    .delete(`${base}/account`, async (c) => {
      const who = requireUser(c);
      // App Store guideline 5.1.1(v): sign-in stops now, data is purged within 30 days.
      const day = new Date().toISOString().slice(0, 10);
      await deps.identity.suspend(
        who.directusUserId,
        `deletion requested in-app on ${day}, purge within 30 days`,
      );
      deps.logger?.info({ userId: who.directusUserId }, "account suspended pending deletion");
      return c.json({ status: "ok" });
    });
}

/** Directus's title for an upload: the file name without extension, words capitalised. */
export function fileTitle(filename: string): string {
  const stem = filename.replace(/\.[^.]+$/, "");
  return stem
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
