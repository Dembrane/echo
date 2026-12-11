import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { ConflictError, newId, PlatformError } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import { staffGrants } from "../src/grant";
import { createStaffPartnersRoutes } from "../src/partners-routes";
import {
  computeCommissionCents,
  deriveManagedWorkspaceState,
  type ManagedWorkspaceRow,
  type Partner360View,
  type PartnerCommissionRow,
  type PartnerCoSellDealRow,
  type PartnerDetail,
  type PartnerDirectoryRow,
  type PartnerPractitionerRow,
  type PartnerReferralRow,
  type PartnerStatus,
  type PartnerTier,
  type StaffPartnersStorage,
  staffPartnersStorage,
} from "../src/partners-storage";
import { privacyStorage, scrubStaffDashboardEmailPii } from "../src/privacy-storage";

const STAFF_PARTNERS: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const STAFF_TRAINING_ONLY: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000002",
  directusUserId: "d0000000-0000-4000-8000-000000000002",
  isStaff: true,
  staffPolicies: ["staff:training"],
};

const CUSTOMER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000003",
  directusUserId: "d0000000-0000-4000-8000-000000000003",
  isStaff: false,
};

interface MemOrg {
  id: string;
  name: string;
  is_partner: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface MemPartnerProfile {
  org_id: string;
  tier: PartnerTier;
  status: PartnerStatus;
  agreement_signed_at: string | null;
  default_commission_bps: number;
  referral_code: string | null;
  partner_manager_user_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface MemWorkspace {
  id: string;
  name: string;
  org_id: string;
  usage_context: string | null;
  billing_account_id?: string | null;
  billed_to_team_id: string | null;
  effective_client_team_id: string | null;
  handoff_status: string | null;
  handoff_target_team_id: string | null;
  data_owner_org_name: string | null;
  data_owner_email: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface MemLicense {
  id: string;
  org_id: string;
  app_user_id: string | null;
  display_name: string | null;
  email: string | null;
  training_id?: string | null;
  training_name?: string | null;
  certificate_code: string | null;
  status: string;
  completed_at: string | null;
  expires_at: string | null;
  created_at: string;
}

interface MemDeal {
  id: string;
  org_id: string;
  partner_org_id: string | null;
  name: string;
  kind: string;
  stage: string;
  owner_user_id: string | null;
  expected_value_cents: number | null;
  expected_close_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function createMemoryPartnersStorage() {
  const orgs = new Map<string, MemOrg>();
  const profiles = new Map<string, MemPartnerProfile>();
  const workspaces = new Map<string, MemWorkspace>();
  const referrals = new Map<string, PartnerReferralRow>();
  const commissions = new Map<string, PartnerCommissionRow>();
  const licenses = new Map<string, MemLicense>();
  const deals = new Map<string, MemDeal>();
  const billingAccounts = new Map<string, { id: string; org_id: string }>();

  function resolveBilledPartnerOrgId(w: MemWorkspace): string | null {
    if (!w.billed_to_team_id) return null;
    const acct = billingAccounts.get(w.billed_to_team_id);
    return acct ? acct.org_id : w.billed_to_team_id;
  }

  function resolvePartnerOrgId(w: MemWorkspace): string {
    const billedOrg = resolveBilledPartnerOrgId(w);
    if (billedOrg && billedOrg !== w.effective_client_team_id) {
      return billedOrg;
    }
    return w.org_id;
  }

  function toManagedWorkspaceRow(
    w: MemWorkspace,
    forcedPartnerOrgId?: string,
  ): ManagedWorkspaceRow {
    const partnerOrgId = forcedPartnerOrgId ?? resolvePartnerOrgId(w);
    const partnerOrg = orgs.get(partnerOrgId);
    const clientOrg = w.effective_client_team_id
      ? orgs.get(w.effective_client_team_id)
      : w.handoff_target_team_id
        ? orgs.get(w.handoff_target_team_id)
        : undefined;

    return {
      workspace_id: w.id,
      workspace_name: w.name,
      partner_org_id: partnerOrgId,
      partner_org_name: partnerOrg?.name ?? null,
      usage_context: w.usage_context,
      billing_account_id: w.billing_account_id ?? null,
      billed_to_team_id: w.billed_to_team_id,
      effective_client_team_id: w.effective_client_team_id,
      client_org_name: clientOrg?.name ?? null,
      handoff_status: w.handoff_status,
      handoff_state: deriveManagedWorkspaceState({
        org_id: w.org_id,
        handoff_status: w.handoff_status,
        effective_client_team_id: w.effective_client_team_id,
      }),
      handoff_target_team_id: w.handoff_target_team_id,
      data_owner_org_name: w.data_owner_org_name,
      data_owner_email: w.data_owner_email,
      created_at: w.created_at,
    };
  }

  function managedForPartner(partnerOrgId: string): ManagedWorkspaceRow[] {
    return [...workspaces.values()]
      .filter(
        (w) =>
          w.deleted_at === null &&
          ((w.org_id === partnerOrgId && w.usage_context === "external") ||
            resolveBilledPartnerOrgId(w) === partnerOrgId),
      )
      .map((w) => toManagedWorkspaceRow(w, partnerOrgId));
  }

  function buildPartnerDetail(o: MemOrg, nowIso: string): PartnerDetail | null {
    const p = profiles.get(o.id);
    if (o.deleted_at !== null || (!o.is_partner && !p)) return null;

    const ws = managedForPartner(o.id);
    const pendingHandoffs = ws.filter((w) => w.handoff_status === "pending").length;
    const activePractitionerKeys = new Set(
      [...licenses.values()]
        .filter(
          (l) =>
            l.org_id === o.id &&
            l.status === "active" &&
            l.expires_at !== null &&
            l.expires_at > nowIso,
        )
        .map((l) => l.app_user_id ?? l.id),
    );
    const partnerReferrals = [...referrals.values()].filter((r) => r.partner_org_id === o.id);
    const partnerCommissions = [...commissions.values()].filter((c) => c.partner_org_id === o.id);
    const accruedCents = partnerCommissions
      .filter((c) => c.status === "accrued" || c.status === "approved")
      .reduce((acc, c) => acc + c.commission_cents, 0);
    const paidCents = partnerCommissions
      .filter((c) => c.status === "paid")
      .reduce((acc, c) => acc + c.commission_cents, 0);

    return {
      org_id: o.id,
      org_name: o.name,
      is_partner: o.is_partner,
      tier: p?.tier ?? "registered",
      status: p?.status ?? "active",
      agreement_signed_at: p?.agreement_signed_at ?? null,
      default_commission_bps: p?.default_commission_bps ?? 1500,
      referral_code: p?.referral_code ?? null,
      partner_manager_user_id: p?.partner_manager_user_id ?? null,
      notes: p?.notes ?? null,
      managed_workspaces_count: ws.length,
      pending_handoffs_count: pendingHandoffs,
      certified_practitioners_count: activePractitionerKeys.size,
      referrals_count: partnerReferrals.length,
      accrued_commission_cents: accruedCents,
      paid_commission_cents: paidCents,
      created_at: p?.created_at ?? o.created_at,
      updated_at: p?.updated_at ?? o.updated_at,
    };
  }

  function enrichReferral(r: PartnerReferralRow): PartnerReferralRow {
    const partnerOrg = orgs.get(r.partner_org_id);
    const clientOrg = r.client_org_id ? orgs.get(r.client_org_id) : undefined;
    const deal = r.deal_id ? deals.get(r.deal_id) : undefined;
    return {
      ...r,
      partner_org_name: partnerOrg?.name ?? null,
      client_org_name: r.client_org_name ?? clientOrg?.name ?? null,
      deal_name: deal?.name ?? null,
    };
  }

  function enrichCommission(c: PartnerCommissionRow): PartnerCommissionRow {
    const partnerOrg = orgs.get(c.partner_org_id);
    const clientOrg = c.client_org_id ? orgs.get(c.client_org_id) : undefined;
    const deal = c.deal_id ? deals.get(c.deal_id) : undefined;
    return {
      ...c,
      partner_org_name: partnerOrg?.name ?? null,
      client_org_name: clientOrg?.name ?? null,
      deal_name: deal?.name ?? null,
    };
  }

  const storage: StaffPartnersStorage & {
    orgs: Map<string, MemOrg>;
    profiles: Map<string, MemPartnerProfile>;
    workspaces: Map<string, MemWorkspace>;
    licenses: Map<string, MemLicense>;
    deals: Map<string, MemDeal>;
  } = {
    orgs,
    profiles,
    workspaces,
    licenses,
    deals,

    async orgExists(orgId) {
      const o = orgs.get(orgId);
      if (!o || o.deleted_at !== null) return null;
      return { id: o.id, name: o.name, is_partner: o.is_partner };
    },

    async dealExists(dealId) {
      const d = deals.get(dealId);
      return d ? { id: d.id, name: d.name, org_id: d.org_id } : null;
    },

    async listPartnerDirectory(filter, nowIso) {
      const rows: PartnerDirectoryRow[] = [];
      for (const o of orgs.values()) {
        const detail = buildPartnerDetail(o, nowIso);
        if (!detail) continue;
        if (filter.tier && detail.tier !== filter.tier) continue;
        if (filter.status && detail.status !== filter.status) continue;
        if (filter.q) {
          const needle = filter.q.toLowerCase();
          const hayName = detail.org_name.toLowerCase();
          const hayCode = (detail.referral_code ?? "").toLowerCase();
          if (!hayName.includes(needle) && !hayCode.includes(needle)) continue;
        }
        const { partner_manager_user_id: _m, notes: _n, updated_at: _u, ...dirRow } = detail;
        rows.push(dirRow);
      }
      return rows.sort((a, b) => a.org_name.localeCompare(b.org_name));
    },

    async getPartner360(partnerOrgId, nowIso) {
      const o = orgs.get(partnerOrgId);
      if (!o) return null;
      const partner = buildPartnerDetail(o, nowIso);
      if (!partner) return null;

      const practitioners: PartnerPractitionerRow[] = [...licenses.values()]
        .filter((l) => l.org_id === partnerOrgId)
        .map((l) => ({
          license_id: l.id,
          app_user_id: l.app_user_id,
          display_name: l.display_name,
          email: l.email,
          training_id: l.training_id ?? null,
          training_name: l.training_name ?? null,
          certificate_code: l.certificate_code,
          status:
            l.status === "active" && l.expires_at !== null && l.expires_at <= nowIso
              ? "expired"
              : l.status,
          completed_at: l.completed_at,
          expires_at: l.expires_at,
          created_at: l.created_at,
        }));

      const co_sell_deals: PartnerCoSellDealRow[] = [...deals.values()]
        .filter((d) => d.partner_org_id === partnerOrgId)
        .map((d) => ({
          deal_id: d.id,
          org_id: d.org_id,
          client_org_name: orgs.get(d.org_id)?.name ?? null,
          name: d.name,
          kind: d.kind,
          stage: d.stage,
          owner_user_id: d.owner_user_id,
          expected_value_cents: d.expected_value_cents,
          expected_close_date: d.expected_close_date,
          notes: d.notes,
          created_at: d.created_at,
          updated_at: d.updated_at,
        }));

      return {
        partner,
        managed_workspaces: managedForPartner(partnerOrgId),
        referrals: await this.listReferrals({ partner_org_id: partnerOrgId }),
        commissions: await this.listCommissions({ partner_org_id: partnerOrgId }),
        practitioners,
        co_sell_deals,
      };
    },

    async getPartnerDefaultRateBps(partnerOrgId) {
      return profiles.get(partnerOrgId)?.default_commission_bps ?? 1500;
    },

    async upsertPartnerProfile(input) {
      const o = orgs.get(input.org_id);
      if (!o || o.deleted_at !== null) throw new Error("Org missing");

      const prev = profiles.get(input.org_id);
      const nextReferralCode =
        input.referral_code !== undefined
          ? input.referral_code || null
          : (prev?.referral_code ?? null);

      if (nextReferralCode) {
        for (const other of profiles.values()) {
          if (other.org_id !== input.org_id && other.referral_code === nextReferralCode) {
            throw new ConflictError("request.invalid", {
              message: "Referral code is already assigned to another partner",
            });
          }
        }
      }

      const nextStatus = input.status ?? prev?.status ?? "active";
      const nextProfile: MemPartnerProfile = {
        org_id: input.org_id,
        tier: input.tier ?? prev?.tier ?? "registered",
        status: nextStatus,
        agreement_signed_at:
          input.agreement_signed_at !== undefined
            ? input.agreement_signed_at
            : (prev?.agreement_signed_at ?? null),
        default_commission_bps:
          input.default_commission_bps !== undefined
            ? input.default_commission_bps
            : (prev?.default_commission_bps ?? 1500),
        referral_code: nextReferralCode,
        partner_manager_user_id:
          input.partner_manager_user_id !== undefined
            ? input.partner_manager_user_id
            : (prev?.partner_manager_user_id ?? null),
        notes: input.notes !== undefined ? input.notes : (prev?.notes ?? null),
        created_at: prev?.created_at ?? input.nowIso,
        updated_at: input.nowIso,
      };
      profiles.set(input.org_id, nextProfile);

      o.is_partner = !(nextStatus === "churned" && input.is_partner === false);
      o.updated_at = input.nowIso;

      const built = buildPartnerDetail(o, input.nowIso);
      if (!built) throw new Error("Failed to build partner detail");
      return built;
    },

    async listManagedWorkspaces(filter) {
      const out = [...workspaces.values()]
        .filter((w) => {
          if (w.deleted_at !== null) return false;
          const isExternalOrPartnerManaged =
            w.usage_context === "external" ||
            (w.billed_to_team_id !== null && w.billed_to_team_id !== w.org_id) ||
            (w.billed_to_team_id !== null &&
              (orgs.get(w.billed_to_team_id)?.is_partner === true ||
                profiles.has(w.billed_to_team_id))) ||
            w.handoff_status !== null ||
            w.effective_client_team_id !== null;
          if (!isExternalOrPartnerManaged) return false;
          if (filter.partner_org_id) {
            const matchesPartner =
              (w.org_id === filter.partner_org_id && w.usage_context === "external") ||
              w.billed_to_team_id === filter.partner_org_id;
            if (!matchesPartner) return false;
          }
          return true;
        })
        .map((w) => toManagedWorkspaceRow(w, filter.partner_org_id));

      return filter.handoff_state
        ? out.filter((w) => w.handoff_state === filter.handoff_state)
        : out;
    },

    async getWorkspaceForHandoff(workspaceId) {
      const w = workspaces.get(workspaceId);
      if (!w || w.deleted_at !== null) return null;
      const isManaged =
        w.usage_context === "external" || w.billed_to_team_id !== null || w.handoff_status !== null;
      if (!isManaged) return null;
      return toManagedWorkspaceRow(w);
    },

    async ensureOrgBillingAccount(orgId) {
      for (const acct of billingAccounts.values()) {
        if (acct.org_id === orgId) return acct.id;
      }
      const id = newId();
      billingAccounts.set(id, { id, org_id: orgId });
      return id;
    },

    async updateWorkspaceHandoff(workspaceId, patch) {
      const w = workspaces.get(workspaceId);
      if (!w || w.deleted_at !== null) return null;
      const isManaged =
        w.usage_context === "external" || w.billed_to_team_id !== null || w.handoff_status !== null;
      if (!isManaged) return null;
      w.handoff_status = patch.handoff_status;
      w.handoff_target_team_id = patch.handoff_target_team_id;
      if (patch.effective_client_team_id !== undefined) {
        w.effective_client_team_id = patch.effective_client_team_id;
      }
      if (patch.billing_account_id !== undefined) {
        w.billing_account_id = patch.billing_account_id;
      }
      if (patch.billed_to_team_id !== undefined) {
        w.billed_to_team_id = patch.billed_to_team_id;
      }
      if (patch.data_owner_email !== undefined) {
        w.data_owner_email = patch.data_owner_email;
      }
      if (patch.data_owner_org_name !== undefined) {
        w.data_owner_org_name = patch.data_owner_org_name;
      }
      w.updated_at = patch.nowIso;
      return toManagedWorkspaceRow(w);
    },

    async listReferrals(filter) {
      return [...referrals.values()]
        .filter((r) => {
          if (filter.partner_org_id && r.partner_org_id !== filter.partner_org_id) return false;
          if (filter.client_org_id && r.client_org_id !== filter.client_org_id) return false;
          if (filter.status && r.status !== filter.status) return false;
          if (filter.kind && r.kind !== filter.kind) return false;
          return true;
        })
        .map(enrichReferral)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async getReferral(referralId) {
      const r = referrals.get(referralId);
      return r ? enrichReferral(r) : null;
    },

    async createReferral(input) {
      const row: PartnerReferralRow = {
        id: input.id,
        partner_org_id: input.partner_org_id,
        partner_org_name: null,
        client_org_id: input.client_org_id,
        client_org_name: input.client_org_name,
        deal_id: input.deal_id,
        deal_name: null,
        kind: input.kind,
        status: input.status,
        notes: input.notes,
        created_at: input.nowIso,
        updated_at: input.nowIso,
      };
      referrals.set(row.id, row);
      return enrichReferral(row);
    },

    async updateReferral(referralId, patch, nowIso) {
      const prev = referrals.get(referralId);
      if (!prev) return null;
      const updated: PartnerReferralRow = {
        ...prev,
        ...(patch.client_org_id !== undefined && { client_org_id: patch.client_org_id }),
        ...(patch.client_org_name !== undefined && { client_org_name: patch.client_org_name }),
        ...(patch.deal_id !== undefined && { deal_id: patch.deal_id }),
        ...(patch.kind !== undefined && { kind: patch.kind }),
        ...(patch.status !== undefined && { status: patch.status }),
        ...(patch.notes !== undefined && { notes: patch.notes }),
        updated_at: nowIso,
      };
      referrals.set(referralId, updated);
      return enrichReferral(updated);
    },

    async listCommissions(filter) {
      return [...commissions.values()]
        .filter((c) => {
          if (filter.partner_org_id && c.partner_org_id !== filter.partner_org_id) return false;
          if (filter.client_org_id && c.client_org_id !== filter.client_org_id) return false;
          if (filter.deal_id && c.deal_id !== filter.deal_id) return false;
          if (filter.status && c.status !== filter.status) return false;
          return true;
        })
        .map(enrichCommission)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async getCommission(entryId) {
      const c = commissions.get(entryId);
      return c ? enrichCommission(c) : null;
    },

    async getCommissionsByIds(entryIds) {
      const out: PartnerCommissionRow[] = [];
      for (const id of new Set(entryIds)) {
        const c = commissions.get(id);
        if (c) out.push(enrichCommission(c));
      }
      return out;
    },

    async createCommission(input) {
      const row: PartnerCommissionRow = {
        id: input.id,
        partner_org_id: input.partner_org_id,
        partner_org_name: null,
        client_org_id: input.client_org_id,
        client_org_name: null,
        deal_id: input.deal_id,
        deal_name: null,
        document_id: input.document_id,
        description: input.description,
        gross_cents: input.gross_cents,
        rate_bps: input.rate_bps,
        commission_cents: input.commission_cents,
        currency: input.currency,
        status: input.status,
        payout_reference: input.payout_reference,
        paid_at: input.paid_at,
        created_at: input.nowIso,
      };
      commissions.set(row.id, row);
      return enrichCommission(row);
    },

    async updateCommission(entryId, patch) {
      const prev = commissions.get(entryId);
      if (!prev) return null;
      const nextGross = patch.gross_cents ?? prev.gross_cents;
      const nextRate = patch.rate_bps ?? prev.rate_bps;
      const nextCommission =
        patch.commission_cents !== undefined
          ? patch.commission_cents
          : patch.gross_cents !== undefined || patch.rate_bps !== undefined
            ? computeCommissionCents(nextGross, nextRate)
            : prev.commission_cents;

      const updated: PartnerCommissionRow = {
        ...prev,
        ...(patch.client_org_id !== undefined && { client_org_id: patch.client_org_id }),
        ...(patch.deal_id !== undefined && { deal_id: patch.deal_id }),
        ...(patch.document_id !== undefined && { document_id: patch.document_id }),
        ...(patch.description !== undefined && { description: patch.description }),
        gross_cents: nextGross,
        rate_bps: nextRate,
        commission_cents: nextCommission,
        ...(patch.status !== undefined && { status: patch.status }),
        ...(patch.payout_reference !== undefined && { payout_reference: patch.payout_reference }),
        ...(patch.paid_at !== undefined && { paid_at: patch.paid_at }),
      };
      commissions.set(entryId, updated);
      return enrichCommission(updated);
    },

    async bulkPayoutCommissions({ entryIds, payoutReference, paidAt }) {
      const out: PartnerCommissionRow[] = [];
      for (const id of new Set(entryIds)) {
        const prev = commissions.get(id);
        if (!prev) continue;
        if (prev.status !== "accrued" && prev.status !== "approved") continue;
        const updated: PartnerCommissionRow = {
          ...prev,
          status: "paid",
          payout_reference: payoutReference,
          paid_at: paidAt,
        };
        commissions.set(id, updated);
        out.push(enrichCommission(updated));
      }
      return out;
    },
  };

  return storage;
}

function makeHarness() {
  const storage = createMemoryPartnersStorage();
  const staffAudit = new MemoryStaffAudit();
  let tick = 0;
  const clock = () => new Date(Date.UTC(2026, 11, 8, 10, 0, tick++));

  const app = new Hono<Env>();
  app.use(async (c, next) => {
    const who = c.req.header("x-as");
    c.set("requestId", "req-partners-1");
    c.set(
      "principal",
      who === "staff"
        ? STAFF_PARTNERS
        : who === "trainingOnly"
          ? STAFF_TRAINING_ONLY
          : who === "customer"
            ? CUSTOMER
            : null,
    );
    await next();
  });
  app.route("/", createStaffPartnersRoutes({ staffAudit, storage, clock }));
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ code: err.code, detail: err.details ?? err.message }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );

  const call = (as: string, method: string, path: string, payload?: unknown) =>
    app.request(path, {
      method,
      headers: {
        ...(as && { "x-as": as }),
        ...(payload !== undefined && { "content-type": "application/json" }),
      },
      ...(payload !== undefined && { body: JSON.stringify(payload) }),
    });

  const seedOrg = (opts: { id?: string; name: string; is_partner?: boolean }) => {
    const id = opts.id ?? newId();
    const ts = "2026-01-15T09:00:00.000Z";
    storage.orgs.set(id, {
      id,
      name: opts.name,
      is_partner: opts.is_partner ?? false,
      deleted_at: null,
      created_at: ts,
      updated_at: ts,
    });
    return id;
  };

  const seedWorkspace = (opts: {
    id?: string;
    name: string;
    org_id: string;
    usage_context?: string | null;
    billed_to_team_id?: string | null;
    effective_client_team_id?: string | null;
    handoff_status?: string | null;
    handoff_target_team_id?: string | null;
    data_owner_org_name?: string | null;
    data_owner_email?: string | null;
  }) => {
    const id = opts.id ?? newId();
    const ts = "2026-06-01T12:00:00.000Z";
    storage.workspaces.set(id, {
      id,
      name: opts.name,
      org_id: opts.org_id,
      usage_context: opts.usage_context ?? null,
      billed_to_team_id: opts.billed_to_team_id ?? null,
      effective_client_team_id: opts.effective_client_team_id ?? null,
      handoff_status: opts.handoff_status ?? null,
      handoff_target_team_id: opts.handoff_target_team_id ?? null,
      data_owner_org_name: opts.data_owner_org_name ?? null,
      data_owner_email: opts.data_owner_email ?? null,
      deleted_at: null,
      created_at: ts,
      updated_at: ts,
    });
    return id;
  };

  return { app, storage, staffAudit, call, seedOrg, seedWorkspace };
}

describe("domain helpers", () => {
  test("deriveManagedWorkspaceState maps workspace handoff columns into PRM states", () => {
    const partnerOrg = newId();
    const clientOrg = newId();

    expect(
      deriveManagedWorkspaceState({
        org_id: partnerOrg,
        handoff_status: null,
        effective_client_team_id: null,
      }),
    ).toBe("active_managed");

    expect(
      deriveManagedWorkspaceState({
        org_id: partnerOrg,
        handoff_status: "pending",
        effective_client_team_id: null,
      }),
    ).toBe("handoff_pending");

    expect(
      deriveManagedWorkspaceState({
        org_id: partnerOrg,
        handoff_status: null,
        effective_client_team_id: clientOrg,
      }),
    ).toBe("active_managed");

    expect(
      deriveManagedWorkspaceState({
        org_id: partnerOrg,
        handoff_status: "completed",
        effective_client_team_id: clientOrg,
      }),
    ).toBe("handed_off");
  });

  test("computeCommissionCents rounds integer basis points accurately", () => {
    expect(computeCommissionCents(100_000, 1500)).toBe(15_000); // 15% of €1,000.00 = €150.00
    expect(computeCommissionCents(250_000, 2000)).toBe(50_000); // 20% of €2,500.00 = €500.00
    expect(computeCommissionCents(33_333, 1500)).toBe(5000); // rounded integer cents
  });
});

describe("auth and staff:partners gating", () => {
  test("enforces 401 unauthenticated, 403 non-staff or wrong policy, and audits staff:partners", async () => {
    const { call, staffAudit } = makeHarness();

    expect((await call("", "GET", "/api/v2/admin/partners-prm/directory")).status).toBe(401);
    expect((await call("customer", "GET", "/api/v2/admin/partners-prm/directory")).status).toBe(
      403,
    );
    expect((await call("trainingOnly", "GET", "/api/v2/admin/partners-prm/directory")).status).toBe(
      403,
    );

    const ok = await call("staff", "GET", "/api/v2/admin/partners-prm/directory");
    expect(ok.status).toBe(200);
    expect(staffAudit.entries).toHaveLength(1);
    expect(staffAudit.entries[0]).toMatchObject({
      staffUserId: STAFF_PARTNERS.directusUserId,
      permission: "staff:partners",
      action: "staff.partners.directory",
    });
  });
});

describe("partner directory, profile upsert, and Partner 360°", () => {
  test("lists legacy is_partner orgs and upserted profiles, enforces referral_code uniqueness, and handles churned toggle", async () => {
    const { call, storage, seedOrg } = makeHarness();

    const legacyPartnerId = seedOrg({ name: "Bureau Burgerkracht", is_partner: true });
    const prospectOrgId = seedOrg({ name: "Civic Labs NL", is_partner: false });
    const regularCustomerId = seedOrg({ name: "Gemeente Delft", is_partner: false });

    // Initial directory includes only legacyPartnerId (regular customer excluded).
    const dir1 = (await (
      await call("staff", "GET", "/api/v2/admin/partners-prm/directory")
    ).json()) as { partners: PartnerDirectoryRow[] };
    expect(dir1.partners).toHaveLength(1);
    expect(dir1.partners[0]).toMatchObject({
      org_id: legacyPartnerId,
      org_name: "Bureau Burgerkracht",
      tier: "registered",
      status: "active",
      default_commission_bps: 1500,
    });
    expect(dir1.partners.some((p) => p.org_id === regularCustomerId)).toBe(false);

    // PUT upserts partner_profile on prospectOrgId and ensures org.is_partner = true.
    const put1 = await call("staff", "PUT", `/api/v2/admin/partners-prm/${prospectOrgId}`, {
      tier: "strategic",
      status: "active",
      agreement_signed_at: "2026-11-01",
      default_commission_bps: 2000,
      referral_code: "CIVIC-2026",
      notes: "Strategic municipal consultancy",
      is_partner: false, // Ignored unless status === 'churned'
    });
    expect(put1.status).toBe(200);
    const put1Body = (await put1.json()) as { partner: PartnerDetail };
    expect(put1Body.partner).toMatchObject({
      org_id: prospectOrgId,
      is_partner: true,
      tier: "strategic",
      status: "active",
      agreement_signed_at: "2026-11-01T00:00:00.000Z",
      default_commission_bps: 2000,
      referral_code: "CIVIC-2026",
      notes: "Strategic municipal consultancy",
    });
    expect(storage.orgs.get(prospectOrgId)?.is_partner).toBe(true);

    // Duplicate referral_code on another partner returns 409.
    const dupCode = await call("staff", "PUT", `/api/v2/admin/partners-prm/${legacyPartnerId}`, {
      referral_code: "CIVIC-2026",
    });
    expect(dupCode.status).toBe(409);

    // Filter directory by tier & q.
    const filtered = (await (
      await call("staff", "GET", "/api/v2/admin/partners-prm/directory?tier=strategic&q=civic")
    ).json()) as { partners: PartnerDirectoryRow[] };
    expect(filtered.partners).toHaveLength(1);
    expect(filtered.partners[0]?.org_id).toBe(prospectOrgId);

    // Churned partner explicitly toggled off sets org.is_partner = false while retaining profile history.
    const churnRes = await call("staff", "PUT", `/api/v2/admin/partners-prm/${prospectOrgId}`, {
      status: "churned",
      is_partner: false,
    });
    expect(churnRes.status).toBe(200);
    expect(storage.orgs.get(prospectOrgId)?.is_partner).toBe(false);

    const viewAfterChurn = await call(
      "staff",
      "GET",
      `/api/v2/admin/partners-prm/${prospectOrgId}`,
    );
    expect(viewAfterChurn.status).toBe(200);
    const viewBody = (await viewAfterChurn.json()) as Partner360View;
    expect(viewBody.partner.status).toBe("churned");
    expect(viewBody.partner.is_partner).toBe(false);
  });

  test("Partner 360° aggregates managed workspaces, practitioners, co-sell deals, referrals, and commissions", async () => {
    const { call, storage, seedOrg, seedWorkspace } = makeHarness();

    const partnerOrgId = seedOrg({ name: "Participatie Partners BV", is_partner: true });
    const clientOrgId = seedOrg({ name: "Gemeente Eindhoven" });
    const nonPartnerOrgId = seedOrg({ name: "Standalone Org" });

    // Non-partner org returns 404 on Partner 360°.
    expect(
      (await call("staff", "GET", `/api/v2/admin/partners-prm/${nonPartnerOrgId}`)).status,
    ).toBe(404);

    // Internal workspace of partner (must NOT appear in managed_workspaces)
    seedWorkspace({
      name: "Partner Internal Ops",
      org_id: partnerOrgId,
      usage_context: "internal",
    });
    // External workspace owned by partner
    const extWsId = seedWorkspace({
      name: "Eindhoven Wijkgesprekken",
      org_id: partnerOrgId,
      usage_context: "external",
      handoff_status: "pending",
      handoff_target_team_id: clientOrgId,
      data_owner_org_name: "Gemeente Eindhoven",
      data_owner_email: "privacy@eindhoven.nl",
    });
    // Client-owned workspace billed to partner
    const billedWsId = seedWorkspace({
      name: "Eindhoven Mobiliteit",
      org_id: clientOrgId,
      billed_to_team_id: partnerOrgId,
      effective_client_team_id: clientOrgId,
    });

    // Certified practitioners (1 active, 1 expired)
    storage.licenses.set("lic-active", {
      id: newId(),
      org_id: partnerOrgId,
      app_user_id: newId(),
      display_name: "Sanne de Vries",
      email: "sanne@participatie.nl",
      certificate_code: "DEM-2026-001",
      status: "active",
      completed_at: "2026-05-01T10:00:00.000Z",
      expires_at: "2027-05-01T10:00:00.000Z",
      created_at: "2026-05-01T10:00:00.000Z",
    });
    storage.licenses.set("lic-expired", {
      id: newId(),
      org_id: partnerOrgId,
      app_user_id: newId(),
      display_name: "Former Practitioner",
      email: "old@participatie.nl",
      certificate_code: "DEM-2024-009",
      status: "active",
      completed_at: "2024-05-01T10:00:00.000Z",
      expires_at: "2025-05-01T10:00:00.000Z",
      created_at: "2024-05-01T10:00:00.000Z",
    });

    // Co-sell deal
    const dealId = newId();
    storage.deals.set(dealId, {
      id: dealId,
      org_id: clientOrgId,
      partner_org_id: partnerOrgId,
      name: "Eindhoven Annual Framework",
      kind: "plan",
      stage: "proposal",
      owner_user_id: null,
      expected_value_cents: 480_000,
      expected_close_date: "2026-12-20",
      notes: "Joint tender",
      created_at: "2026-11-15T10:00:00.000Z",
      updated_at: "2026-12-01T10:00:00.000Z",
    });

    // Referral & Commission via API
    await call("staff", "POST", "/api/v2/admin/partners-prm/referrals", {
      partner_org_id: partnerOrgId,
      client_org_id: clientOrgId,
      deal_id: dealId,
      kind: "co_sell",
      status: "accepted",
    });
    await call("staff", "POST", "/api/v2/admin/partners-prm/commissions", {
      partner_org_id: partnerOrgId,
      client_org_id: clientOrgId,
      deal_id: dealId,
      description: "Year 1 co-sell commission",
      gross_cents: 480_000,
    });

    const res360 = await call("staff", "GET", `/api/v2/admin/partners-prm/${partnerOrgId}`);
    expect(res360.status).toBe(200);
    const view = (await res360.json()) as Partner360View;

    expect(view.partner).toMatchObject({
      org_id: partnerOrgId,
      managed_workspaces_count: 2,
      pending_handoffs_count: 1,
      certified_practitioners_count: 1,
      referrals_count: 1,
      accrued_commission_cents: 72_000, // 15% default of 480_000
      paid_commission_cents: 0,
    });
    expect(view.managed_workspaces.map((w) => w.workspace_id).sort()).toEqual(
      [extWsId, billedWsId].sort(),
    );
    expect(view.practitioners).toHaveLength(2);
    expect(view.co_sell_deals).toHaveLength(1);
    expect(view.co_sell_deals[0]).toMatchObject({
      deal_id: dealId,
      client_org_name: "Gemeente Eindhoven",
      expected_value_cents: 480_000,
    });
    expect(view.referrals).toHaveLength(1);
    expect(view.commissions).toHaveLength(1);
  });
});

describe("managed workspaces directory and handoff state machine", () => {
  test("drives initiate -> cancel -> initiate -> complete handoff transitions and updates counts", async () => {
    const { call, seedOrg, seedWorkspace, staffAudit } = makeHarness();

    const partnerOrgId = seedOrg({ name: "Adviesgroep Noord", is_partner: true });
    const clientOrgId = seedOrg({ name: "Provincie Groningen" });

    const wsId = seedWorkspace({
      name: "Groningen Energietransitie",
      org_id: partnerOrgId,
      usage_context: "external",
    });

    // Initially active_managed
    const list0 = (await (
      await call("staff", "GET", "/api/v2/admin/partners-prm/managed-workspaces")
    ).json()) as { workspaces: ManagedWorkspaceRow[]; counts: Record<string, number> };
    expect(list0.counts).toEqual({
      active_managed: 1,
      handoff_pending: 0,
      handed_off: 0,
      total: 1,
    });

    // Reject initiate without target or data owner details (400) and same-org target (400).
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`, {
          action: "initiate",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`, {
          action: "initiate",
          target_client_org_id: partnerOrgId,
        })
      ).status,
    ).toBe(400);

    // Initiate handoff
    const initRes = await call(
      "staff",
      "POST",
      `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`,
      {
        action: "initiate",
        target_client_org_id: clientOrgId,
        data_owner_org_name: "Provincie Groningen",
        data_owner_email: "dpo@provinciegroningen.nl",
      },
    );
    expect(initRes.status).toBe(200);
    const initiated = (await initRes.json()) as ManagedWorkspaceRow;
    expect(initiated).toMatchObject({
      workspace_id: wsId,
      handoff_status: "pending",
      handoff_state: "handoff_pending",
      handoff_target_team_id: clientOrgId,
      effective_client_team_id: null,
      client_org_name: "Provincie Groningen",
      data_owner_org_name: "Provincie Groningen",
      data_owner_email: "dpo@provinciegroningen.nl",
    });

    // Duplicate initiate returns 409.
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`, {
          action: "initiate",
          target_client_org_id: clientOrgId,
        })
      ).status,
    ).toBe(409);

    // Cancel returns workspace to active_managed.
    const cancelRes = await call(
      "staff",
      "POST",
      `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`,
      { action: "cancel" },
    );
    expect(cancelRes.status).toBe(200);
    expect(((await cancelRes.json()) as ManagedWorkspaceRow).handoff_state).toBe("active_managed");

    // Second cancel when none pending returns 409; complete without pending returns 409 even if target_client_org_id is supplied.
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`, {
          action: "cancel",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`, {
          action: "complete",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`, {
          action: "complete",
          target_client_org_id: clientOrgId,
        })
      ).status,
    ).toBe(409);

    // Arbitrary internal customer workspaces are strictly excluded (404).
    const internalWsId = seedWorkspace({
      name: "Internal Gemeente Workspace",
      org_id: clientOrgId,
      usage_context: "internal",
    });
    expect(
      (
        await call(
          "staff",
          "POST",
          `/api/v2/admin/partners-prm/workspaces/${internalWsId}/handoff`,
          {
            action: "initiate",
            target_client_org_id: partnerOrgId,
          },
        )
      ).status,
    ).toBe(404);

    // Re-initiate (with notes) and complete handoff.
    const reinitRes = await call(
      "staff",
      "POST",
      `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`,
      {
        action: "initiate",
        target_client_org_id: clientOrgId,
        notes: "Handing off after Q4 workshop delivery",
      },
    );
    expect(reinitRes.status).toBe(200);
    expect(staffAudit.entries.at(-1)?.detail).toMatchObject({
      action: "initiate",
      notes: "Handing off after Q4 workshop delivery",
    });

    const completeRes = await call(
      "staff",
      "POST",
      `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`,
      { action: "complete", notes: "Billing transferred to Provincie Groningen" },
    );
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as ManagedWorkspaceRow;
    expect(completed).toMatchObject({
      workspace_id: wsId,
      handoff_status: "completed",
      handoff_state: "handed_off",
      handoff_target_team_id: null,
      effective_client_team_id: clientOrgId,
      billing_account_id: expect.any(String),
      billed_to_team_id: null,
      client_org_name: "Provincie Groningen",
    });

    // Re-initiating or re-completing an already completed handoff returns 409.
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`, {
          action: "initiate",
          target_client_org_id: clientOrgId,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/partners-prm/workspaces/${wsId}/handoff`, {
          action: "complete",
          target_client_org_id: clientOrgId,
        })
      ).status,
    ).toBe(409);

    // Filter managed workspaces by handoff_state=handed_off
    const handedOffList = (await (
      await call(
        "staff",
        "GET",
        "/api/v2/admin/partners-prm/managed-workspaces?handoff_state=handed_off",
      )
    ).json()) as { workspaces: ManagedWorkspaceRow[] };
    expect(handedOffList.workspaces).toHaveLength(1);
    expect(handedOffList.workspaces[0]?.workspace_id).toBe(wsId);
  });

  test("staffPartnersStorage SQL joins billing_account, assigns target billing_account_id, guards bulk payout RETURNING, and computes expired practitioners", async () => {
    const queries: string[] = [];
    function sqlText(q: unknown): string {
      const chunks = (q as { queryChunks?: unknown[] })?.queryChunks ?? [];
      return chunks
        .map((ch) => {
          if (typeof ch === "string") return ch;
          if (ch && typeof ch === "object" && "value" in ch) {
            const v = (ch as { value: unknown }).value;
            return Array.isArray(v) ? v.join("") : String(v ?? "");
          }
          return ch && typeof ch === "object" && "queryChunks" in ch ? sqlText(ch) : "";
        })
        .join(" ");
    }

    const wsId = newId();
    const partnerOrgId = newId();
    const clientOrgId = newId();
    const targetBillingAccountId = newId();
    const entry1 = newId();
    const entry2 = newId();

    const fakeDb = {
      execute: async (q: unknown) => {
        const text = sqlText(q);
        queries.push(text);
        if (text.includes("SELECT id") && text.includes("FROM billing_account")) {
          return [{ id: targetBillingAccountId }];
        }
        if (text.includes("UPDATE workspace")) return [];
        if (text.includes("UPDATE partner_commission_entry")) {
          // Simulate concurrent race: only entry1 was still accrued/approved!
          return [{ id: entry1 }];
        }
        if (
          text.includes("FROM partner_commission_entry pce") &&
          text.includes("WHERE pce.id IN")
        ) {
          return [
            {
              id: entry1,
              partner_org_id: partnerOrgId,
              partner_org_name: "Partner BV",
              client_org_id: clientOrgId,
              client_org_name: "Client Org",
              deal_id: null,
              deal_name: null,
              document_id: null,
              description: "Entry 1",
              gross_cents: 100_000,
              rate_bps: 1500,
              commission_cents: 15_000,
              currency: "EUR",
              status: "paid",
              payout_reference: "SEPA-RACE-1",
              paid_at: "2026-12-08T12:00:00.000Z",
              created_at: "2026-12-01T10:00:00.000Z",
            },
          ];
        }
        if (text.includes("FROM training_license tl") && text.includes("LEFT JOIN training t")) {
          return [
            {
              license_id: newId(),
              app_user_id: newId(),
              display_name: "Expired Practitioner",
              email: "expired@partner.test",
              training_id: newId(),
              training_type: "online",
              training_name: null,
              certificate_code: "CERT-OLD",
              status: "active",
              completed_at: "2024-01-01T00:00:00.000Z",
              expires_at: "2025-01-01T00:00:00.000Z",
              created_at: "2024-01-01T00:00:00.000Z",
            },
          ];
        }
        if (text.includes("FROM org o") && text.includes("certified_practitioners_count")) {
          return [
            {
              org_id: partnerOrgId,
              org_name: "Partner BV",
              is_partner: true,
              has_profile: true,
              tier: "certified",
              status: "active",
              agreement_signed_at: null,
              default_commission_bps: 1500,
              referral_code: null,
              partner_manager_user_id: null,
              notes: null,
              managed_workspaces_count: 1,
              pending_handoffs_count: 0,
              certified_practitioners_count: 0,
              referrals_count: 0,
              accrued_commission_cents: 0,
              paid_commission_cents: 0,
              created_at: "2026-01-01T00:00:00.000Z",
              updated_at: "2026-01-01T00:00:00.000Z",
            },
          ];
        }
        if (text.includes("FROM partner_referral pr")) return [];
        if (text.includes("FROM partner_commission_entry pce")) return [];
        if (text.includes("FROM account_deal ad")) return [];
        return [
          {
            workspace_id: wsId,
            workspace_name: "Managed WS",
            org_id: partnerOrgId,
            partner_org_id: partnerOrgId,
            partner_org_name: "Partner BV",
            usage_context: "external",
            billing_account_id: targetBillingAccountId,
            billed_to_team_id: null,
            effective_client_team_id: clientOrgId,
            client_org_name: "Client Org",
            handoff_status: "completed",
            handoff_target_team_id: null,
            data_owner_org_name: "Client Org",
            data_owner_email: "dpo@example.test",
            created_at: "2026-12-08T10:00:00.000Z",
          },
        ];
      },
    } as unknown as Db;

    const sqlStorage = staffPartnersStorage(fakeDb);
    await sqlStorage.getWorkspaceForHandoff(wsId);
    expect(queries[0]).toContain(
      "LEFT JOIN billing_account ba_billed ON ba_billed.id = w.billed_to_team_id",
    );
    expect(queries[0]).toContain("w.usage_context = 'external'");
    expect(queries[0]).toContain("w.billed_to_team_id IS NOT NULL");
    expect(queries[0]).toContain("w.handoff_status IS NOT NULL");

    const resolvedAcct = await sqlStorage.ensureOrgBillingAccount!(
      clientOrgId,
      "2026-12-08T12:00:00.000Z",
    );
    expect(resolvedAcct).toBe(targetBillingAccountId);

    await sqlStorage.updateWorkspaceHandoff(wsId, {
      handoff_status: "completed",
      handoff_target_team_id: null,
      effective_client_team_id: clientOrgId,
      billing_account_id: targetBillingAccountId,
      billed_to_team_id: null,
      nowIso: "2026-12-08T12:00:00.000Z",
    });
    const updateQuery = queries.find((q) => q.includes("UPDATE workspace")) ?? "";
    expect(updateQuery).toContain("billing_account_id = COALESCE(");
    expect(updateQuery).toContain("billed_to_team_id =");
    expect(updateQuery).toContain("effective_client_team_id =");

    const paidRows = await sqlStorage.bulkPayoutCommissions({
      entryIds: [entry1, entry2],
      payoutReference: "SEPA-RACE-1",
      paidAt: "2026-12-08T12:00:00.000Z",
    });
    const payoutQuery = queries.find((q) => q.includes("UPDATE partner_commission_entry")) ?? "";
    expect(payoutQuery).toContain("AND status IN ('accrued', 'approved')");
    expect(payoutQuery).toContain("RETURNING id");
    expect(paidRows).toHaveLength(1);
    expect(paidRows[0]?.id).toBe(entry1);

    const view360 = await sqlStorage.getPartner360(partnerOrgId, "2026-12-08T12:00:00.000Z");
    const partnerRowQuery = queries.find((q) => q.includes("certified_practitioners_count")) ?? "";
    expect(partnerRowQuery).toContain("AND tl.expires_at >");
    expect(partnerRowQuery).not.toContain("tl.expires_at IS NULL");
    expect(view360?.practitioners[0]).toMatchObject({
      status: "expired",
      training_name: "Online",
    });
  });
});

