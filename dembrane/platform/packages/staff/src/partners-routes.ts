import { requireStaff, type StaffAudit } from "@dembrane/access";
import { BadRequestError, ConflictError, isUuid, NotFoundError, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import {
  COMMISSION_STATUSES,
  computeCommissionCents,
  HANDOFF_ACTIONS,
  MANAGED_WORKSPACE_STATES,
  PARTNER_STATUSES,
  PARTNER_TIERS,
  type PartnerCommissionRow,
  REFERRAL_KINDS,
  REFERRAL_STATUSES,
  type StaffPartnersStorage,
  staffPartnersStorage,
  type UpdateCommissionPatch,
  type UpdateReferralPatch,
} from "./partners-storage";

export type StaffPartnersRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: StaffPartnersStorage }
  | { readonly db?: Db; readonly storage: StaffPartnersStorage }
);

const MAX_BULK_PAYOUT_IDS = 500;

/** Accepts either an ISO 8601 datetime with offset/Z or a YYYY-MM-DD date string, normalised to ISO UTC. */
const IsoTimestampInput = z
  .union([z.iso.datetime({ offset: true }), z.iso.date()])
  .transform((val) =>
    /^\d{4}-\d{2}-\d{2}$/.test(val) ? `${val}T00:00:00.000Z` : new Date(val).toISOString(),
  );

const DirectoryQuerySchema = z.object({
  tier: z.enum(PARTNER_TIERS).optional(),
  status: z.enum(PARTNER_STATUSES).optional(),
  q: z.string().trim().max(160).optional(),
});

const PutPartnerProfileBody = z.object({
  tier: z.enum(PARTNER_TIERS).optional(),
  status: z.enum(PARTNER_STATUSES).optional(),
  agreement_signed_at: IsoTimestampInput.nullable().optional(),
  default_commission_bps: z.number().int().min(0).max(10_000).optional(),
  referral_code: z.string().trim().max(120).nullable().optional(),
  partner_manager_user_id: z.uuid().nullable().optional(),
  notes: z.string().max(10_000).nullable().optional(),
  is_partner: z.boolean().optional(),
});

const ManagedWorkspacesQuerySchema = z.object({
  partner_org_id: z.uuid().optional(),
  handoff_state: z.enum(MANAGED_WORKSPACE_STATES).optional(),
});

const WorkspaceHandoffBody = z.object({
  action: z.enum(HANDOFF_ACTIONS),
  target_client_org_id: z.uuid().nullable().optional(),
  data_owner_email: z.email().max(255).nullable().optional(),
  data_owner_org_name: z.string().trim().max(255).nullable().optional(),
  notes: z.string().trim().max(10_000).nullable().optional(),
});

const ReferralsQuerySchema = z.object({
  partner_org_id: z.uuid().optional(),
  client_org_id: z.uuid().optional(),
  status: z.enum(REFERRAL_STATUSES).optional(),
  kind: z.enum(REFERRAL_KINDS).optional(),
});

const CreateReferralBody = z.object({
  partner_org_id: z.uuid(),
  client_org_id: z.uuid().nullable().optional(),
  client_org_name: z.string().trim().min(1).max(255).nullable().optional(),
  deal_id: z.uuid().nullable().optional(),
  kind: z.enum(REFERRAL_KINDS).default("referral"),
  status: z.enum(REFERRAL_STATUSES).default("submitted"),
  notes: z.string().max(10_000).nullable().optional(),
});

const PatchReferralBody = z.object({
  client_org_id: z.uuid().nullable().optional(),
  client_org_name: z.string().trim().min(1).max(255).nullable().optional(),
  deal_id: z.uuid().nullable().optional(),
  kind: z.enum(REFERRAL_KINDS).optional(),
  status: z.enum(REFERRAL_STATUSES).optional(),
  notes: z.string().max(10_000).nullable().optional(),
});

const CommissionsQuerySchema = z.object({
  partner_org_id: z.uuid().optional(),
  client_org_id: z.uuid().optional(),
  deal_id: z.uuid().optional(),
  status: z.enum(COMMISSION_STATUSES).optional(),
});

