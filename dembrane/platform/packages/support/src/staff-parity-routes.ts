import { hasStaffPolicy, requireStaff, type StaffAudit } from "@dembrane/access";
import {
  BadRequestError,
  ForbiddenError,
  isUuid,
  NotFoundError,
  newId,
  StatusError,
  UnavailableError,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import type { Completer } from "@dembrane/llm";
import type { Limit, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { MESSAGE_VISIBILITIES, TICKET_CATEGORIES, TICKET_STATUSES } from "./model";
import {
  computeDefaultSlaDueAt,
  type SupportCustomerCard,
  type SupportLabelRecord,
  type SupportMacroRecord,
  type SupportStaffParityStorage,
  supportStaffParityStorage,
  TICKET_PRIORITIES,
  type TicketParityMeta,
  type UpdateSupportMacroPatch,
  type UpdateTicketTriagePatch,
} from "./staff-parity-storage";
import {
  drizzleSupportTranslationStorage,
  readTicketTranslationStatus,
  resolveReplyTargetLanguage,
  type SupportTranslationStorage,
  translateSupportReply,
  translateSupportThread,
} from "./translate";

export type SupportStaffParityRouteDeps = {
  readonly staffAudit: StaffAudit;
  /** Counts the translations one staff member asks the language model for. */
  readonly limiter: RateLimiter;
  readonly completer?: Completer | null;
  readonly translationStorage?: SupportTranslationStorage;
  readonly now?: () => Date;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: SupportStaffParityStorage }
  | { readonly db?: Db; readonly storage: SupportStaffParityStorage }
);

/**
 * Translations by the language model one staff member, or a key acting as them, may ask for
 * in an hour: every reply translation, and every thread translation that sets the cache aside.
 */
export const TRANSLATE_LIMIT: Limit = {
  name: "support.translate",
  capacity: 120,
  windowSeconds: 3600,
};

// The largest thing sent here is a macro or a reply to translate, 10,000 characters. Past
// this a body is refused before it is parsed.
const bodySize = bodyLimit({
  maxSize: 64 * 1024,
  onError: () => {
    throw new StatusError(413, "request.too_large");
  },
});

const MAX_BATCH_TICKET_IDS = 500;
const MAX_BULK_TICKETS = 100;
const MAX_LABELS_PER_TICKET = 50;
// Lowercase words, optionally namespaced with single colons: "billing", "automation:sla-check".
const LABEL_SLUG_RE = /^(?=.{1,64}$)[a-z0-9][a-z0-9_-]*(?::[a-z0-9][a-z0-9_-]*)*$/;
const MACRO_SHORTCUT_RE = /^\/[a-z0-9][a-z0-9_-]{0,62}$/;

export function normalizeLabelSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_:-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/-?:[-:]*/g, ":")
    .replace(/^[-:]+|[-:]+$/g, "");
}

