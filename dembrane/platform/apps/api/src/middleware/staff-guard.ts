import type { StaffAudit, StaffAuditEntry } from "@dembrane/access";
import { BadRequestError, ForbiddenError } from "@dembrane/core";
import { type Ctx, requireUser } from "@dembrane/http";
import type { Limit } from "@dembrane/ratelimit";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Deps, Env } from "../deps";

const confirmation = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
const activity = { name: "staff.activity", capacity: 30, windowSeconds: 60 };
const attempts = { name: "staff.confirm", capacity: 5, windowSeconds: 300 };
const records = { name: "staff.ticket", capacity: 120, windowSeconds: 900 };
const lists = { name: "staff.lists", capacity: 60, windowSeconds: 900 };
const contacts = { name: "staff.contacts", capacity: 30, windowSeconds: 900 };
const networks = { name: "staff.network", capacity: 30, windowSeconds: 900 };
const reviews = { name: "staff.domains", capacity: 30, windowSeconds: 900 };
const decisions = { name: "staff.domain_decisions", capacity: 20, windowSeconds: 900 };
const documents = { name: "staff.documents", capacity: 60, windowSeconds: 900 };
const searches = { name: "staff.search", capacity: 120, windowSeconds: 900 };
const bulk = { name: "staff.exports", capacity: 3, windowSeconds: 3600 };

/** Charge the same account across tabs, sessions and keys. Include alternate
 * responses that return ticket content, even after a write. */
function budget(entry: StaffAuditEntry): Limit | null {
  switch (entry.action) {
    case "person.export":
    case "person.erase":
    case "access.matrix.export":
    case "accounts.document.evidence":
    case "governance.audit_events.export":
      return bulk;
    case "gtm.org.signals":
      return contacts;
    case "gtm.network.read":
      return networks;
    case "gtm.domains.review":
      return reviews;
    case "gtm.domains.decide":
      return decisions;
    case "staff.search":
      return searches;
    case "accounts.document.file":
    case "accounts.document.signed_pdf":
    case "accounts.document.read":
      return documents;
    case "accounts.ticket.read":
    case "accounts.ticket.reply":
    case "accounts.ticket.open":
    case "accounts.ticket.close":
    case "staff.crm.people.read":
      return records;
    case "support.ticket.list":
    case "support.person.find":
    case "staff.crm.people.list":
    case "accounts.card":
    case "accounts.update":
    case "accounts.enable":
    case "staff.triage.list":
    case "communications.contacts.list":
    case "communications.campaign.sends":
    case "communications.audience.preview":
      return lists;
    default:
      return entry.permission === "staff:support" &&
        (entry.action.startsWith("support.ticket.") || entry.action === "support.attachment.read")
        ? records
        : null;
  }
}

/** Keep operational warnings independent of the staff audit table. Never include a
 * submitted code, query, target record or content in a volume warning. */
export function staffLimitWarning(logger: Deps["logger"]) {
  return (limit: Limit, userId: string) => {
    if (!limit.name.startsWith("staff.") && limit.name !== "staff_unscoped_transcription") return;
    logger.warn(
      {
        signal: "staff.limit",
        actor_id: userId,
        limit: limit.name,
        window_seconds: limit.windowSeconds,
      },
      "staff request limit reached",
    );
  };
}

export function limitedStaffAudit({
  staffAudit,
  limiter,
}: Pick<Deps, "staffAudit" | "limiter">): StaffAudit {
  return {
    async record(who, entry) {
      const limit = budget(entry);
      if (limit) await limiter.checkSensitive(limit, who.directusUserId);
      await staffAudit.record(who, entry);
    },
  };
}

export function installStaffGuard(app: Hono<Env>, deps: Deps) {
  for (const path of [
    "/api/v2/admin/*",
    "/api/v2/me/*",
    "/api/v2/billing-accounts/*",
    "/api/user-settings/audit-logs/*",
  ])
    app.use(path, async (c, next) => {
      await next();
      c.header("Cache-Control", "private, no-store");
    });
  function requireStaffBrowser(c: Ctx, allowUnlock: boolean) {
    const who = requireUser(c);
    const id = c.get("staffSessionId");
    if (
      !id ||
      who.apiKey ||
      who.authKind === "staff_api_key" ||
      !(
        (who.isStaff && (who.staffPolicies?.length || who.staffReadOnly?.length)) ||
        (allowUnlock && who.staffLocked === true)
      )
    )
      throw new ForbiddenError("access.staff_only");
    const origin = c.req.header("origin");
    if (
      (origin && origin !== new URL(deps.config.http.dashboardUrl).origin) ||
      c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
    )
      throw new BadRequestError("request.invalid");
    return { who, id };
  }

  // The dashboard sends an empty notification after user input. GETs, /me
  // refreshes, focus and queue polling never renew the inactivity window.
  app.post("/api/v2/admin/access/activity", bodyLimit({ maxSize: 128 }), async (c) => {
    const { who, id } = requireStaffBrowser(c, false);
    await deps.limiter.checkSensitive(activity, who.directusUserId);
    if (!z.strictObject({}).safeParse(await c.req.json().catch(() => null)).success)
      throw new BadRequestError("request.invalid");
    const until = await deps.identity.recordStaffActivity(who.directusUserId, id, new Date());
    if (!until) throw new ForbiddenError("access.staff_only");
    return c.json({ staff_idle_ms: Math.max(0, until - Date.now()) });
  });

  app.post("/api/v2/admin/access/confirm", bodyLimit({ maxSize: 1024 }), async (c) => {
    const { who, id } = requireStaffBrowser(c, true);
    await deps.limiter.checkSensitive(attempts, who.directusUserId);
    // Never echo a submitted code in a validation error, a log line or the audit trail.
    const input = confirmation.safeParse(await c.req.json().catch(() => null));
    if (
      !input.success ||
      !(await deps.identity.confirmStaffSession(
        who.directusUserId,
        id,
        input.data.code,
        new Date(),
      ))
    )
      throw new ForbiddenError("staff.confirmation_required");
    return c.json({ ok: true });
  });
}