const CreateCommissionBody = z.object({
  partner_org_id: z.uuid(),
  client_org_id: z.uuid().nullable().optional(),
  deal_id: z.uuid().nullable().optional(),
  document_id: z.uuid().nullable().optional(),
  description: z.string().trim().min(1).max(1000),
  gross_cents: z.number().int().min(0).default(0),
  rate_bps: z.number().int().min(0).max(10_000).optional(),
  commission_cents: z.number().int().min(0).optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .default("EUR"),
  status: z.enum(COMMISSION_STATUSES).default("accrued"),
  payout_reference: z.string().trim().min(1).max(255).nullable().optional(),
  paid_at: IsoTimestampInput.nullable().optional(),
});

const PatchCommissionBody = z.object({
  client_org_id: z.uuid().nullable().optional(),
  deal_id: z.uuid().nullable().optional(),
  document_id: z.uuid().nullable().optional(),
  description: z.string().trim().min(1).max(1000).optional(),
  gross_cents: z.number().int().min(0).optional(),
  rate_bps: z.number().int().min(0).max(10_000).optional(),
  commission_cents: z.number().int().min(0).optional(),
  status: z.enum(COMMISSION_STATUSES).optional(),
  payout_reference: z.string().trim().min(1).max(255).nullable().optional(),
  paid_at: IsoTimestampInput.nullable().optional(),
});

const BulkPayoutBody = z.object({
  entry_ids: z.array(z.uuid()).min(1).max(MAX_BULK_PAYOUT_IDS).optional(),
  partner_org_id: z.uuid().optional(),
  payout_reference: z.string().trim().min(1).max(255),
  paid_at: IsoTimestampInput.optional(),
});

function summarizeCommissions(rows: readonly PartnerCommissionRow[]) {
  let accrued_cents = 0;
  let approved_cents = 0;
  let paid_cents = 0;
  let void_cents = 0;
  for (const r of rows) {
    if (r.status === "accrued") accrued_cents += r.commission_cents;
    else if (r.status === "approved") approved_cents += r.commission_cents;
    else if (r.status === "paid") paid_cents += r.commission_cents;
    else if (r.status === "void") void_cents += r.commission_cents;
  }
  return {
    accrued_cents,
    approved_cents,
    paid_cents,
    void_cents,
    unpaid_cents: accrued_cents + approved_cents,
  };
}

/**
 * Partnerships, Managed Client Workspace Handoffs, Deal Referrals & Commission Ledger
 * under `/api/v2/admin/partners-prm`, gated by `staff:partners`.
 */