export function normalizeMacroShortcut(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  return cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

const IsoTimestamp = z.iso.datetime({ offset: true });
const PrioritySchema = z.enum(TICKET_PRIORITIES);
const CategorySchema = z.enum(TICKET_CATEGORIES);
const StatusSchema = z.enum(TICKET_STATUSES);
const VisibilitySchema = z.enum(MESSAGE_VISIBILITIES);

const CreateLabelBody = z.object({
  slug: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  color: z.string().trim().min(1).max(32).nullable().optional(),
});

const TicketsMetaQuery = z.object({
  ticket_ids: z.string().optional(),
});

const PatchTicketTriageBody = z.object({
  priority: PrioritySchema.optional(),
  snoozedUntil: IsoTimestamp.nullable().optional(),
  snoozed_until: IsoTimestamp.nullable().optional(),
  slaDueAt: IsoTimestamp.nullable().optional(),
  sla_due_at: IsoTimestamp.nullable().optional(),
  label_ids: z.array(z.guid()).max(MAX_LABELS_PER_TICKET).optional(),
  labelIds: z.array(z.guid()).max(MAX_LABELS_PER_TICKET).optional(),
});

const BulkTicketsBody = z.strictObject({
  ticket_ids: z.array(z.guid()).min(1).max(MAX_BULK_TICKETS),
  priority: PrioritySchema.optional(),
  category: CategorySchema.nullable().optional(),
  add_label_id: z.guid().optional(),
  snoozed_until: IsoTimestamp.nullable().optional(),
});

const CreateMacroBody = z.object({
  shortcut: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(10_000),
  visibility: VisibilitySchema.default("public"),
  set_category: CategorySchema.nullable().optional(),
  set_priority: PrioritySchema.nullable().optional(),
  set_status: StatusSchema.nullable().optional(),
});

const PatchMacroBody = z.object({
  shortcut: z.string().trim().min(1).max(64).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  body: z.string().trim().min(1).max(10_000).optional(),
  visibility: VisibilitySchema.optional(),
  set_category: CategorySchema.nullable().optional(),
  set_priority: PrioritySchema.nullable().optional(),
  set_status: StatusSchema.nullable().optional(),
});

const TranslateThreadBody = z.object({
  force: z.boolean().optional(),
});

const TranslateReplyBody = z.object({
  body: z.string().trim().min(1).max(10_000),
  target_language: z.string().trim().min(1).max(64).optional(),
});

export interface TicketsMetaBatchResponse {
  readonly tickets: Record<string, TicketParityMeta>;
}

/**
 * Plain/Chatwoot parity staff support routes under `/api/v2/admin/support` (`staff:support`):
 * labels, single & batch ticket triage metadata, priority/snooze/SLA triage, bulk operations,
 * auto-seeded canned response macros, and Customer & Org 360° sidebar cards.
 */
export function createSupportStaffParityRoutes(deps: SupportStaffParityRouteDeps) {
  const storage = deps.storage ?? (deps.db ? supportStaffParityStorage(deps.db) : null);
  if (!storage) {
    throw new Error("createSupportStaffParityRoutes requires db or storage");
  }
  const translationStorage =
    deps.translationStorage ?? (deps.db ? drizzleSupportTranslationStorage(deps.db) : null);
  const clock = deps.now ?? deps.clock ?? (() => new Date());

  /** Refuses a caller who may not use these routes, before anything they sent is read. */
  function allow(c: Ctx) {
    const who = requireUser(c);
    if (!hasStaffPolicy(who, "staff:support"))
      throw new ForbiddenError("access.staff_only", { message: "Staff-only" });
    return who;
  }

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:support",
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  const app = new Hono<Env>();
  const S = "/api/v2/admin/support";

  // ── Labels ─────────────────────────────────────────────────────────────
  app.get(`${S}/labels`, async (c) => {
    await staff(c, "support.labels.list");
    const labels: SupportLabelRecord[] = await storage.listLabels();
    return c.json({ labels });
  });

  app.post(`${S}/labels`, bodySize, async (c) => {
    allow(c);
    const data = await body(c, CreateLabelBody);
    const slug = normalizeLabelSlug(data.slug);
    if (!LABEL_SLUG_RE.test(slug)) {
      throw new BadRequestError("request.invalid", {
        message:
          "Label slug must start with an alphanumeric character and use lowercase slug syntax",
      });
    }
    const id = newId();
    await staff(c, "support.labels.create", ["support_label", id], { slug });
    const created = await storage.createLabel({
      id,
      slug,
      name: data.name,
      color: data.color ?? null,
      nowIso: clock().toISOString(),
    });
    return c.json(created, 201);
  });

  app.delete(`${S}/labels/:label_id`, async (c) => {
    const labelId = c.req.param("label_id");
    await staff(c, "support.labels.delete", ["support_label", labelId]);
    if (!isUuid(labelId)) {
      throw new NotFoundError("request.route_not_found", { message: "Label not found" });
    }
    const deleted = await storage.deleteLabel(labelId);
    if (!deleted) {
      throw new NotFoundError("request.route_not_found", { message: "Label not found" });
    }
    return c.json({ status: "ok", id: labelId });
  });

  // ── Ticket Triage Meta (single & batch) ────────────────────────────────
  app.get(`${S}/tickets/:ticket_id/meta`, async (c) => {
    const ticketId = c.req.param("ticket_id");
    await staff(c, "support.ticket.meta.read", ["ticket", ticketId]);
    if (!isUuid(ticketId)) {
      throw new NotFoundError("support.ticket_not_found");
    }
    const meta = await storage.getTicketMeta(ticketId);
    if (!meta) {
      throw new NotFoundError("support.ticket_not_found");
    }
    return c.json(meta);
  });

  app.get(`${S}/tickets-meta`, async (c) => {
    const query = parse(TicketsMetaQuery, { ticket_ids: c.req.query("ticket_ids") }, "query");
    const ids = [
      ...new Set(
        (query.ticket_ids ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    if (ids.length > MAX_BATCH_TICKET_IDS) {
      throw new BadRequestError("request.invalid", {
        message: `At most ${MAX_BATCH_TICKET_IDS} ticket_ids may be requested at once`,
      });
    }
    await staff(c, "support.ticket.meta.batch_read", undefined, { count: ids.length });
    const tickets = ids.length ? await storage.getTicketsMetaBatch(ids) : {};
    return c.json({ tickets } satisfies TicketsMetaBatchResponse);
  });

  app.patch(`${S}/tickets/:ticket_id/triage`, bodySize, async (c) => {
    const ticketId = c.req.param("ticket_id");
    allow(c);
    const data = await body(c, PatchTicketTriageBody);
    await staff(c, "support.ticket.triage", ["ticket", ticketId]);
    if (!isUuid(ticketId)) {
      throw new NotFoundError("support.ticket_not_found");
    }

    const snoozedInput = data.snoozed_until !== undefined ? data.snoozed_until : data.snoozedUntil;
    const slaInput = data.sla_due_at !== undefined ? data.sla_due_at : data.slaDueAt;
    const labelIdsInput = data.label_ids !== undefined ? data.label_ids : data.labelIds;

    if (
      data.priority === undefined &&
      snoozedInput === undefined &&
      slaInput === undefined &&
      labelIdsInput === undefined
    ) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    const target = await storage.getTicketTriageTarget(ticketId);
    if (!target) {
      throw new NotFoundError("support.ticket_not_found");
    }

    const dedupedLabelIds = labelIdsInput !== undefined ? [...new Set(labelIdsInput)] : undefined;
    if (dedupedLabelIds && dedupedLabelIds.length > 0) {
      const existingLabels = await storage.getLabelsByIds(dedupedLabelIds);
      if (existingLabels.length !== dedupedLabelIds.length) {
        throw new BadRequestError("request.invalid", {
          message: "One or more label_ids do not exist",
        });
      }
    }

    let effectiveSlaDueAt = slaInput;
    if (data.priority !== undefined && slaInput === undefined) {
      effectiveSlaDueAt = target.waiting_since
        ? computeDefaultSlaDueAt(data.priority, target.waiting_since)
        : null;
    }

    const patch: UpdateTicketTriagePatch = {
      ...(data.priority !== undefined && { priority: data.priority }),
      ...(snoozedInput !== undefined && { snoozed_until: snoozedInput }),
      ...(effectiveSlaDueAt !== undefined && { sla_due_at: effectiveSlaDueAt }),
      ...(dedupedLabelIds !== undefined && { label_ids: dedupedLabelIds }),
    };

    const updated = await storage.updateTicketTriage(ticketId, patch);
    return c.json(updated);
  });

  // ── Bulk Ticket Triage ─────────────────────────────────────────────────
  app.post(`${S}/tickets/bulk`, bodySize, async (c) => {
    allow(c);
    const data = await body(c, BulkTicketsBody);
    const ticketIds = [...new Set(data.ticket_ids)];
    await staff(c, "support.ticket.bulk_update", undefined, {
      ticket_count: ticketIds.length,
      ...(data.priority !== undefined && { priority: data.priority }),
      ...(data.category !== undefined && { category: data.category }),
      ...(data.add_label_id !== undefined && { add_label_id: data.add_label_id }),
      ...(data.snoozed_until !== undefined && { snoozed_until: data.snoozed_until }),
    });

    if (
      data.priority === undefined &&
      data.category === undefined &&
      data.add_label_id === undefined &&
      data.snoozed_until === undefined
    ) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    if (data.add_label_id !== undefined) {
      const found = await storage.getLabelsByIds([data.add_label_id]);
      if (found.length === 0) {
        throw new BadRequestError("request.invalid", {
          message: "Specified add_label_id does not exist",
        });
      }
    }

    const result = await storage.bulkUpdateTickets({
      ticket_ids: ticketIds,
      ...(data.priority !== undefined && { priority: data.priority }),
      ...(data.category !== undefined && { category: data.category }),
      ...(data.add_label_id !== undefined && { add_label_id: data.add_label_id }),
      ...(data.snoozed_until !== undefined && { snoozed_until: data.snoozed_until }),
      nowIso: clock().toISOString(),
    });
    return c.json(result);
  });

  // ── Macros (Canned Responses) ──────────────────────────────────────────
  app.get(`${S}/macros`, async (c) => {
    await staff(c, "support.macros.list");
    const macros: SupportMacroRecord[] = await storage.listMacrosWithAutoSeed(
      clock().toISOString(),
    );
    return c.json({ macros });
  });

  app.post(`${S}/macros`, bodySize, async (c) => {
    allow(c);
    const data = await body(c, CreateMacroBody);
    const shortcut = normalizeMacroShortcut(data.shortcut);
    if (!MACRO_SHORTCUT_RE.test(shortcut)) {
      throw new BadRequestError("request.invalid", {
        message:
          "Macro shortcut must start with '/' followed by lowercase letters, digits, '-' or '_'",
      });
    }
    const id = newId();
    const who = await staff(c, "support.macros.create", ["support_macro", id], { shortcut });
    const created = await storage.createMacro({
      id,
      shortcut,
      title: data.title,
      body: data.body,
      visibility: data.visibility,
      set_category: data.set_category ?? null,
      set_priority: data.set_priority ?? null,
      set_status: data.set_status ?? null,
      created_by: who.directusUserId,
      nowIso: clock().toISOString(),
    });
    return c.json(created, 201);
  });

  app.patch(`${S}/macros/:macro_id`, bodySize, async (c) => {
    const macroId = c.req.param("macro_id");
    allow(c);
    const data = await body(c, PatchMacroBody);
    await staff(c, "support.macros.update", ["support_macro", macroId]);
    if (!isUuid(macroId)) {
      throw new NotFoundError("request.route_not_found", { message: "Macro not found" });
    }

    let normalizedShortcut: string | undefined;
    if (data.shortcut !== undefined) {
      normalizedShortcut = normalizeMacroShortcut(data.shortcut);
      if (!MACRO_SHORTCUT_RE.test(normalizedShortcut)) {
        throw new BadRequestError("request.invalid", {
          message:
            "Macro shortcut must start with '/' followed by lowercase letters, digits, '-' or '_'",
        });
      }
    }

    const patch: UpdateSupportMacroPatch = {
      ...(normalizedShortcut !== undefined && { shortcut: normalizedShortcut }),
      ...(data.title !== undefined && { title: data.title }),
      ...(data.body !== undefined && { body: data.body }),
      ...(data.visibility !== undefined && { visibility: data.visibility }),
      ...(data.set_category !== undefined && { set_category: data.set_category }),
      ...(data.set_priority !== undefined && { set_priority: data.set_priority }),
      ...(data.set_status !== undefined && { set_status: data.set_status }),
    };
    if (!Object.keys(patch).length) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    const updated = await storage.updateMacro(macroId, patch, clock().toISOString());
    if (!updated) {
      throw new NotFoundError("request.route_not_found", { message: "Macro not found" });
    }
    return c.json(updated);
  });

  app.delete(`${S}/macros/:macro_id`, async (c) => {
    const macroId = c.req.param("macro_id");
    await staff(c, "support.macros.delete", ["support_macro", macroId]);
    if (!isUuid(macroId)) {
      throw new NotFoundError("request.route_not_found", { message: "Macro not found" });
    }
    const deleted = await storage.deleteMacro(macroId);
    if (!deleted) {
      throw new NotFoundError("request.route_not_found", { message: "Macro not found" });
    }
    return c.json({ status: "ok", id: macroId });
  });

  // ── Customer & Org 360° Sidebar Card ───────────────────────────────────
  app.get(`${S}/tickets/:ticket_id/customer-card`, async (c) => {
    const ticketId = c.req.param("ticket_id");
    await staff(c, "support.ticket.customer_card", ["ticket", ticketId]);
    if (!isUuid(ticketId)) {
      throw new NotFoundError("support.ticket_not_found");
    }
    const card: SupportCustomerCard | null = await storage.getCustomerCard(ticketId, clock());
    if (!card) {
      throw new NotFoundError("support.ticket_not_found");
    }
    return c.json(card);
  });

  // ── Bidirectional Ticket & Reply Translation ───────────────────────────
  const requireTranslationStorage = (): SupportTranslationStorage => {
    if (!translationStorage) {
      throw new UnavailableError("internal.unavailable", {
        message: "Ticket translation storage is unavailable.",
      });
    }
    return translationStorage;
  };

  const requireCompleter = (): Completer => {
    if (!deps.completer) {
      throw new UnavailableError("internal.unavailable", {
        message: "Translation is unavailable because no language model is configured.",
      });
    }
    return deps.completer;
  };

  app.get(`${S}/tickets/:ticket_id/translation`, async (c) => {
    const ticketId = c.req.param("ticket_id");
    await staff(c, "support.ticket.translation.read", ["ticket", ticketId]);
    if (!isUuid(ticketId)) {
      throw new NotFoundError("support.ticket_not_found");
    }
    const store = requireTranslationStorage();
    const ticket = await store.getTicketForTranslation(ticketId);
    if (!ticket) {
      throw new NotFoundError("support.ticket_not_found");
    }
    return c.json(readTicketTranslationStatus(ticket));
  });

  app.post(`${S}/tickets/:ticket_id/translate-thread`, bodySize, async (c) => {
    const ticketId = c.req.param("ticket_id");
    const caller = allow(c);
    const data = await body(c, TranslateThreadBody);
    // Without force a thread is translated once and read from its cache after that; with
    // it every call is a call to the model.
    if (data.force) await deps.limiter.checkUser(TRANSLATE_LIMIT, caller.directusUserId);
    await staff(c, "support.ticket.translate_thread", ["ticket", ticketId], {
      force: Boolean(data.force),
    });
    if (!isUuid(ticketId)) {
      throw new NotFoundError("support.ticket_not_found");
    }
    const completer = requireCompleter();
    const store = requireTranslationStorage();
    const ticket = await store.getTicketForTranslation(ticketId);
    if (!ticket) {
      throw new NotFoundError("support.ticket_not_found");
    }
    const result = await translateSupportThread({
      completer,
      storage: store,
      ticket,
      force: Boolean(data.force),
      now: clock,
    });
    return c.json(result);
  });

  app.post(`${S}/tickets/:ticket_id/translate-reply`, bodySize, async (c) => {
    const ticketId = c.req.param("ticket_id");
    await deps.limiter.checkUser(TRANSLATE_LIMIT, allow(c).directusUserId);
    const data = await body(c, TranslateReplyBody);
    await staff(c, "support.ticket.translate_reply", ["ticket", ticketId], {
      ...(data.target_language && { target_language: data.target_language }),
    });
    if (!isUuid(ticketId)) {
      throw new NotFoundError("support.ticket_not_found");
    }
    const completer = requireCompleter();
    const store = requireTranslationStorage();
    const ticket = await store.getTicketForTranslation(ticketId);
    if (!ticket) {
      throw new NotFoundError("support.ticket_not_found");
    }
    const status = readTicketTranslationStatus(ticket);
    const target = resolveReplyTargetLanguage({
      requestedTarget: data.target_language,
      cached: status.cached,
      clientLocale: status.client_locale,
    });
    const result = await translateSupportReply({
      completer,
      body: data.body,
      target,
    });
    return c.json(result);
  });

  return app;
}