describe("privacy erasure & staff grant revocation completeness", () => {
  test("scrubStaffDashboardEmailPii & eraseUser resolve coalesce(lower(au.email), lower(u.email)), scrub workspace.data_owner_email, and delete training_attendance", async () => {
    const executed: string[] = [];
    function sqlText(q: unknown): string {
      const chunks = (q as { queryChunks?: unknown[] })?.queryChunks ?? [];
      return chunks
        .map((ch) => {
          if (typeof ch === "string") return ch;
          if (ch && typeof ch === "object" && "value" in ch) {
            const v = (ch as { value: unknown }).value;
            return Array.isArray(v) ? v.join("") : String(v ?? "");
          }
          return ch && typeof ch === "object" && "queryChunks" in ch ? sqlText(ch) : "";
        })
        .join(" ");
    }

    const appUserId = newId();
    await scrubStaffDashboardEmailPii(
      {
        execute: async (q: unknown) => {
          executed.push(sqlText(q));
          return [];
        },
      } as never,
      { email: "  Erased.Owner@Example.test ", appUserId },
    );
    const joined = executed.join("\n");
    expect(joined).toContain("update workspace set data_owner_email = null");
    expect(joined).toContain("delete from training_attendance");
    expect(joined).toContain("app_user_id =");

    const personQueries: string[] = [];
    const fakeDb = {
      select: () => ({
        from: () => ({
          leftJoin: function () {
            return this;
          },
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      execute: async (q: unknown) => {
        const text = sqlText(q);
        personQueries.push(text);
        return [
          {
            app_id: appUserId,
            directus_id: null,
            email: "erased.owner@example.test",
          },
        ];
      },
    } as unknown as Db;

    const p = await privacyStorage(fakeDb).person("Erased.Owner@Example.test");
    expect(personQueries[0]).toContain("coalesce(lower(trim(au.email)), lower(trim(u.email)))");
    expect(personQueries[0]).toContain("LEFT JOIN auth_user au ON au.id = u.directus_user_id");
    expect(p).toMatchObject({
      appId: appUserId,
      email: "erased.owner@example.test",
    });
  });

  test("staffGrants.revoke deletes staff_support workspace_membership rows and staff-api-key:% auth_session rows", async () => {
    const audit = new MemoryStaffAudit();
    const directusId = newId();
    const appUserId = newId();
    const roleId = newId();
    const deletedTables: unknown[] = [];

    const tx = {
      select: () => ({
        from: (t: unknown) => ({
          innerJoin: async () => [],
          where: () => {
            if (t === schema.app_user) return Promise.resolve([{ id: appUserId }]);
            if (t === schema.account_shared_workspace) return Promise.resolve([]);
            return Promise.resolve([]);
          },
        }),
      }),
      update: () => ({
        set: () => ({
          where: async () => undefined,
        }),
      }),
      delete: (t: unknown) => ({
        where: async () => {
          deletedTables.push(t);
        },
      }),
    };

    const actorDirectusId = newId();
    let userLookupCount = 0;
    const fakeDb = {
      select: () => ({
        from: (t: unknown) => ({
          leftJoin: () => ({
            where: () => ({
              limit: async () => {
                userLookupCount += 1;
                if (userLookupCount === 1) {
                  return [
                    {
                      id: actorDirectusId,
                      email: "actor@dembrane.com",
                      status: "active",
                      role: "Administrator",
                    },
                  ];
                }
                return [
                  {
                    id: directusId,
                    email: "ex-staff@dembrane.com",
                    status: "active",
                    role: "Administrator",
                  },
                ];
              },
            }),
          }),
          where: () => {
            const p = Promise.resolve([]);
            return Object.assign(p, {
              limit: async () => {
                if (t === schema.directus_roles) {
                  return [{ id: roleId }];
                }
                return [];
              },
            });
          },
          orderBy: () => ({
            limit: async () => [{ role: roleId }],
          }),
          limit: async () => [{ role: roleId }],
        }),
      }),
      transaction: async <T>(fn: (arg: typeof tx) => Promise<T>) => fn(tx),
    } as unknown as Db;

    const res = await staffGrants(fakeDb, audit).revoke(
      "ex-staff@dembrane.com",
      "actor@dembrane.com",
    );
    expect(res).toEqual({ changed: true, userId: directusId });
    expect(deletedTables).toContain(schema.workspace_membership);
    expect(deletedTables).toContain(schema.auth_session);
  });
});

describe("referrals and commission ledger + bulk payout", () => {
  test("manages referral lifecycle and computes, updates, and bulk-pays commissions safely", async () => {
    const { call, seedOrg } = makeHarness();

    const partnerOrgId = seedOrg({ name: "Stadslab Collectief", is_partner: true });
    const clientOrgId = seedOrg({ name: "Gemeente Arnhem" });

    // Configure partner default rate to 1800 bps (18%)
    await call("staff", "PUT", `/api/v2/admin/partners-prm/${partnerOrgId}`, {
      tier: "certified",
      default_commission_bps: 1800,
    });

    // Create referral (client_org_name auto-filled from client_org_id)
    const refCreate = await call("staff", "POST", "/api/v2/admin/partners-prm/referrals", {
      partner_org_id: partnerOrgId,
      client_org_id: clientOrgId,
      kind: "managed_delivery",
      notes: "Introduced Alderman's office",
    });
    expect(refCreate.status).toBe(201);
    const referral = (await refCreate.json()) as PartnerReferralRow;
    expect(referral).toMatchObject({
      partner_org_id: partnerOrgId,
      client_org_id: clientOrgId,
      client_org_name: "Gemeente Arnhem",
      kind: "managed_delivery",
      status: "submitted",
    });

    // Patch referral status -> won
    const refPatch = await call(
      "staff",
      "PATCH",
      `/api/v2/admin/partners-prm/referrals/${referral.id}`,
      { status: "won", notes: "Contract signed" },
    );
    expect(refPatch.status).toBe(200);
    expect(((await refPatch.json()) as PartnerReferralRow).status).toBe("won");

    // Empty referral patch rejected with 400.
    expect(
      (await call("staff", "PATCH", `/api/v2/admin/partners-prm/referrals/${referral.id}`, {}))
        .status,
    ).toBe(400);

    // Create 3 commissions: 2 unpaid (accrued + approved) and 1 void
    const c1Res = await call("staff", "POST", "/api/v2/admin/partners-prm/commissions", {
      partner_org_id: partnerOrgId,
      client_org_id: clientOrgId,
      description: "Q1 Managed Subscription",
      gross_cents: 200_000, // 18% -> 36_000
    });
    expect(c1Res.status).toBe(201);
    const c1 = (await c1Res.json()) as PartnerCommissionRow;
    expect(c1.rate_bps).toBe(1800);
    expect(c1.commission_cents).toBe(36_000);
    expect(c1.status).toBe("accrued");

    const c2Res = await call("staff", "POST", "/api/v2/admin/partners-prm/commissions", {
      partner_org_id: partnerOrgId,
      client_org_id: clientOrgId,
      description: "Onboarding Workshop Kickback",
      gross_cents: 100_000,
      rate_bps: 1000, // Explicit 10% -> 10_000
      status: "approved",
    });
    const c2 = (await c2Res.json()) as PartnerCommissionRow;
    expect(c2.commission_cents).toBe(10_000);

    const cVoidRes = await call("staff", "POST", "/api/v2/admin/partners-prm/commissions", {
      partner_org_id: partnerOrgId,
      description: "Cancelled Pilot",
      gross_cents: 50_000,
      status: "void",
    });
    const cVoid = (await cVoidRes.json()) as PartnerCommissionRow;

    // Patching gross_cents on c1 recomputes commission_cents automatically (300_000 * 18% = 54_000)
    const c1Patch = await call(
      "staff",
      "PATCH",
      `/api/v2/admin/partners-prm/commissions/${c1.id}`,
      { gross_cents: 300_000, status: "approved" },
    );
    expect(c1Patch.status).toBe(200);
    expect((await c1Patch.json()) as PartnerCommissionRow).toMatchObject({
      gross_cents: 300_000,
      commission_cents: 54_000,
      status: "approved",
    });

    // Check summary before payout: unpaid = 54_000 + 10_000 = 64_000
    const ledgerBefore = (await (
      await call(
        "staff",
        "GET",
        `/api/v2/admin/partners-prm/commissions?partner_org_id=${partnerOrgId}`,
      )
    ).json()) as {
      commissions: PartnerCommissionRow[];
      summary: { unpaid_cents: number; paid_cents: number; void_cents: number };
    };
    expect(ledgerBefore.summary.unpaid_cents).toBe(64_000);
    expect(ledgerBefore.summary.paid_cents).toBe(0);
    expect(ledgerBefore.summary.void_cents).toBe(9000);

    // Bulk payout attempting to include a void entry fails with 409.
    expect(
      (
        await call("staff", "POST", "/api/v2/admin/partners-prm/commissions/bulk-payout", {
          entry_ids: [c1.id, cVoid.id],
          payout_reference: "SEPA-BAD",
        })
      ).status,
    ).toBe(409);

    // Bulk payout of c1 & c2 succeeds!
    const payoutRes = await call(
      "staff",
      "POST",
      "/api/v2/admin/partners-prm/commissions/bulk-payout",
      {
        entry_ids: [c1.id, c2.id],
        payout_reference: "SEPA-2026-12-BATCH-42",
      },
    );
    expect(payoutRes.status).toBe(200);
    const payoutBody = (await payoutRes.json()) as {
      updated_count: number;
      total_paid_cents: number;
      payout_reference: string;
      paid_at: string;
      entries: PartnerCommissionRow[];
    };
    expect(payoutBody.updated_count).toBe(2);
    expect(payoutBody.total_paid_cents).toBe(64_000);
    expect(payoutBody.payout_reference).toBe("SEPA-2026-12-BATCH-42");
    expect(payoutBody.entries.every((e) => e.status === "paid" && e.paid_at !== null)).toBe(true);

    // Re-paying already paid entry returns 409 (double-payout protection).
    expect(
      (
        await call("staff", "POST", "/api/v2/admin/partners-prm/commissions/bulk-payout", {
          entry_ids: [c1.id],
          payout_reference: "SEPA-DUP",
        })
      ).status,
    ).toBe(409);

    // Directory now reflects 0 accrued, 64_000 paid!
    const dirAfter = (await (
      await call("staff", "GET", "/api/v2/admin/partners-prm/directory")
    ).json()) as { partners: PartnerDirectoryRow[] };
    expect(dirAfter.partners[0]).toMatchObject({
      org_id: partnerOrgId,
      accrued_commission_cents: 0,
      paid_commission_cents: 64_000,
    });
  });
});