export function createStaffPartnersRoutes(deps: StaffPartnersRouteDeps) {
  const maybeStorage = deps.storage ?? (deps.db ? staffPartnersStorage(deps.db) : null);
  if (!maybeStorage) throw new Error("createStaffPartnersRoutes requires db or storage");
  const storage: StaffPartnersStorage = maybeStorage;
  const clock = deps.clock ?? (() => new Date());

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:partners",
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  async function ensureOrg(orgId: string) {
    const found = await storage.orgExists(orgId);
    if (!found) throw new NotFoundError("organisation.not_found");
    return found;
  }

  async function ensureDeal(dealId: string) {
    const found = await storage.dealExists(dealId);
    if (!found) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }
    return found;
  }

  const app = new Hono<Env>();
  const P = "/api/v2/admin/partners-prm";

  // ── 1. GET /partners-prm/directory ───────────────────────────────────
  app.get(`${P}/directory`, async (c) => {
    const query = parse(
      DirectoryQuerySchema,
      {
        tier: c.req.query("tier") || undefined,
        status: c.req.query("status") || undefined,
        q: c.req.query("q") || undefined,
      },
      "query",
    );
    await staff(c, "staff.partners.directory", undefined, {
      tier: query.tier ?? null,
      status: query.status ?? null,
      q: query.q ?? null,
    });
    const partners = await storage.listPartnerDirectory(query, clock().toISOString());
    return c.json({ partners });
  });

  // ── 4. GET /partners-prm/managed-workspaces ──────────────────────────
  app.get(`${P}/managed-workspaces`, async (c) => {
    const query = parse(
      ManagedWorkspacesQuerySchema,
      {
        partner_org_id: c.req.query("partner_org_id") || undefined,
        handoff_state: c.req.query("handoff_state") || undefined,
      },
      "query",
    );
    await staff(c, "staff.partners.managed_workspaces.list", undefined, {
      partner_org_id: query.partner_org_id ?? null,
      handoff_state: query.handoff_state ?? null,
    });
    const workspaces = await storage.listManagedWorkspaces(query);
    let active_managed = 0;
    let handoff_pending = 0;
    let handed_off = 0;
    for (const ws of workspaces) {
      if (ws.handoff_state === "handoff_pending") handoff_pending++;
      else if (ws.handoff_state === "handed_off") handed_off++;
      else active_managed++;
    }
    return c.json({
      workspaces,
      counts: {
        active_managed,
        handoff_pending,
        handed_off,
        total: workspaces.length,
      },
    });
  });

  // ── 5. POST /partners-prm/workspaces/:workspace_id/handoff ───────────
  app.post(`${P}/workspaces/:workspace_id/handoff`, async (c) => {
    const workspaceId = c.req.param("workspace_id");
    if (!isUuid(workspaceId)) throw new NotFoundError("workspace.not_found");

    const data = await body(c, WorkspaceHandoffBody);
    await staff(c, `staff.partners.workspace_handoff.${data.action}`, ["workspace", workspaceId], {
      action: data.action,
      target_client_org_id: data.target_client_org_id ?? null,
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
    });

    const existing = await storage.getWorkspaceForHandoff(workspaceId);
    if (!existing) throw new NotFoundError("workspace.not_found");

    if (data.target_client_org_id) {
      await ensureOrg(data.target_client_org_id);
    }

    const nowIso = clock().toISOString();

    if (data.action === "initiate") {
      if (existing.handoff_status === "completed") {
        throw new ConflictError("workspace.handoff_inconsistent", {
          message: "Workspace handoff has already been completed",
        });
      }
      if (existing.handoff_status === "pending") {
        throw new ConflictError("workspace.handoff_pending", {
          message: "Workspace already has a pending handoff",
        });
      }
      const nextTarget =
        data.target_client_org_id !== undefined
          ? data.target_client_org_id
          : existing.handoff_target_team_id;
      const nextEmail =
        data.data_owner_email !== undefined ? data.data_owner_email : existing.data_owner_email;
      const nextOrgName =
        data.data_owner_org_name !== undefined
          ? data.data_owner_org_name
          : existing.data_owner_org_name;

      if (!nextTarget && !nextEmail && !nextOrgName) {
        throw new BadRequestError("request.invalid", {
          message:
            "Provide target_client_org_id, data_owner_email, or data_owner_org_name to initiate handoff",
        });
      }

      if (nextTarget && nextTarget === existing.partner_org_id) {
        throw new BadRequestError("workspace.handoff_same_org", {
          message: "Cannot hand off workspace to the same partner organisation",
        });
      }

      const updated = await storage.updateWorkspaceHandoff(workspaceId, {
        handoff_status: "pending",
        handoff_target_team_id: nextTarget ?? null,
        ...(data.data_owner_email !== undefined && { data_owner_email: data.data_owner_email }),
        ...(data.data_owner_org_name !== undefined && {
          data_owner_org_name: data.data_owner_org_name,
        }),
        ...(data.notes !== undefined && { notes: data.notes }),
        nowIso,
      });
      if (!updated) throw new NotFoundError("workspace.not_found");
      return c.json(updated);
    }

    if (data.action === "complete") {
      if (existing.handoff_status !== "pending") {
        throw new ConflictError("workspace.handoff_none_pending", {
          message: "No pending handoff to complete",
        });
      }
      const resolvedTargetOrgId =
        data.target_client_org_id ??
        existing.handoff_target_team_id ??
        existing.effective_client_team_id;
      if (!resolvedTargetOrgId) {
        throw new BadRequestError("request.invalid", {
          message: "target_client_org_id is required to complete handoff",
        });
      }
      if (resolvedTargetOrgId === existing.partner_org_id) {
        throw new BadRequestError("workspace.handoff_same_org", {
          message: "Cannot hand off workspace to the same partner organisation",
        });
      }
      await ensureOrg(resolvedTargetOrgId);

      const targetBillingAccountId = storage.ensureOrgBillingAccount
        ? await storage.ensureOrgBillingAccount(resolvedTargetOrgId, nowIso)
        : undefined;

      const updated = await storage.updateWorkspaceHandoff(workspaceId, {
        handoff_status: "completed",
        handoff_target_team_id: null,
        effective_client_team_id: resolvedTargetOrgId,
        ...(targetBillingAccountId !== undefined && {
          billing_account_id: targetBillingAccountId,
        }),
        billed_to_team_id: null,
        ...(data.data_owner_email !== undefined && { data_owner_email: data.data_owner_email }),
        ...(data.data_owner_org_name !== undefined && {
          data_owner_org_name: data.data_owner_org_name,
        }),
        ...(data.notes !== undefined && { notes: data.notes }),
        nowIso,
      });
      if (!updated) throw new NotFoundError("workspace.not_found");
      return c.json(updated);
    }

    // action === "cancel"
    if (existing.handoff_status !== "pending") {
      throw new ConflictError("workspace.handoff_none_pending", {
        message: "No pending handoff to cancel",
      });
    }

    const updated = await storage.updateWorkspaceHandoff(workspaceId, {
      handoff_status: null,
      handoff_target_team_id: null,
      ...(data.data_owner_email !== undefined && { data_owner_email: data.data_owner_email }),
      ...(data.data_owner_org_name !== undefined && {
        data_owner_org_name: data.data_owner_org_name,
      }),
      ...(data.notes !== undefined && { notes: data.notes }),
      nowIso,
    });
    if (!updated) throw new NotFoundError("workspace.not_found");
    return c.json(updated);
  });

  // ── 6a. GET /partners-prm/referrals ──────────────────────────────────
  app.get(`${P}/referrals`, async (c) => {
    const query = parse(
      ReferralsQuerySchema,
      {
        partner_org_id: c.req.query("partner_org_id") || undefined,
        client_org_id: c.req.query("client_org_id") || undefined,
        status: c.req.query("status") || undefined,
        kind: c.req.query("kind") || undefined,
      },
      "query",
    );
    await staff(c, "staff.partners.referrals.list", undefined, {
      partner_org_id: query.partner_org_id ?? null,
      status: query.status ?? null,
      kind: query.kind ?? null,
    });
    const referrals = await storage.listReferrals(query);
    return c.json({ referrals });
  });

  // ── 6b. POST /partners-prm/referrals ─────────────────────────────────
  app.post(`${P}/referrals`, async (c) => {
    const data = await body(c, CreateReferralBody);
    const id = newId();
    await staff(c, "staff.partners.referrals.create", ["partner_referral", id], {
      partner_org_id: data.partner_org_id,
      kind: data.kind,
      status: data.status,
    });

    await ensureOrg(data.partner_org_id);
    const clientOrg = data.client_org_id ? await ensureOrg(data.client_org_id) : null;
    if (data.deal_id) await ensureDeal(data.deal_id);

    const created = await storage.createReferral({
      id,
      partner_org_id: data.partner_org_id,
      client_org_id: data.client_org_id ?? null,
      client_org_name: data.client_org_name ?? clientOrg?.name ?? null,
      deal_id: data.deal_id ?? null,
      kind: data.kind,
      status: data.status,
      notes: data.notes ?? null,
      nowIso: clock().toISOString(),
    });
    return c.json(created, 201);
  });

  // ── 6c. PATCH /partners-prm/referrals/:referral_id ───────────────────
  app.patch(`${P}/referrals/:referral_id`, async (c) => {
    const referralId = c.req.param("referral_id");
    if (!isUuid(referralId)) {
      throw new NotFoundError("request.route_not_found", { message: "Partner referral not found" });
    }

    const data = await body(c, PatchReferralBody);
    if (Object.keys(data).length === 0) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    await staff(c, "staff.partners.referrals.update", ["partner_referral", referralId], {
      fields: Object.keys(data),
    });

    if (data.client_org_id) await ensureOrg(data.client_org_id);
    if (data.deal_id) await ensureDeal(data.deal_id);

    const patch: UpdateReferralPatch = {
      ...(data.client_org_id !== undefined && { client_org_id: data.client_org_id }),
      ...(data.client_org_name !== undefined && { client_org_name: data.client_org_name }),
      ...(data.deal_id !== undefined && { deal_id: data.deal_id }),
      ...(data.kind !== undefined && { kind: data.kind }),
      ...(data.status !== undefined && { status: data.status }),
      ...(data.notes !== undefined && { notes: data.notes }),
    };

    const updated = await storage.updateReferral(referralId, patch, clock().toISOString());
    if (!updated) {
      throw new NotFoundError("request.route_not_found", { message: "Partner referral not found" });
    }
    return c.json(updated);
  });

  // ── 7a. GET /partners-prm/commissions ────────────────────────────────
  app.get(`${P}/commissions`, async (c) => {
    const query = parse(
      CommissionsQuerySchema,
      {
        partner_org_id: c.req.query("partner_org_id") || undefined,
        client_org_id: c.req.query("client_org_id") || undefined,
        deal_id: c.req.query("deal_id") || undefined,
        status: c.req.query("status") || undefined,
      },
      "query",
    );
    await staff(c, "staff.partners.commissions.list", undefined, {
      partner_org_id: query.partner_org_id ?? null,
      status: query.status ?? null,
    });
    const commissions = await storage.listCommissions(query);
    return c.json({
      commissions,
      summary: summarizeCommissions(commissions),
    });
  });

  // ── 7b. POST /partners-prm/commissions ───────────────────────────────
  app.post(`${P}/commissions`, async (c) => {
    const data = await body(c, CreateCommissionBody);
    const id = newId();
    await staff(c, "staff.partners.commissions.create", ["partner_commission_entry", id], {
      partner_org_id: data.partner_org_id,
      gross_cents: data.gross_cents,
      status: data.status,
    });

    await ensureOrg(data.partner_org_id);
    if (data.client_org_id) await ensureOrg(data.client_org_id);
    if (data.deal_id) await ensureDeal(data.deal_id);

    const nowIso = clock().toISOString();
    const resolvedRateBps =
      data.rate_bps !== undefined
        ? data.rate_bps
        : await storage.getPartnerDefaultRateBps(data.partner_org_id);
    const resolvedCommissionCents =
      data.commission_cents !== undefined
        ? data.commission_cents
        : computeCommissionCents(data.gross_cents, resolvedRateBps);
    const resolvedPaidAt =
      data.paid_at !== undefined ? data.paid_at : data.status === "paid" ? nowIso : null;

    const created = await storage.createCommission({
      id,
      partner_org_id: data.partner_org_id,
      client_org_id: data.client_org_id ?? null,
      deal_id: data.deal_id ?? null,
      document_id: data.document_id ?? null,
      description: data.description,
      gross_cents: data.gross_cents,
      rate_bps: resolvedRateBps,
      commission_cents: resolvedCommissionCents,
      currency: data.currency,
      status: data.status,
      payout_reference: data.payout_reference ?? null,
      paid_at: resolvedPaidAt,
      nowIso,
    });
    return c.json(created, 201);
  });

  // ── 7d. POST /partners-prm/commissions/bulk-payout ───────────────────
  app.post(`${P}/commissions/bulk-payout`, async (c) => {
    const data = await body(c, BulkPayoutBody);
    if (!data.entry_ids && !data.partner_org_id) {
      throw new BadRequestError("request.invalid", {
        message: "Provide entry_ids or partner_org_id for bulk payout",
      });
    }

    await staff(c, "staff.partners.commissions.bulk_payout", undefined, {
      partner_org_id: data.partner_org_id ?? null,
      entry_count: data.entry_ids?.length ?? null,
      payout_reference: data.payout_reference,
    });

    const paidAt = data.paid_at ?? clock().toISOString();
    let targetIds: string[];

    if (data.entry_ids) {
      const uniqueIds = [...new Set(data.entry_ids)];
      const existing = await storage.getCommissionsByIds(uniqueIds);
      if (existing.length !== uniqueIds.length) {
        throw new NotFoundError("request.route_not_found", {
          message: "One or more commission entries were not found",
        });
      }
      for (const entry of existing) {
        if (data.partner_org_id && entry.partner_org_id !== data.partner_org_id) {
          throw new BadRequestError("request.invalid", {
            message: "All commission entries in bulk payout must match partner_org_id",
          });
        }
        if (entry.status === "void") {
          throw new ConflictError("request.invalid", {
            message: `Cannot pay out voided commission entry ${entry.id}`,
          });
        }
        if (entry.status === "paid") {
          throw new ConflictError("request.invalid", {
            message: `Commission entry ${entry.id} is already marked paid`,
          });
        }
      }
      targetIds = uniqueIds;
    } else if (data.partner_org_id) {
      await ensureOrg(data.partner_org_id);
      const allForPartner = await storage.listCommissions({
        partner_org_id: data.partner_org_id,
      });
      targetIds = allForPartner
        .filter((e) => e.status === "accrued" || e.status === "approved")
        .map((e) => e.id);
    } else {
      targetIds = [];
    }

    const updatedEntries = targetIds.length
      ? await storage.bulkPayoutCommissions({
          entryIds: targetIds,
          payoutReference: data.payout_reference,
          paidAt,
        })
      : [];

    const total_paid_cents = updatedEntries.reduce((acc, e) => acc + e.commission_cents, 0);

    return c.json({
      updated_count: updatedEntries.length,
      total_paid_cents,
      payout_reference: data.payout_reference,
      paid_at: paidAt,
      entries: updatedEntries,
    });
  });

  // ── 7c. PATCH /partners-prm/commissions/:entry_id ────────────────────
  app.patch(`${P}/commissions/:entry_id`, async (c) => {
    const entryId = c.req.param("entry_id");
    if (!isUuid(entryId)) {
      throw new NotFoundError("request.route_not_found", {
        message: "Commission entry not found",
      });
    }

    const data = await body(c, PatchCommissionBody);
    if (Object.keys(data).length === 0) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    await staff(c, "staff.partners.commissions.update", ["partner_commission_entry", entryId], {
      fields: Object.keys(data),
    });

    const existing = await storage.getCommission(entryId);
    if (!existing) {
      throw new NotFoundError("request.route_not_found", {
        message: "Commission entry not found",
      });
    }

    if (data.client_org_id) await ensureOrg(data.client_org_id);
    if (data.deal_id) await ensureDeal(data.deal_id);

    const nowIso = clock().toISOString();
    let resolvedPaidAt: string | null | undefined = data.paid_at;
    if (resolvedPaidAt === undefined && data.status !== undefined) {
      if (data.status === "paid" && existing.paid_at === null) {
        resolvedPaidAt = nowIso;
      } else if (
        data.status === "accrued" ||
        data.status === "approved" ||
        data.status === "void"
      ) {
        resolvedPaidAt = null;
      }
    }

    const patch: UpdateCommissionPatch = {
      ...(data.client_org_id !== undefined && { client_org_id: data.client_org_id }),
      ...(data.deal_id !== undefined && { deal_id: data.deal_id }),
      ...(data.document_id !== undefined && { document_id: data.document_id }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.gross_cents !== undefined && { gross_cents: data.gross_cents }),
      ...(data.rate_bps !== undefined && { rate_bps: data.rate_bps }),
      ...(data.commission_cents !== undefined && { commission_cents: data.commission_cents }),
      ...(data.status !== undefined && { status: data.status }),
      ...(data.payout_reference !== undefined && { payout_reference: data.payout_reference }),
      ...(resolvedPaidAt !== undefined && { paid_at: resolvedPaidAt }),
    };

    const updated = await storage.updateCommission(entryId, patch);
    if (!updated) {
      throw new NotFoundError("request.route_not_found", {
        message: "Commission entry not found",
      });
    }
    return c.json(updated);
  });

  // ── 2. GET /partners-prm/:partner_org_id ─────────────────────────────
  app.get(`${P}/:partner_org_id`, async (c) => {
    const partnerOrgId = c.req.param("partner_org_id");
    if (!isUuid(partnerOrgId)) {
      throw new NotFoundError("organisation.not_found");
    }

    await staff(c, "staff.partners.read", ["org", partnerOrgId]);

    const view = await storage.getPartner360(partnerOrgId, clock().toISOString());
    if (!view) {
      throw new NotFoundError("organisation.not_found", {
        message: "Partner organisation not found",
      });
    }
    return c.json(view);
  });

  // ── 3. PUT /partners-prm/:partner_org_id ─────────────────────────────
  app.put(`${P}/:partner_org_id`, async (c) => {
    const partnerOrgId = c.req.param("partner_org_id");
    if (!isUuid(partnerOrgId)) throw new NotFoundError("organisation.not_found");

    const data = await body(c, PutPartnerProfileBody);
    await staff(c, "staff.partners.upsert", ["org", partnerOrgId], {
      tier: data.tier ?? null,
      status: data.status ?? null,
      is_partner: data.is_partner ?? null,
    });

    await ensureOrg(partnerOrgId);

    const partner = await storage.upsertPartnerProfile({
      org_id: partnerOrgId,
      ...(data.tier !== undefined && { tier: data.tier }),
      ...(data.status !== undefined && { status: data.status }),
      ...(data.agreement_signed_at !== undefined && {
        agreement_signed_at: data.agreement_signed_at,
      }),
      ...(data.default_commission_bps !== undefined && {
        default_commission_bps: data.default_commission_bps,
      }),
      ...(data.referral_code !== undefined && { referral_code: data.referral_code }),
      ...(data.partner_manager_user_id !== undefined && {
        partner_manager_user_id: data.partner_manager_user_id,
      }),
      ...(data.notes !== undefined && { notes: data.notes }),
      ...(data.is_partner !== undefined && { is_partner: data.is_partner }),
      nowIso: clock().toISOString(),
    });

    return c.json({ partner });
  });

  return app;
}
