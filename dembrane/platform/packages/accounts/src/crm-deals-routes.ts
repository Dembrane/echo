import { requireStaff, type StaffAudit } from "@dembrane/access";
import {
  BadRequestError,
  ConflictError,
  isUuid,
  NotFoundError,
  newId,
  ValidationError,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import {
  CRM_DEAL_KINDS,
  CRM_DEAL_MOTIONS,
  CRM_DEAL_STAGES,
  type CrmDealsStorage,
  crmDealsStorage,
  type UpdateCrmDealPatch,
} from "./crm-deals-storage";

export type CrmDealsRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly now?: () => Date;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: CrmDealsStorage }
  | { readonly db?: Db; readonly storage: CrmDealsStorage }
);

const optParam = (v: string | undefined): string | undefined => {
  if (v === undefined) return undefined;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const NullableTrimmedText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === null || v.length === 0 ? null : v));

const ISO_DATE_OR_DATETIME_RE =
  /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

function parseValidIsoDate(raw: string): string | null {
  const match = ISO_DATE_OR_DATETIME_RE.exec(raw);
  const ymd = match?.[1];
  if (!ymd) return null;
  const [yearStr, monthStr, dayStr] = ymd.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return ymd;
}

const NullableExpectedCloseDate = z
  .string()
  .trim()
  .max(64)
  .nullable()
  .transform((v, ctx) => {
    if (v === null || v.length === 0) return null;
    const normalized = parseValidIsoDate(v);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "expected_close_date must match YYYY-MM-DD",
      });
      return z.NEVER;
    }
    return normalized;
  });

const OrganisationsQuerySchema = z.object({
  q: z.string().max(200).optional(),
  stage: z.string().max(64).optional(),
  is_partner: z.enum(["true", "false"]).optional(),
});

const DealsQuerySchema = z.object({
  org_id: z.string().uuid().optional(),
  stage: z.enum(CRM_DEAL_STAGES).optional(),
  kind: z.enum(CRM_DEAL_KINDS).optional(),
  partner_org_id: z.string().uuid().optional(),
  q: z.string().max(200).optional(),
});

const QuotesQuerySchema = z.object({
  org_id: z.string().uuid().optional(),
  deal_id: z.string().uuid().optional(),
  status: z.enum(["draft", "sent", "viewed", "signed", "declined", "void"]).optional(),
  q: z.string().max(200).optional(),
});

const CreateDealBodySchema = z.object({
  org_id: z.string().uuid(),
  name: z.string().trim().min(1).max(255),
  kind: z.enum(CRM_DEAL_KINDS).default("plan"),
  stage: z.enum(CRM_DEAL_STAGES).default("prospect"),
  owner_user_id: z.string().uuid().nullable().optional(),
  motion: z.enum(CRM_DEAL_MOTIONS).optional(),
  new_arr_eur_cents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  expected_value_cents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  expected_close_date: NullableExpectedCloseDate.optional(),
  partner_org_id: z.string().uuid().nullable().optional(),
  lost_reason: NullableTrimmedText(2000).optional(),
  notes: NullableTrimmedText(10000).optional(),
});

const UpdateDealBodySchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  kind: z.enum(CRM_DEAL_KINDS).optional(),
  stage: z.enum(CRM_DEAL_STAGES).optional(),
  owner_user_id: z.string().uuid().nullable().optional(),
  motion: z.enum(CRM_DEAL_MOTIONS).optional(),
  new_arr_eur_cents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  expected_value_cents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  expected_close_date: NullableExpectedCloseDate.optional(),
  partner_org_id: z.string().uuid().nullable().optional(),
  lost_reason: NullableTrimmedText(2000).optional(),
  notes: NullableTrimmedText(10000).optional(),
});

const AttachDealBodySchema = z.object({
  deal_id: z.string().uuid().nullable(),
  expected_deal_id: z.string().uuid().nullable().optional(),
});

const OrgNotesQuerySchema = z.object({
  deal_id: z.string().uuid().optional(),
});

