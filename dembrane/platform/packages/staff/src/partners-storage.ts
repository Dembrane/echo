import { ConflictError, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { sql } from "drizzle-orm";
import { escapeIlike, pgErrorCode } from "./views-storage";

export const PARTNER_TIERS = ["registered", "certified", "strategic"] as const;
export type PartnerTier = (typeof PARTNER_TIERS)[number];

export const PARTNER_STATUSES = ["prospect", "active", "paused", "churned"] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

export const MANAGED_WORKSPACE_STATES = [
  "active_managed",
  "handoff_pending",
  "handed_off",
] as const;
export type ManagedWorkspaceState = (typeof MANAGED_WORKSPACE_STATES)[number];

export const HANDOFF_ACTIONS = ["initiate", "complete", "cancel"] as const;
export type HandoffAction = (typeof HANDOFF_ACTIONS)[number];

export const REFERRAL_KINDS = ["referral", "co_sell", "managed_delivery"] as const;
export type ReferralKind = (typeof REFERRAL_KINDS)[number];

export const REFERRAL_STATUSES = ["submitted", "accepted", "won", "lost"] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const COMMISSION_STATUSES = ["accrued", "approved", "paid", "void"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

export interface PartnerDirectoryRow {
  readonly org_id: string;
  readonly org_name: string;
  readonly is_partner: boolean;
  readonly tier: PartnerTier;
  readonly status: PartnerStatus;
  readonly agreement_signed_at: string | null;
  readonly default_commission_bps: number;
  readonly referral_code: string | null;
  readonly managed_workspaces_count: number;
  readonly pending_handoffs_count: number;
  readonly certified_practitioners_count: number;
  readonly referrals_count: number;
  readonly accrued_commission_cents: number;
  readonly paid_commission_cents: number;
  readonly created_at: string;
}

export interface PartnerDetail extends PartnerDirectoryRow {
  readonly partner_manager_user_id: string | null;
  readonly notes: string | null;
  readonly updated_at: string;
}

export interface ManagedWorkspaceRow {
  readonly workspace_id: string;
  readonly workspace_name: string;
  readonly partner_org_id: string;
  readonly partner_org_name: string | null;
  readonly usage_context: string | null;
  readonly billing_account_id?: string | null;
  readonly billed_to_team_id: string | null;
  readonly effective_client_team_id: string | null;
  readonly client_org_name: string | null;
  readonly handoff_status: string | null;
  readonly handoff_state: ManagedWorkspaceState;
  readonly handoff_target_team_id: string | null;
  readonly data_owner_org_name: string | null;
  readonly data_owner_email: string | null;
  readonly created_at: string;
}

export interface PartnerReferralRow {
  readonly id: string;
  readonly partner_org_id: string;
  readonly partner_org_name: string | null;
  readonly client_org_id: string | null;
  readonly client_org_name: string | null;
  readonly deal_id: string | null;
  readonly deal_name: string | null;
  readonly kind: ReferralKind;
  readonly status: ReferralStatus;
  readonly notes: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface PartnerCommissionRow {
  readonly id: string;
  readonly partner_org_id: string;
  readonly partner_org_name: string | null;
  readonly client_org_id: string | null;
  readonly client_org_name: string | null;
  readonly deal_id: string | null;
  readonly deal_name: string | null;
  readonly document_id: string | null;
  readonly description: string;
  readonly gross_cents: number;
  readonly rate_bps: number;
  readonly commission_cents: number;
  readonly currency: string;
  readonly status: CommissionStatus;
  readonly payout_reference: string | null;
  readonly paid_at: string | null;
  readonly created_at: string;
}

export interface PartnerPractitionerRow {
  readonly license_id: string;
  readonly app_user_id: string | null;
  readonly display_name: string | null;
  readonly email: string | null;
  readonly training_id?: string | null;
  readonly training_name?: string | null;
  readonly certificate_code: string | null;
  readonly status: string;
  readonly completed_at: string | null;
  readonly expires_at: string | null;
  readonly created_at: string | null;
}

export interface PartnerCoSellDealRow {
  readonly deal_id: string;
  readonly org_id: string;
  readonly client_org_name: string | null;
  readonly name: string;
  readonly kind: string;
  readonly stage: string;
  readonly owner_user_id: string | null;
  readonly expected_value_cents: number | null;
  readonly expected_close_date: string | null;
  readonly notes: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface Partner360View {
  readonly partner: PartnerDetail;
  readonly managed_workspaces: ManagedWorkspaceRow[];
  readonly referrals: PartnerReferralRow[];
  readonly commissions: PartnerCommissionRow[];
  readonly practitioners: PartnerPractitionerRow[];
  readonly co_sell_deals: PartnerCoSellDealRow[];
}

export interface UpsertPartnerProfileInput {
  readonly org_id: string;
  readonly tier?: PartnerTier;
  readonly status?: PartnerStatus;
  readonly agreement_signed_at?: string | null;
  readonly default_commission_bps?: number;
  readonly referral_code?: string | null;
  readonly partner_manager_user_id?: string | null;
  readonly notes?: string | null;
  readonly is_partner?: boolean;
  readonly nowIso: string;
}

export interface ListDirectoryFilter {
  readonly tier?: PartnerTier | undefined;
  readonly status?: PartnerStatus | undefined;
  readonly q?: string | undefined;
}

export interface ListManagedWorkspacesFilter {
  readonly partner_org_id?: string | undefined;
  readonly handoff_state?: ManagedWorkspaceState | undefined;
}

export interface WorkspaceHandoffPatch {
  readonly handoff_status: string | null;
  readonly handoff_target_team_id: string | null;
  readonly effective_client_team_id?: string | null;
  readonly billing_account_id?: string | null;
  readonly billed_to_team_id?: string | null;
  readonly data_owner_email?: string | null;
  readonly data_owner_org_name?: string | null;
  readonly notes?: string | null;
  readonly nowIso: string;
}

export interface ListReferralsFilter {
  readonly partner_org_id?: string | undefined;
  readonly client_org_id?: string | undefined;
  readonly status?: ReferralStatus | undefined;
  readonly kind?: ReferralKind | undefined;
}

export interface CreateReferralInput {
  readonly id: string;
  readonly partner_org_id: string;
  readonly client_org_id: string | null;
  readonly client_org_name: string | null;
  readonly deal_id: string | null;
  readonly kind: ReferralKind;
  readonly status: ReferralStatus;
  readonly notes: string | null;
  readonly nowIso: string;
}

export interface UpdateReferralPatch {
  readonly client_org_id?: string | null;
  readonly client_org_name?: string | null;
  readonly deal_id?: string | null;
  readonly kind?: ReferralKind;
  readonly status?: ReferralStatus;
  readonly notes?: string | null;
}

export interface ListCommissionsFilter {
  readonly partner_org_id?: string | undefined;
  readonly client_org_id?: string | undefined;
  readonly deal_id?: string | undefined;
  readonly status?: CommissionStatus | undefined;
}

export interface CreateCommissionInput {
  readonly id: string;
  readonly partner_org_id: string;
  readonly client_org_id: string | null;
  readonly deal_id: string | null;
  readonly document_id: string | null;
  readonly description: string;
  readonly gross_cents: number;
  readonly rate_bps: number;
  readonly commission_cents: number;
  readonly currency: string;
  readonly status: CommissionStatus;
  readonly payout_reference: string | null;
  readonly paid_at: string | null;
  readonly nowIso: string;
}

export interface UpdateCommissionPatch {
  readonly client_org_id?: string | null;
  readonly deal_id?: string | null;
  readonly document_id?: string | null;
  readonly description?: string;
  readonly gross_cents?: number;
  readonly rate_bps?: number;
  readonly commission_cents?: number;
  readonly status?: CommissionStatus;
  readonly payout_reference?: string | null;
  readonly paid_at?: string | null;
}

export interface StaffPartnersStorage {
  orgExists(orgId: string): Promise<{ id: string; name: string; is_partner: boolean } | null>;
  dealExists(dealId: string): Promise<{ id: string; name: string; org_id: string } | null>;

  listPartnerDirectory(filter: ListDirectoryFilter, nowIso: string): Promise<PartnerDirectoryRow[]>;
  getPartner360(partnerOrgId: string, nowIso: string): Promise<Partner360View | null>;
  getPartnerDefaultRateBps(partnerOrgId: string): Promise<number>;
  upsertPartnerProfile(input: UpsertPartnerProfileInput): Promise<PartnerDetail>;

  listManagedWorkspaces(filter: ListManagedWorkspacesFilter): Promise<ManagedWorkspaceRow[]>;
  getWorkspaceForHandoff(workspaceId: string): Promise<ManagedWorkspaceRow | null>;
  ensureOrgBillingAccount?(orgId: string, nowIso: string): Promise<string>;
  updateWorkspaceHandoff(
    workspaceId: string,
    patch: WorkspaceHandoffPatch,
  ): Promise<ManagedWorkspaceRow | null>;

  listReferrals(filter: ListReferralsFilter): Promise<PartnerReferralRow[]>;
  getReferral(referralId: string): Promise<PartnerReferralRow | null>;
  createReferral(input: CreateReferralInput): Promise<PartnerReferralRow>;
  updateReferral(
    referralId: string,
    patch: UpdateReferralPatch,
    nowIso: string,
  ): Promise<PartnerReferralRow | null>;

  listCommissions(filter: ListCommissionsFilter): Promise<PartnerCommissionRow[]>;
  getCommission(entryId: string): Promise<PartnerCommissionRow | null>;
  getCommissionsByIds(entryIds: readonly string[]): Promise<PartnerCommissionRow[]>;
  createCommission(input: CreateCommissionInput): Promise<PartnerCommissionRow>;
  updateCommission(
    entryId: string,
    patch: UpdateCommissionPatch,
  ): Promise<PartnerCommissionRow | null>;
  bulkPayoutCommissions(opts: {
    entryIds: readonly string[];
    payoutReference: string;
    paidAt: string;
  }): Promise<PartnerCommissionRow[]>;
}

/** Maps a workspace's raw handoff columns into the 3-stage PRM handoff state. */
export function deriveManagedWorkspaceState(ws: {
  readonly org_id?: string;
  readonly handoff_status: string | null;
  readonly effective_client_team_id?: string | null;
}): ManagedWorkspaceState {
  const raw = (ws.handoff_status ?? "").trim().toLowerCase();
  if (raw === "pending" || raw === "handoff_pending") return "handoff_pending";
  if (raw === "completed") return "handed_off";
  return "active_managed";
}

/** Integer basis-points calculation (`Math.round(grossCents * rateBps / 10_000)`). */
export function computeCommissionCents(grossCents: number, rateBps: number): number {
  return Math.round((grossCents * rateBps) / 10_000);
}

function toIso(value: Date | string | null | undefined, fallbackIso?: string): string {
  if (value == null) return fallbackIso ?? new Date(0).toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  return value == null ? null : toIso(value);
}

function asTier(raw: string | null | undefined): PartnerTier {
  if (raw === "certified" || raw === "strategic") return raw;
  return "registered";
}

function asPartnerStatus(raw: string | null | undefined): PartnerStatus {
  if (raw === "prospect" || raw === "paused" || raw === "churned") return raw;
  return "active";
}

function asReferralKind(raw: string | null | undefined): ReferralKind {
  if (raw === "co_sell" || raw === "managed_delivery") return raw;
  return "referral";
}

function asReferralStatus(raw: string | null | undefined): ReferralStatus {
  if (raw === "accepted" || raw === "won" || raw === "lost") return raw;
  return "submitted";
}

function asCommissionStatus(raw: string | null | undefined): CommissionStatus {
  if (raw === "approved" || raw === "paid" || raw === "void") return raw;
  return "accrued";
}

type RawPartnerRow = {
  org_id: string;
  org_name: string | null;
  is_partner: boolean;
  has_profile: boolean;
  tier: string | null;
  status: string | null;
  agreement_signed_at: Date | string | null;
  default_commission_bps: number | null;
  referral_code: string | null;
  partner_manager_user_id: string | null;
  notes: string | null;
  managed_workspaces_count: number | string;
  pending_handoffs_count: number | string;
  certified_practitioners_count: number | string;
  referrals_count: number | string;
  accrued_commission_cents: number | string;
  paid_commission_cents: number | string;
  created_at: Date | string | null;
  updated_at: Date | string | null;
};

type RawManagedWorkspaceRow = {
  workspace_id: string;
  workspace_name: string | null;
  org_id: string;
  partner_org_id: string;
  partner_org_name: string | null;
  usage_context: string | null;
  billing_account_id: string | null;
  billed_to_team_id: string | null;
  effective_client_team_id: string | null;
  client_org_name: string | null;
  handoff_status: string | null;
  handoff_target_team_id: string | null;
  data_owner_org_name: string | null;
  data_owner_email: string | null;
  created_at: Date | string | null;
};

type RawReferralRow = {
  id: string;
  partner_org_id: string;
  partner_org_name: string | null;
  client_org_id: string | null;
  client_org_name: string | null;
  deal_id: string | null;
  deal_name: string | null;
  kind: string;
  status: string;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type RawCommissionRow = {
  id: string;
  partner_org_id: string;
  partner_org_name: string | null;
  client_org_id: string | null;
  client_org_name: string | null;
  deal_id: string | null;
  deal_name: string | null;
  document_id: string | null;
  description: string;
  gross_cents: number | string;
  rate_bps: number | string;
  commission_cents: number | string;
  currency: string;
  status: string;
  payout_reference: string | null;
  paid_at: Date | string | null;
  created_at: Date | string;
};

type RawPractitionerRow = {
  license_id: string;
  app_user_id: string | null;
  display_name: string | null;
  email: string | null;
  training_id: string | null;
  training_type: string | null;
  training_name: string | null;
  certificate_code: string | null;
  status: string | null;
  completed_at: Date | string | null;
  expires_at: Date | string | null;
  created_at: Date | string | null;
};

type RawCoSellDealRow = {
  deal_id: string;
  org_id: string;
  client_org_name: string | null;
  name: string;
  kind: string;
  stage: string;
  owner_user_id: string | null;
  expected_value_cents: number | null;
  expected_close_date: string | null;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

function mapPartnerDirectory(r: RawPartnerRow): PartnerDirectoryRow {
  return {
    org_id: r.org_id,
    org_name: r.org_name ?? "",
    is_partner: Boolean(r.is_partner),
    tier: asTier(r.tier),
    status: asPartnerStatus(r.status),
    agreement_signed_at: toIsoOrNull(r.agreement_signed_at),
    default_commission_bps: Number(r.default_commission_bps ?? 1500),
    referral_code: r.referral_code ?? null,
    managed_workspaces_count: Number(r.managed_workspaces_count ?? 0),
    pending_handoffs_count: Number(r.pending_handoffs_count ?? 0),
    certified_practitioners_count: Number(r.certified_practitioners_count ?? 0),
    referrals_count: Number(r.referrals_count ?? 0),
    accrued_commission_cents: Number(r.accrued_commission_cents ?? 0),
    paid_commission_cents: Number(r.paid_commission_cents ?? 0),
    created_at: toIso(r.created_at),
  };
}

function mapPartnerDetail(r: RawPartnerRow): PartnerDetail {
  return {
    ...mapPartnerDirectory(r),
    partner_manager_user_id: r.partner_manager_user_id ?? null,
    notes: r.notes ?? null,
    updated_at: toIso(r.updated_at ?? r.created_at),
  };
}

function formatTrainingName(
  offeringOrSessionName: string | null | undefined,
  trainingType: string | null | undefined,
): string | null {
  const direct = offeringOrSessionName?.trim();
  if (direct) return direct;
  const rawType = trainingType?.trim().toLowerCase();
  if (!rawType) return null;
  if (rawType === "online") return "Online";
  if (rawType === "in_person") return "In person";
  if (rawType === "flex") return "Flex";
  return rawType.charAt(0).toUpperCase() + rawType.slice(1).replace(/_/g, " ");
}

function resolvePractitionerLicenceStatus(
  rawStatus: string | null | undefined,
  expiresAt: string | null,
  nowIso: string,
): string {
  const base = (rawStatus ?? "active").trim().toLowerCase() || "active";
  if (base === "revoked" || base === "expired") return base;
  if (expiresAt) {
    const expMs = Date.parse(expiresAt);
    const nowMs = Date.parse(nowIso);
    if (!Number.isNaN(expMs) && !Number.isNaN(nowMs) && expMs <= nowMs) {
      return "expired";
    }
  }
  return base;
}

function mapManagedWorkspace(r: RawManagedWorkspaceRow): ManagedWorkspaceRow {
  return {
    workspace_id: r.workspace_id,
    workspace_name: r.workspace_name ?? "",
    partner_org_id: r.partner_org_id,
    partner_org_name: r.partner_org_name ?? null,
    usage_context: r.usage_context ?? null,
    billing_account_id: r.billing_account_id ?? null,
    billed_to_team_id: r.billed_to_team_id ?? null,
    effective_client_team_id: r.effective_client_team_id ?? null,
    client_org_name: r.client_org_name ?? null,
    handoff_status: r.handoff_status ?? null,
    handoff_state: deriveManagedWorkspaceState({
      org_id: r.org_id,
      handoff_status: r.handoff_status,
      effective_client_team_id: r.effective_client_team_id,
    }),
    handoff_target_team_id: r.handoff_target_team_id ?? null,
    data_owner_org_name: r.data_owner_org_name ?? null,
    data_owner_email: r.data_owner_email ?? null,
    created_at: toIso(r.created_at),
  };
}

function mapReferral(r: RawReferralRow): PartnerReferralRow {
  return {
    id: r.id,
    partner_org_id: r.partner_org_id,
    partner_org_name: r.partner_org_name ?? null,
    client_org_id: r.client_org_id ?? null,
    client_org_name: r.client_org_name ?? null,
    deal_id: r.deal_id ?? null,
    deal_name: r.deal_name ?? null,
    kind: asReferralKind(r.kind),
    status: asReferralStatus(r.status),
    notes: r.notes ?? null,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  };
}

function mapCommission(r: RawCommissionRow): PartnerCommissionRow {
  return {
    id: r.id,
    partner_org_id: r.partner_org_id,
    partner_org_name: r.partner_org_name ?? null,
    client_org_id: r.client_org_id ?? null,
    client_org_name: r.client_org_name ?? null,
    deal_id: r.deal_id ?? null,
    deal_name: r.deal_name ?? null,
    document_id: r.document_id ?? null,
    description: r.description,
    gross_cents: Number(r.gross_cents ?? 0),
    rate_bps: Number(r.rate_bps ?? 1500),
    commission_cents: Number(r.commission_cents ?? 0),
    currency: r.currency || "EUR",
    status: asCommissionStatus(r.status),
    payout_reference: r.payout_reference ?? null,
    paid_at: toIsoOrNull(r.paid_at),
    created_at: toIso(r.created_at),
  };
}

/**
 * A licence (alias tl) that counts for the partner organisation (alias o): the partner paid
 * for it, or its holder is a member of the partner today. A certificate belongs to the
 * person, so someone certified through another organisation counts once they join.
 */
const PRACTITIONER_OF_PARTNER = sql`(
  tl.org_id = o.id
  OR EXISTS (
    SELECT 1
    FROM org_membership om
    WHERE om.org_id = o.id
      AND om.user_id = tl.app_user_id
      AND om.deleted_at IS NULL
  )
)`;

/**
 * A workspace (alias w, with ba_billed joined) a partner manages: the partner owns it for a
 * client, or is billed for it. The same rule as each partner's managed_workspaces_count, so
 * the list and the counts agree; dembrane's own shared workspaces belong to no partner.
 */
const MANAGED_BY_A_PARTNER = sql`EXISTS (
  SELECT 1
  FROM org p
  LEFT JOIN partner_profile pp ON pp.org_id = p.id
  WHERE p.deleted_at IS NULL
    AND (p.is_partner = true OR pp.org_id IS NOT NULL)
    AND (
      (w.org_id = p.id AND w.usage_context = 'external')
      OR ba_billed.org_id = p.id
      OR w.billed_to_team_id = p.id
    )
)`;

/**
 * Drizzle SQL storage for the Partnerships, Handoffs & Commissions PRM surface.
 */
export function staffPartnersStorage(db: Db): StaffPartnersStorage {
  async function queryPartnerRow(
    partnerOrgId: string,
    nowIso: string,
  ): Promise<RawPartnerRow | null> {
    const [row] = await db.execute<RawPartnerRow>(sql`
      SELECT
        o.id AS org_id,
        o.name AS org_name,
        o.is_partner,
        (pp.org_id IS NOT NULL) AS has_profile,
        COALESCE(pp.tier, 'registered') AS tier,
        COALESCE(pp.status, 'active') AS status,
        pp.agreement_signed_at,
        COALESCE(pp.default_commission_bps, 1500) AS default_commission_bps,
        pp.referral_code,
        pp.partner_manager_user_id,
        pp.notes,
        (
          SELECT COUNT(*)::int
          FROM workspace w
          LEFT JOIN billing_account ba_billed ON ba_billed.id = w.billed_to_team_id
          WHERE w.deleted_at IS NULL
            AND (
              (w.org_id = o.id AND w.usage_context = 'external')
              OR ba_billed.org_id = o.id
              OR w.billed_to_team_id = o.id
            )
        ) AS managed_workspaces_count,
        (
          SELECT COUNT(*)::int
          FROM workspace w
          LEFT JOIN billing_account ba_billed ON ba_billed.id = w.billed_to_team_id
          WHERE w.deleted_at IS NULL
            AND (
              (w.org_id = o.id AND w.usage_context = 'external')
              OR ba_billed.org_id = o.id
              OR w.billed_to_team_id = o.id
            )
            AND w.handoff_status = 'pending'
        ) AS pending_handoffs_count,
        (
          SELECT COUNT(DISTINCT COALESCE(tl.app_user_id, tl.id))::int
          FROM training_license tl
          WHERE ${PRACTITIONER_OF_PARTNER}
            AND tl.status = 'active'
            AND tl.expires_at > ${nowIso}::timestamptz
        ) AS certified_practitioners_count,
        (
          SELECT COUNT(*)::int
          FROM partner_referral pr
          WHERE pr.partner_org_id = o.id
        ) AS referrals_count,
        (
          SELECT COALESCE(SUM(pce.commission_cents), 0)::int
          FROM partner_commission_entry pce
          WHERE pce.partner_org_id = o.id
            AND pce.status IN ('accrued', 'approved')
        ) AS accrued_commission_cents,
        (
          SELECT COALESCE(SUM(pce.commission_cents), 0)::int
          FROM partner_commission_entry pce
          WHERE pce.partner_org_id = o.id
            AND pce.status = 'paid'
        ) AS paid_commission_cents,
        COALESCE(pp.created_at, o.created_at) AS created_at,
        COALESCE(pp.updated_at, o.updated_at, o.created_at) AS updated_at
      FROM org o
      LEFT JOIN partner_profile pp ON pp.org_id = o.id
      WHERE o.id = ${partnerOrgId}::uuid
        AND o.deleted_at IS NULL
        AND (o.is_partner = true OR pp.org_id IS NOT NULL)
      LIMIT 1
    `);
    return row ?? null;
  }

  async function queryManagedWorkspacesForPartner(
    partnerOrgId: string,
  ): Promise<ManagedWorkspaceRow[]> {
    const rows = await db.execute<RawManagedWorkspaceRow>(sql`
      SELECT
        w.id AS workspace_id,
        w.name AS workspace_name,
        w.org_id,
        ${partnerOrgId}::uuid AS partner_org_id,
        po.name AS partner_org_name,
        w.usage_context,
        w.billing_account_id,
        w.billed_to_team_id,
        w.effective_client_team_id,
        COALESCE(co.name, ho.name) AS client_org_name,
        w.handoff_status,
        w.handoff_target_team_id,
        w.data_owner_org_name,
        w.data_owner_email,
        w.created_at
      FROM workspace w
      LEFT JOIN billing_account ba_billed ON ba_billed.id = w.billed_to_team_id
      LEFT JOIN org po ON po.id = ${partnerOrgId}::uuid
      LEFT JOIN org co ON co.id = w.effective_client_team_id
      LEFT JOIN org ho ON ho.id = w.handoff_target_team_id
      WHERE w.deleted_at IS NULL
        AND (
          (w.org_id = ${partnerOrgId}::uuid AND w.usage_context = 'external')
          OR ba_billed.org_id = ${partnerOrgId}::uuid
          OR w.billed_to_team_id = ${partnerOrgId}::uuid
        )
      ORDER BY w.created_at DESC NULLS LAST, w.id ASC
    `);
    return rows.map(mapManagedWorkspace);
  }

  async function queryReferralById(referralId: string): Promise<PartnerReferralRow | null> {
    const [row] = await db.execute<RawReferralRow>(sql`
      SELECT
        pr.id,
        pr.partner_org_id,
        po.name AS partner_org_name,
        pr.client_org_id,
        COALESCE(pr.client_org_name, co.name) AS client_org_name,
        pr.deal_id,
        ad.name AS deal_name,
        pr.kind,
        pr.status,
        pr.notes,
        pr.created_at,
        pr.updated_at
      FROM partner_referral pr
      LEFT JOIN org po ON po.id = pr.partner_org_id
      LEFT JOIN org co ON co.id = pr.client_org_id
      LEFT JOIN account_deal ad ON ad.id = pr.deal_id
      WHERE pr.id = ${referralId}::uuid
      LIMIT 1
    `);
    return row ? mapReferral(row) : null;
  }

  async function queryCommissionById(entryId: string): Promise<PartnerCommissionRow | null> {
    const [row] = await db.execute<RawCommissionRow>(sql`
      SELECT
        pce.id,
        pce.partner_org_id,
        po.name AS partner_org_name,
        pce.client_org_id,
        co.name AS client_org_name,
        pce.deal_id,
        ad.name AS deal_name,
        pce.document_id,
        pce.description,
        pce.gross_cents,
        pce.rate_bps,
        pce.commission_cents,
        pce.currency,
        pce.status,
        pce.payout_reference,
        pce.paid_at,
        pce.created_at
      FROM partner_commission_entry pce
      LEFT JOIN org po ON po.id = pce.partner_org_id
      LEFT JOIN org co ON co.id = pce.client_org_id
      LEFT JOIN account_deal ad ON ad.id = pce.deal_id
      WHERE pce.id = ${entryId}::uuid
      LIMIT 1
    `);
    return row ? mapCommission(row) : null;
  }

  async function queryWorkspaceById(
    workspaceId: string,
    requireManaged = true,
  ): Promise<ManagedWorkspaceRow | null> {
    const managedGuard = requireManaged
      ? sql`AND (
          w.usage_context = 'external'
          OR w.billed_to_team_id IS NOT NULL
          OR w.handoff_status IS NOT NULL
        )`
      : sql``;
    const [row] = await db.execute<RawManagedWorkspaceRow>(sql`
      SELECT
        w.id AS workspace_id,
        w.name AS workspace_name,
        w.org_id,
        COALESCE(
          CASE
            WHEN COALESCE(ba_billed.org_id, w.billed_to_team_id) IS NOT NULL
              AND COALESCE(ba_billed.org_id, w.billed_to_team_id) IS DISTINCT FROM w.effective_client_team_id
            THEN COALESCE(ba_billed.org_id, w.billed_to_team_id)
            ELSE w.org_id
          END,
          w.org_id
        ) AS partner_org_id,
        po.name AS partner_org_name,
        w.usage_context,
        w.billing_account_id,
        w.billed_to_team_id,
        w.effective_client_team_id,
        COALESCE(co.name, ho.name) AS client_org_name,
        w.handoff_status,
        w.handoff_target_team_id,
        w.data_owner_org_name,
        w.data_owner_email,
        w.created_at
      FROM workspace w
      LEFT JOIN billing_account ba_billed ON ba_billed.id = w.billed_to_team_id
      LEFT JOIN org po ON po.id = COALESCE(
        CASE
          WHEN COALESCE(ba_billed.org_id, w.billed_to_team_id) IS NOT NULL
            AND COALESCE(ba_billed.org_id, w.billed_to_team_id) IS DISTINCT FROM w.effective_client_team_id
          THEN COALESCE(ba_billed.org_id, w.billed_to_team_id)
          ELSE w.org_id
        END,
        w.org_id
      )
      LEFT JOIN org co ON co.id = w.effective_client_team_id
      LEFT JOIN org ho ON ho.id = w.handoff_target_team_id
      WHERE w.id = ${workspaceId}::uuid
        AND w.deleted_at IS NULL
        ${managedGuard}
      LIMIT 1
    `);
    return row ? mapManagedWorkspace(row) : null;
  }

  return {
    async orgExists(orgId) {
      const [row] = await db.execute<{ id: string; name: string | null; is_partner: boolean }>(sql`
        SELECT id, name, is_partner
        FROM org
        WHERE id = ${orgId}::uuid AND deleted_at IS NULL
        LIMIT 1
      `);
      return row ? { id: row.id, name: row.name ?? "", is_partner: Boolean(row.is_partner) } : null;
    },

    async dealExists(dealId) {
      const [row] = await db.execute<{ id: string; name: string; org_id: string }>(sql`
        SELECT id, name, org_id
        FROM account_deal
        WHERE id = ${dealId}::uuid
        LIMIT 1
      `);
      return row ?? null;
    },

    async listPartnerDirectory(filter, nowIso) {
      const tierCond = filter.tier
        ? sql`AND COALESCE(pp.tier, 'registered') = ${filter.tier}`
        : sql``;
      const statusCond = filter.status
        ? sql`AND COALESCE(pp.status, 'active') = ${filter.status}`
        : sql``;
      const searchPattern = filter.q ? `%${escapeIlike(filter.q)}%` : null;
      const searchCond = searchPattern
        ? sql`AND (o.name ILIKE ${searchPattern} ESCAPE '!' OR COALESCE(pp.referral_code, '') ILIKE ${searchPattern} ESCAPE '!')`
        : sql``;

      const rows = await db.execute<RawPartnerRow>(sql`
        SELECT
          o.id AS org_id,
          o.name AS org_name,
          o.is_partner,
          (pp.org_id IS NOT NULL) AS has_profile,
          COALESCE(pp.tier, 'registered') AS tier,
          COALESCE(pp.status, 'active') AS status,
          pp.agreement_signed_at,
          COALESCE(pp.default_commission_bps, 1500) AS default_commission_bps,
          pp.referral_code,
          pp.partner_manager_user_id,
          pp.notes,
          (
            SELECT COUNT(*)::int
            FROM workspace w
            LEFT JOIN billing_account ba_billed ON ba_billed.id = w.billed_to_team_id
            WHERE w.deleted_at IS NULL
              AND (
                (w.org_id = o.id AND w.usage_context = 'external')
                OR ba_billed.org_id = o.id
                OR w.billed_to_team_id = o.id
              )
          ) AS managed_workspaces_count,
          (
            SELECT COUNT(*)::int
            FROM workspace w
            LEFT JOIN billing_account ba_billed ON ba_billed.id = w.billed_to_team_id
            WHERE w.deleted_at IS NULL
              AND (
                (w.org_id = o.id AND w.usage_context = 'external')
                OR ba_billed.org_id = o.id
                OR w.billed_to_team_id = o.id
              )
              AND w.handoff_status = 'pending'
          ) AS pending_handoffs_count,
          (
            SELECT COUNT(DISTINCT COALESCE(tl.app_user_id, tl.id))::int
            FROM training_license tl
            WHERE ${PRACTITIONER_OF_PARTNER}
              AND tl.status = 'active'
              AND tl.expires_at > ${nowIso}::timestamptz
          ) AS certified_practitioners_count,
          (
            SELECT COUNT(*)::int
            FROM partner_referral pr
            WHERE pr.partner_org_id = o.id
          ) AS referrals_count,
          (
            SELECT COALESCE(SUM(pce.commission_cents), 0)::int
            FROM partner_commission_entry pce
            WHERE pce.partner_org_id = o.id
              AND pce.status IN ('accrued', 'approved')
          ) AS accrued_commission_cents,
          (
            SELECT COALESCE(SUM(pce.commission_cents), 0)::int
            FROM partner_commission_entry pce
            WHERE pce.partner_org_id = o.id
              AND pce.status = 'paid'
          ) AS paid_commission_cents,
          COALESCE(pp.created_at, o.created_at) AS created_at,
          COALESCE(pp.updated_at, o.updated_at, o.created_at) AS updated_at
        FROM org o
        LEFT JOIN partner_profile pp ON pp.org_id = o.id
        WHERE o.deleted_at IS NULL
          AND (o.is_partner = true OR pp.org_id IS NOT NULL)
          ${tierCond}
          ${statusCond}
          ${searchCond}
        ORDER BY o.name ASC NULLS LAST, o.id ASC
      `);
      return rows.map(mapPartnerDirectory);
    },

    async getPartner360(partnerOrgId, nowIso) {
      const partnerRow = await queryPartnerRow(partnerOrgId, nowIso);
      if (!partnerRow) return null;

      const [managed_workspaces, referrals, commissions, practitionerRows, dealRows] =
        await Promise.all([
          queryManagedWorkspacesForPartner(partnerOrgId),
          this.listReferrals({ partner_org_id: partnerOrgId }),
          this.listCommissions({ partner_org_id: partnerOrgId }),
          db.execute<RawPractitionerRow>(sql`
            SELECT
              tl.id AS license_id,
              tl.app_user_id,
              u.display_name,
              u.email,
              tl.training_id,
              t.type AS training_type,
              tc.training_name,
              tl.certificate_code,
              tl.status,
              tl.completed_at,
              tl.expires_at,
              tl.created_at
            FROM training_license tl
            LEFT JOIN app_user u ON u.id = tl.app_user_id
            LEFT JOIN training t ON t.id = tl.training_id
            LEFT JOIN (
              SELECT DISTINCT ON (ta.license_id)
                ta.license_id,
                COALESCE(toff.name, ts.title) AS training_name
              FROM training_attendance ta
              LEFT JOIN training_session ts ON ts.id = ta.session_id
              LEFT JOIN training_offering toff ON toff.id = ts.offering_id
              WHERE ta.license_id IS NOT NULL
              ORDER BY ta.license_id, ta.created_at DESC
            ) tc ON tc.license_id = tl.id
            CROSS JOIN (SELECT ${partnerOrgId}::uuid AS id) o
            WHERE ${PRACTITIONER_OF_PARTNER}
            ORDER BY tl.completed_at DESC NULLS LAST, tl.id ASC
          `),
          db.execute<RawCoSellDealRow>(sql`
            SELECT
              ad.id AS deal_id,
              ad.org_id,
              co.name AS client_org_name,
              ad.name,
              ad.kind,
              ad.stage,
              ad.owner_user_id,
              ad.expected_value_cents,
              ad.expected_close_date,
              ad.notes,
              ad.created_at,
              ad.updated_at
            FROM account_deal ad
            LEFT JOIN org co ON co.id = ad.org_id
            WHERE ad.partner_org_id = ${partnerOrgId}::uuid
            ORDER BY ad.updated_at DESC, ad.id ASC
          `),
        ]);

      return {
        partner: mapPartnerDetail(partnerRow),
        managed_workspaces,
        referrals,
        commissions,
        practitioners: practitionerRows.map((r) => {
          const expiresAt = toIsoOrNull(r.expires_at);
          return {
            license_id: r.license_id,
            app_user_id: r.app_user_id ?? null,
            display_name: r.display_name ?? null,
            email: r.email ?? null,
            training_id: r.training_id ?? null,
            training_name: formatTrainingName(r.training_name, r.training_type),
            certificate_code: r.certificate_code ?? null,
            status: resolvePractitionerLicenceStatus(r.status, expiresAt, nowIso),
            completed_at: toIsoOrNull(r.completed_at),
            expires_at: expiresAt,
            created_at: toIsoOrNull(r.created_at),
          };
        }),
        co_sell_deals: dealRows.map((d) => ({
          deal_id: d.deal_id,
          org_id: d.org_id,
          client_org_name: d.client_org_name ?? null,
          name: d.name,
          kind: d.kind,
          stage: d.stage,
          owner_user_id: d.owner_user_id ?? null,
          expected_value_cents: d.expected_value_cents ?? null,
          expected_close_date: d.expected_close_date ?? null,
          notes: d.notes ?? null,
          created_at: toIso(d.created_at),
          updated_at: toIso(d.updated_at),
        })),
      };
    },

    async getPartnerDefaultRateBps(partnerOrgId) {
      const [row] = await db.execute<{ default_commission_bps: number }>(sql`
        SELECT default_commission_bps
        FROM partner_profile
        WHERE org_id = ${partnerOrgId}::uuid
        LIMIT 1
      `);
      return row ? Number(row.default_commission_bps) : 1500;
    },

    async upsertPartnerProfile(input) {
      const [existing] = await db.execute<{
        tier: string;
        status: string;
        agreement_signed_at: Date | string | null;
        default_commission_bps: number;
        referral_code: string | null;
        partner_manager_user_id: string | null;
        notes: string | null;
      }>(sql`
        SELECT tier, status, agreement_signed_at, default_commission_bps,
               referral_code, partner_manager_user_id, notes
        FROM partner_profile
        WHERE org_id = ${input.org_id}::uuid
        LIMIT 1
      `);

      const nextTier = input.tier ?? asTier(existing?.tier);
      const nextStatus = input.status ?? asPartnerStatus(existing?.status);
      const nextAgreement =
        input.agreement_signed_at !== undefined
          ? input.agreement_signed_at
          : toIsoOrNull(existing?.agreement_signed_at);
      const nextRateBps =
        input.default_commission_bps !== undefined
          ? input.default_commission_bps
          : Number(existing?.default_commission_bps ?? 1500);
      const nextReferralCode =
        input.referral_code !== undefined
          ? input.referral_code || null
          : (existing?.referral_code ?? null);
      const nextManagerId =
        input.partner_manager_user_id !== undefined
          ? input.partner_manager_user_id
          : (existing?.partner_manager_user_id ?? null);
      const nextNotes = input.notes !== undefined ? input.notes : (existing?.notes ?? null);

      const nextIsPartner = !(nextStatus === "churned" && input.is_partner === false);

      try {
        await db.transaction(async (tx) => {
          await tx.execute(sql`
            INSERT INTO partner_profile (
              org_id, tier, status, agreement_signed_at, default_commission_bps,
              referral_code, partner_manager_user_id, notes, created_at, updated_at
            )
            VALUES (
              ${input.org_id}::uuid,
              ${nextTier},
              ${nextStatus},
              ${nextAgreement}::timestamptz,
              ${nextRateBps},
              ${nextReferralCode},
              ${nextManagerId}::uuid,
              ${nextNotes},
              ${input.nowIso}::timestamptz,
              ${input.nowIso}::timestamptz
            )
            ON CONFLICT (org_id) DO UPDATE SET
              tier = EXCLUDED.tier,
              status = EXCLUDED.status,
              agreement_signed_at = EXCLUDED.agreement_signed_at,
              default_commission_bps = EXCLUDED.default_commission_bps,
              referral_code = EXCLUDED.referral_code,
              partner_manager_user_id = EXCLUDED.partner_manager_user_id,
              notes = EXCLUDED.notes,
              updated_at = EXCLUDED.updated_at
          `);

          await tx.execute(sql`
            UPDATE org
            SET is_partner = ${nextIsPartner},
                updated_at = ${input.nowIso}::timestamptz
            WHERE id = ${input.org_id}::uuid
          `);
        });
      } catch (err) {
        if (pgErrorCode(err) === "23505") {
          throw new ConflictError("request.invalid", {
            message: "Referral code is already assigned to another partner",
          });
        }
        throw err;
      }

      const row = await queryPartnerRow(input.org_id, input.nowIso);
      if (!row) throw new Error(`Partner profile disappeared after upsert: ${input.org_id}`);
      return mapPartnerDetail(row);
    },

    async listManagedWorkspaces(filter) {
      const partnerCond = filter.partner_org_id
        ? sql`AND (
            (w.org_id = ${filter.partner_org_id}::uuid AND w.usage_context = 'external')
            OR ba_billed.org_id = ${filter.partner_org_id}::uuid
            OR w.billed_to_team_id = ${filter.partner_org_id}::uuid
          )`
        : sql``;

      const rows = await db.execute<RawManagedWorkspaceRow>(sql`
        SELECT
          w.id AS workspace_id,
          w.name AS workspace_name,
          w.org_id,
          COALESCE(
            CASE
              WHEN COALESCE(ba_billed.org_id, w.billed_to_team_id) IS NOT NULL
                AND COALESCE(ba_billed.org_id, w.billed_to_team_id) IS DISTINCT FROM w.effective_client_team_id
              THEN COALESCE(ba_billed.org_id, w.billed_to_team_id)
              ELSE w.org_id
            END,
            w.org_id
          ) AS partner_org_id,
          po.name AS partner_org_name,
          w.usage_context,
          w.billing_account_id,
          w.billed_to_team_id,
          w.effective_client_team_id,
          COALESCE(co.name, ho.name) AS client_org_name,
          w.handoff_status,
          w.handoff_target_team_id,
          w.data_owner_org_name,
          w.data_owner_email,
          w.created_at
        FROM workspace w
        LEFT JOIN billing_account ba_billed ON ba_billed.id = w.billed_to_team_id
        LEFT JOIN org po ON po.id = COALESCE(
          CASE
            WHEN COALESCE(ba_billed.org_id, w.billed_to_team_id) IS NOT NULL
              AND COALESCE(ba_billed.org_id, w.billed_to_team_id) IS DISTINCT FROM w.effective_client_team_id
            THEN COALESCE(ba_billed.org_id, w.billed_to_team_id)
            ELSE w.org_id
          END,
          w.org_id
        )
        LEFT JOIN org co ON co.id = w.effective_client_team_id
        LEFT JOIN org ho ON ho.id = w.handoff_target_team_id
        WHERE w.deleted_at IS NULL
          AND ${MANAGED_BY_A_PARTNER}
          ${partnerCond}
        ORDER BY w.created_at DESC NULLS LAST, w.id ASC
      `);

      const mapped = rows.map(mapManagedWorkspace);
      return filter.handoff_state
        ? mapped.filter((w) => w.handoff_state === filter.handoff_state)
        : mapped;
    },

    async getWorkspaceForHandoff(workspaceId) {
      return queryWorkspaceById(workspaceId);
    },

    async ensureOrgBillingAccount(orgId, nowIso) {
      const [existing] = await db.execute<{ id: string }>(sql`
        SELECT id
        FROM billing_account
        WHERE org_id = ${orgId}::uuid
          AND deleted_at IS NULL
        ORDER BY created_at ASC NULLS LAST, id ASC
        LIMIT 1
      `);
      if (existing?.id) return existing.id;

      const newAccountId = newId();
      await db.execute(sql`
        INSERT INTO billing_account (
          id, org_id, tier, status, payment_mode, created_at, updated_at
        )
        VALUES (
          ${newAccountId}::uuid,
          ${orgId}::uuid,
          'free',
          'active',
          'none',
          ${nowIso}::timestamptz,
          ${nowIso}::timestamptz
        )
      `);
      return newAccountId;
    },

    async updateWorkspaceHandoff(workspaceId, patch) {
      const existing = await queryWorkspaceById(workspaceId, true);
      if (!existing) return null;

      const nextEffective =
        patch.effective_client_team_id !== undefined
          ? patch.effective_client_team_id
          : existing.effective_client_team_id;
      const nextBilledTo =
        patch.billed_to_team_id !== undefined
          ? patch.billed_to_team_id
          : existing.billed_to_team_id;
      const nextBillingAccountPatch =
        patch.billing_account_id !== undefined ? patch.billing_account_id : null;
      const nextEmail =
        patch.data_owner_email !== undefined ? patch.data_owner_email : existing.data_owner_email;
      const nextOrgName =
        patch.data_owner_org_name !== undefined
          ? patch.data_owner_org_name
          : existing.data_owner_org_name;

      await db.execute(sql`
        UPDATE workspace
        SET handoff_status = ${patch.handoff_status},
            handoff_target_team_id = ${patch.handoff_target_team_id}::uuid,
            effective_client_team_id = ${nextEffective}::uuid,
            billing_account_id = COALESCE(${nextBillingAccountPatch}::uuid, billing_account_id),
            billed_to_team_id = ${nextBilledTo}::uuid,
            data_owner_email = ${nextEmail},
            data_owner_org_name = ${nextOrgName},
            updated_at = ${patch.nowIso}::timestamptz
        WHERE id = ${workspaceId}::uuid
          AND deleted_at IS NULL
          AND (
            usage_context = 'external'
            OR billed_to_team_id IS NOT NULL
            OR handoff_status IS NOT NULL
          )
      `);

      return queryWorkspaceById(workspaceId, false);
    },

    async listReferrals(filter) {
      const partnerCond = filter.partner_org_id
        ? sql`AND pr.partner_org_id = ${filter.partner_org_id}::uuid`
        : sql``;
      const clientCond = filter.client_org_id
        ? sql`AND pr.client_org_id = ${filter.client_org_id}::uuid`
        : sql``;
      const statusCond = filter.status ? sql`AND pr.status = ${filter.status}` : sql``;
      const kindCond = filter.kind ? sql`AND pr.kind = ${filter.kind}` : sql``;

      const rows = await db.execute<RawReferralRow>(sql`
        SELECT
          pr.id,
          pr.partner_org_id,
          po.name AS partner_org_name,
          pr.client_org_id,
          COALESCE(pr.client_org_name, co.name) AS client_org_name,
          pr.deal_id,
          ad.name AS deal_name,
          pr.kind,
          pr.status,
          pr.notes,
          pr.created_at,
          pr.updated_at
        FROM partner_referral pr
        LEFT JOIN org po ON po.id = pr.partner_org_id
        LEFT JOIN org co ON co.id = pr.client_org_id
        LEFT JOIN account_deal ad ON ad.id = pr.deal_id
        WHERE 1 = 1
          ${partnerCond}
          ${clientCond}
          ${statusCond}
          ${kindCond}
        ORDER BY pr.created_at DESC, pr.id ASC
      `);
      return rows.map(mapReferral);
    },

    async getReferral(referralId) {
      return queryReferralById(referralId);
    },

    async createReferral(input) {
      await db.execute(sql`
        INSERT INTO partner_referral (
          id, partner_org_id, client_org_id, client_org_name, deal_id,
          kind, status, notes, created_at, updated_at
        )
        VALUES (
          ${input.id}::uuid,
          ${input.partner_org_id}::uuid,
          ${input.client_org_id}::uuid,
          ${input.client_org_name},
          ${input.deal_id}::uuid,
          ${input.kind},
          ${input.status},
          ${input.notes},
          ${input.nowIso}::timestamptz,
          ${input.nowIso}::timestamptz
        )
      `);
      const created = await queryReferralById(input.id);
      if (!created) throw new Error(`Partner referral disappeared after insert: ${input.id}`);
      return created;
    },

    async updateReferral(referralId, patch, nowIso) {
      const [existing] = await db.execute<{
        client_org_id: string | null;
        client_org_name: string | null;
        deal_id: string | null;
        kind: string;
        status: string;
        notes: string | null;
      }>(sql`
        SELECT client_org_id, client_org_name, deal_id, kind, status, notes
        FROM partner_referral
        WHERE id = ${referralId}::uuid
        LIMIT 1
      `);
      if (!existing) return null;

      const nextClientOrgId =
        patch.client_org_id !== undefined ? patch.client_org_id : existing.client_org_id;
      const nextClientOrgName =
        patch.client_org_name !== undefined ? patch.client_org_name : existing.client_org_name;
      const nextDealId = patch.deal_id !== undefined ? patch.deal_id : existing.deal_id;
      const nextKind = patch.kind ?? existing.kind;
      const nextStatus = patch.status ?? existing.status;
      const nextNotes = patch.notes !== undefined ? patch.notes : existing.notes;

      await db.execute(sql`
        UPDATE partner_referral
        SET client_org_id = ${nextClientOrgId}::uuid,
            client_org_name = ${nextClientOrgName},
            deal_id = ${nextDealId}::uuid,
            kind = ${nextKind},
            status = ${nextStatus},
            notes = ${nextNotes},
            updated_at = ${nowIso}::timestamptz
        WHERE id = ${referralId}::uuid
      `);
      return queryReferralById(referralId);
    },

    async listCommissions(filter) {
      const partnerCond = filter.partner_org_id
        ? sql`AND pce.partner_org_id = ${filter.partner_org_id}::uuid`
        : sql``;
      const clientCond = filter.client_org_id
        ? sql`AND pce.client_org_id = ${filter.client_org_id}::uuid`
        : sql``;
      const dealCond = filter.deal_id ? sql`AND pce.deal_id = ${filter.deal_id}::uuid` : sql``;
      const statusCond = filter.status ? sql`AND pce.status = ${filter.status}` : sql``;

      const rows = await db.execute<RawCommissionRow>(sql`
        SELECT
          pce.id,
          pce.partner_org_id,
          po.name AS partner_org_name,
          pce.client_org_id,
          co.name AS client_org_name,
          pce.deal_id,
          ad.name AS deal_name,
          pce.document_id,
          pce.description,
          pce.gross_cents,
          pce.rate_bps,
          pce.commission_cents,
          pce.currency,
          pce.status,
          pce.payout_reference,
          pce.paid_at,
          pce.created_at
        FROM partner_commission_entry pce
        LEFT JOIN org po ON po.id = pce.partner_org_id
        LEFT JOIN org co ON co.id = pce.client_org_id
        LEFT JOIN account_deal ad ON ad.id = pce.deal_id
        WHERE 1 = 1
          ${partnerCond}
          ${clientCond}
          ${dealCond}
          ${statusCond}
        ORDER BY pce.created_at DESC, pce.id ASC
      `);
      return rows.map(mapCommission);
    },

    async getCommission(entryId) {
      return queryCommissionById(entryId);
    },

    async getCommissionsByIds(entryIds) {
      if (!entryIds.length) return [];
      const uniqueIds = [...new Set(entryIds)];
      const idList = sql.join(
        uniqueIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      );
      const rows = await db.execute<RawCommissionRow>(sql`
        SELECT
          pce.id,
          pce.partner_org_id,
          po.name AS partner_org_name,
          pce.client_org_id,
          co.name AS client_org_name,
          pce.deal_id,
          ad.name AS deal_name,
          pce.document_id,
          pce.description,
          pce.gross_cents,
          pce.rate_bps,
          pce.commission_cents,
          pce.currency,
          pce.status,
          pce.payout_reference,
          pce.paid_at,
          pce.created_at
        FROM partner_commission_entry pce
        LEFT JOIN org po ON po.id = pce.partner_org_id
        LEFT JOIN org co ON co.id = pce.client_org_id
        LEFT JOIN account_deal ad ON ad.id = pce.deal_id
        WHERE pce.id IN (${idList})
        ORDER BY pce.created_at DESC, pce.id ASC
      `);
      return rows.map(mapCommission);
    },

    async createCommission(input) {
      await db.execute(sql`
        INSERT INTO partner_commission_entry (
          id, partner_org_id, client_org_id, deal_id, document_id,
          description, gross_cents, rate_bps, commission_cents, currency,
          status, payout_reference, paid_at, created_at
        )
        VALUES (
          ${input.id}::uuid,
          ${input.partner_org_id}::uuid,
          ${input.client_org_id}::uuid,
          ${input.deal_id}::uuid,
          ${input.document_id}::uuid,
          ${input.description},
          ${input.gross_cents},
          ${input.rate_bps},
          ${input.commission_cents},
          ${input.currency},
          ${input.status},
          ${input.payout_reference},
          ${input.paid_at}::timestamptz,
          ${input.nowIso}::timestamptz
        )
      `);
      const created = await queryCommissionById(input.id);
      if (!created) throw new Error(`Commission entry disappeared after insert: ${input.id}`);
      return created;
    },

    async updateCommission(entryId, patch) {
      const existing = await queryCommissionById(entryId);
      if (!existing) return null;

      const nextClientOrgId =
        patch.client_org_id !== undefined ? patch.client_org_id : existing.client_org_id;
      const nextDealId = patch.deal_id !== undefined ? patch.deal_id : existing.deal_id;
      const nextDocumentId =
        patch.document_id !== undefined ? patch.document_id : existing.document_id;
      const nextDescription = patch.description ?? existing.description;
      const nextGross = patch.gross_cents ?? existing.gross_cents;
      const nextRate = patch.rate_bps ?? existing.rate_bps;
      const nextCommission =
        patch.commission_cents !== undefined
          ? patch.commission_cents
          : patch.gross_cents !== undefined || patch.rate_bps !== undefined
            ? computeCommissionCents(nextGross, nextRate)
            : existing.commission_cents;
      const nextStatus = patch.status ?? existing.status;
      const nextPayoutRef =
        patch.payout_reference !== undefined ? patch.payout_reference : existing.payout_reference;
      const nextPaidAt = patch.paid_at !== undefined ? patch.paid_at : existing.paid_at;

      await db.execute(sql`
        UPDATE partner_commission_entry
        SET client_org_id = ${nextClientOrgId}::uuid,
            deal_id = ${nextDealId}::uuid,
            document_id = ${nextDocumentId}::uuid,
            description = ${nextDescription},
            gross_cents = ${nextGross},
            rate_bps = ${nextRate},
            commission_cents = ${nextCommission},
            status = ${nextStatus},
            payout_reference = ${nextPayoutRef},
            paid_at = ${nextPaidAt}::timestamptz
        WHERE id = ${entryId}::uuid
      `);
      return queryCommissionById(entryId);
    },

    async bulkPayoutCommissions({ entryIds, payoutReference, paidAt }) {
      if (!entryIds.length) return [];
      const uniqueIds = [...new Set(entryIds)];
      const idList = sql.join(
        uniqueIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      );
      const updated = await db.execute<{ id: string }>(sql`
        UPDATE partner_commission_entry
        SET status = 'paid',
            payout_reference = ${payoutReference},
            paid_at = ${paidAt}::timestamptz
        WHERE id IN (${idList})
          AND status IN ('accrued', 'approved')
        RETURNING id
      `);
      const updatedIds = updated.map((r) => r.id);
      if (!updatedIds.length) return [];
      return this.getCommissionsByIds(updatedIds);
    },
  };
}