const CreateOrgNoteBodySchema = z.object({
  body: z.string().trim().min(1).max(10000),
  deal_id: z.string().uuid().nullable().optional(),
  pinned: z.boolean().optional(),
});

/**
 * Staff Sales CRM, Deals & Quotes backend routes under `/api/v2/admin/crm`,
 * gated by `requireStaff` (`staff:accounts`).
 */
export function createCrmDealsRoutes(deps: CrmDealsRouteDeps) {
  const storage = deps.storage ?? (deps.db ? crmDealsStorage(deps.db) : null);
  if (!storage) {
    throw new Error("createCrmDealsRoutes requires db or storage");
  }
  const activeStorage = storage;
  const clock = deps.now ?? deps.clock ?? (() => new Date());

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:accounts",
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  async function validatePartnerOrg(orgId: string, partnerOrgId: string | null | undefined) {
    if (!partnerOrgId) return;
    if (partnerOrgId === orgId) {
      throw new ValidationError("request.invalid", {
        message: "An organisation cannot be its own partner",
      });
    }
    const partnerExists = await activeStorage.orgExists(partnerOrgId);
    if (!partnerExists) {
      throw new ValidationError("request.invalid", {
        message: "Partner organisation not found",
      });
    }
  }

  async function validateOwnerUser(ownerUserId: string | null | undefined) {
    if (!ownerUserId) return;
    const ownerExists = await activeStorage.userExists(ownerUserId);
    if (!ownerExists) {
      throw new BadRequestError("request.invalid", {
        message: "Owner user not found",
      });
    }
  }

  const app = new Hono<Env>();
  const BASE = "/api/v2/admin/crm";

  // ── 1. GET /api/v2/admin/crm/organisations ───────────────────────────
  app.get(`${BASE}/organisations`, async (c) => {
    await staff(c, "crm.organisations.list");
    const query = parse(
      OrganisationsQuerySchema,
      {
        q: optParam(c.req.query("q")),
        stage: optParam(c.req.query("stage")),
        is_partner: optParam(c.req.query("is_partner")),
      },
      "query",
    );
    const organisations = await activeStorage.listOrganisations({
      ...(query.q !== undefined && { q: query.q }),
      ...(query.stage !== undefined && { stage: query.stage }),
      ...(query.is_partner !== undefined && { is_partner: query.is_partner === "true" }),
    });
    return c.json({ organisations });
  });

  // ── 2. GET /api/v2/admin/crm/deals ───────────────────────────────────
  app.get(`${BASE}/deals`, async (c) => {
    await staff(c, "crm.deals.list");
    const query = parse(
      DealsQuerySchema,
      {
        org_id: optParam(c.req.query("org_id")),
        stage: optParam(c.req.query("stage")),
        kind: optParam(c.req.query("kind")),
        partner_org_id: optParam(c.req.query("partner_org_id")),
        q: optParam(c.req.query("q")),
      },
      "query",
    );
    const deals = await activeStorage.listDeals({
      ...(query.org_id !== undefined && { org_id: query.org_id }),
      ...(query.stage !== undefined && { stage: query.stage }),
      ...(query.kind !== undefined && { kind: query.kind }),
      ...(query.partner_org_id !== undefined && { partner_org_id: query.partner_org_id }),
      ...(query.q !== undefined && { q: query.q }),
    });
    return c.json({ deals });
  });

  // ── 3. POST /api/v2/admin/crm/deals ──────────────────────────────────
  app.post(`${BASE}/deals`, async (c) => {
    const id = newId();
    const who = await staff(c, "crm.deals.create", ["account_deal", id]);
    const data = await body(c, CreateDealBodySchema);

    const orgExists = await activeStorage.orgExists(data.org_id);
    if (!orgExists) {
      throw new NotFoundError("organisation.not_found");
    }
    await validatePartnerOrg(data.org_id, data.partner_org_id);
    await validateOwnerUser(data.owner_user_id);

    const deal = await activeStorage.createDeal({
      id,
      org_id: data.org_id,
      name: data.name,
      kind: data.kind,
      stage: data.stage,
      owner_user_id: data.owner_user_id ?? null,
      motion: data.motion ?? "new_logo",
      new_arr_eur_cents: data.new_arr_eur_cents ?? null,
      expected_value_cents: data.expected_value_cents ?? null,
      expected_close_date: data.expected_close_date ?? null,
      partner_org_id: data.partner_org_id ?? null,
      lost_reason: data.lost_reason ?? null,
      notes: data.notes ?? null,
      nowIso: clock().toISOString(),
      actor_user_id: who.directusUserId ?? who.appUserId ?? null,
    });
    return c.json({ deal }, 201);
  });

  // ── 4. GET /api/v2/admin/crm/deals/:deal_id ──────────────────────────
  app.get(`${BASE}/deals/:deal_id`, async (c) => {
    const dealId = c.req.param("deal_id");
    await staff(c, "crm.deals.read", ["account_deal", dealId]);
    if (!isUuid(dealId)) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }
    const detail = await activeStorage.getDeal360(dealId);
    if (!detail) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }
    return c.json(detail);
  });

  // ── 5a. PATCH /api/v2/admin/crm/deals/:deal_id ───────────────────────
  app.patch(`${BASE}/deals/:deal_id`, async (c) => {
    const dealId = c.req.param("deal_id");
    const who = await staff(c, "crm.deals.update", ["account_deal", dealId]);
    if (!isUuid(dealId)) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }
    const data = await body(c, UpdateDealBodySchema);

    const patch: UpdateCrmDealPatch = {
      ...(data.name !== undefined && { name: data.name }),
      ...(data.kind !== undefined && { kind: data.kind }),
      ...(data.stage !== undefined && { stage: data.stage }),
      ...(data.owner_user_id !== undefined && { owner_user_id: data.owner_user_id }),
      ...(data.motion !== undefined && { motion: data.motion }),
      ...(data.new_arr_eur_cents !== undefined && { new_arr_eur_cents: data.new_arr_eur_cents }),
      ...(data.expected_value_cents !== undefined && {
        expected_value_cents: data.expected_value_cents,
      }),
      ...(data.expected_close_date !== undefined && {
        expected_close_date: data.expected_close_date,
      }),
      ...(data.partner_org_id !== undefined && { partner_org_id: data.partner_org_id }),
      ...(data.lost_reason !== undefined && { lost_reason: data.lost_reason }),
      ...(data.notes !== undefined && { notes: data.notes }),
    };

    if (!Object.keys(patch).length) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    const existing = await activeStorage.getDeal(dealId);
    if (!existing) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }

    if (patch.partner_org_id !== undefined) {
      await validatePartnerOrg(existing.org_id, patch.partner_org_id);
    }
    if (patch.owner_user_id !== undefined) {
      await validateOwnerUser(patch.owner_user_id);
    }

    const updated = await activeStorage.updateDeal(
      dealId,
      patch,
      clock().toISOString(),
      who.directusUserId ?? who.appUserId ?? null,
    );
    if (!updated) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }
    return c.json({ deal: updated });
  });

  // ── 5b. DELETE /api/v2/admin/crm/deals/:deal_id ──────────────────────
  app.delete(`${BASE}/deals/:deal_id`, async (c) => {
    const dealId = c.req.param("deal_id");
    await staff(c, "crm.deals.delete", ["account_deal", dealId]);
    if (!isUuid(dealId)) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }
    const deleted = await activeStorage.deleteDeal(dealId);
    if (!deleted) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }
    return c.json({ deleted: true, id: dealId });
  });

  // ── 6. POST /api/v2/admin/crm/documents/:doc_id/attach-deal ──────────
  app.post(`${BASE}/documents/:doc_id/attach-deal`, async (c) => {
    const docId = c.req.param("doc_id");
    await staff(c, "crm.documents.attach_deal", ["account_document", docId]);
    if (!isUuid(docId)) {
      throw new NotFoundError("document.not_found");
    }
    const data = await body(c, AttachDealBodySchema);

    const docLookup = await activeStorage.getDocumentLookup(docId);
    if (!docLookup) {
      throw new NotFoundError("document.not_found");
    }

    if (data.deal_id !== null) {
      const deal = await activeStorage.getDeal(data.deal_id);
      if (!deal) {
        throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
      }
      if (deal.org_id !== docLookup.org_id) {
        throw new ValidationError("request.invalid", {
          message: "Document and deal belong to different organisations",
        });
      }
    }

    // A reviewer may have opened an older list or another staff member may have
    // linked the document while this request was running. Check both at the write.
    const expected =
      data.expected_deal_id === undefined ? docLookup.deal_id : data.expected_deal_id;
    if (
      expected !== docLookup.deal_id ||
      (data.deal_id !== null && docLookup.deal_id !== null && docLookup.deal_id !== data.deal_id)
    ) {
      throw new ConflictError("document.changed");
    }
    const document = await activeStorage.attachDocumentToDeal(
      docId,
      data.deal_id,
      clock().toISOString(),
      { orgId: docLookup.org_id, dealId: expected },
    );
    if (!document) throw new ConflictError("document.changed");
    return c.json({ document });
  });

  // ── 7. GET /api/v2/admin/crm/quotes ──────────────────────────────────
  app.get(`${BASE}/quotes`, async (c) => {
    await staff(c, "crm.quotes.list");
    const query = parse(
      QuotesQuerySchema,
      {
        org_id: optParam(c.req.query("org_id")),
        deal_id: optParam(c.req.query("deal_id")),
        status: optParam(c.req.query("status")),
        q: optParam(c.req.query("q")),
      },
      "query",
    );
    const quotes = await activeStorage.listQuotes({
      ...(query.org_id !== undefined && { org_id: query.org_id }),
      ...(query.deal_id !== undefined && { deal_id: query.deal_id }),
      ...(query.status !== undefined && { status: query.status }),
      ...(query.q !== undefined && { q: query.q }),
    });
    return c.json({ quotes });
  });

  // ── 8. GET /api/v2/admin/crm/orgs/:org_id/notes ───────────────────────
  app.get(`${BASE}/orgs/:org_id/notes`, async (c) => {
    const orgId = c.req.param("org_id");
    await staff(c, "crm.notes.list", ["org", orgId]);
    if (!isUuid(orgId) || !(await activeStorage.orgExists(orgId))) {
      throw new NotFoundError("organisation.not_found");
    }

    const query = parse(
      OrgNotesQuerySchema,
      {
        deal_id: optParam(c.req.query("deal_id")),
      },
      "query",
    );

    const notes = await activeStorage.listOrgNotes(orgId, {
      ...(query.deal_id !== undefined && { deal_id: query.deal_id }),
    });
    return c.json({ notes });
  });

  // ── 9. POST /api/v2/admin/crm/orgs/:org_id/notes ──────────────────────
  app.post(`${BASE}/orgs/:org_id/notes`, async (c) => {
    const orgId = c.req.param("org_id");
    const who = await staff(c, "crm.notes.create", ["org", orgId]);
    if (!isUuid(orgId) || !(await activeStorage.orgExists(orgId))) {
      throw new NotFoundError("organisation.not_found");
    }

    const data = await body(c, CreateOrgNoteBodySchema);
    const dealId = data.deal_id ?? null;

    if (dealId !== null) {
      const deal = await activeStorage.getDeal(dealId);
      if (!deal) {
        throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
      }
      if (deal.org_id !== orgId) {
        throw new ValidationError("request.invalid", {
          message: "Deal belongs to a different organisation",
        });
      }
    }

    const note = await activeStorage.createOrgNote({
      id: newId(),
      org_id: orgId,
      actor_user_id: who.directusUserId ?? who.appUserId ?? null,
      body: data.body,
      deal_id: dealId,
      pinned: data.pinned ?? false,
      nowIso: clock().toISOString(),
    });

    return c.json({ note }, 201);
  });

  return app;
}
