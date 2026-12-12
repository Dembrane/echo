import { newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { sql } from "drizzle-orm";

export const DIRECT_GROSS_MARGIN = 0.85;

export const DEAL_MOTIONS = ["new_logo", "expansion", "renewal"] as const;
export type DealMotion = (typeof DEAL_MOTIONS)[number];

export const RESOURCE_ASSET_KINDS = [
  "document",
  "video",
  "article",
  "deck",
  "training_pack",
] as const;
export type ResourceAssetKind = (typeof RESOURCE_ASSET_KINDS)[number];

export const RESOURCE_EDITORIAL_STAGES = [
  "idea",
  "draft",
  "review",
  "published",
  "distributed",
] as const;
export type ResourceEditorialStage = (typeof RESOURCE_EDITORIAL_STAGES)[number];

export const PARTNER_ENABLEMENT_STAGES = [
  "identified",
  "signed",
  "training",
  "first_codelivery",
  "repeatable",
] as const;
export type PartnerEnablementStage = (typeof PARTNER_ENABLEMENT_STAGES)[number];

export const PARTNER_FINANCING_MODELS = [
  "infra_split",
  "free_training_grant",
  "year1_referral",
  "reseller_bundle",
] as const;
export type PartnerFinancingModel = (typeof PARTNER_FINANCING_MODELS)[number];

export const ORG_RELATION_KINDS = [
  "introduced_by",
  "peer_reference_cited",
  "shared_dpia",
  "co_delivered_with",
  "association_hub_member",
  "regional_consortium",
  "client_of",
  "partner_of",
  "member_of",
  "funded_by",
] as const;
export type OrgRelationKind = (typeof ORG_RELATION_KINDS)[number];

export const INTERMEDIARY_MODES = [
  "direct_unmediated",
  "passive_partner_bundle",
  "agency_shielded_pdf",
  "agency_co_delivered_handoff",
] as const;
export type IntermediaryMode = (typeof INTERMEDIARY_MODES)[number];

export const RELATION_CONFIDENCES = ["verified", "reported"] as const;
export type RelationConfidence = (typeof RELATION_CONFIDENCES)[number];

export const RELATION_PROVENANCES = [
  "staff_logged",
  "attio_sync",
  "notion_import",
  "llm_research",
] as const;
export type RelationProvenance = (typeof RELATION_PROVENANCES)[number];

export type GtmClusterStatus = "tipping" | "emerging" | "cold";

export interface GtmKpis {
  readonly tipping_clusters: number;
  readonly active_partner_hubs: number;
  readonly pipeline_media_assets: number;
  readonly blended_cac_eur: number | null;
  readonly payback_months: number | null;
  readonly total_acquisition_spend_eur: number;
  readonly new_logos_12m: number;
}

export interface GtmClusterRow {
  readonly id: string;
  readonly country_code: string | null;
  readonly region: string;
  readonly sector: string;
  readonly won_peers: number;
  readonly open_deals: number;
  readonly decided_deals: number;
  readonly warm_win_rate_pct: number | null;
  readonly active_bridges: number;
  readonly status: GtmClusterStatus;
}

export interface GtmRelationRow {
  readonly id: string;
  readonly source_org_id: string;
  readonly source_org_name: string;
  readonly target_org_id: string;
  readonly target_org_name: string;
  readonly relation_kind: OrgRelationKind;
  readonly intermediary_mode: IntermediaryMode | null;
  readonly deal_id: string | null;
  readonly occurred_at: string;
  readonly confidence: RelationConfidence;
  readonly provenance: RelationProvenance;
  readonly notes: string | null;
  readonly created_at: string;
}

export interface GtmPartnerRow {
  readonly org_id: string;
  readonly org_name: string;
  readonly clients_reached: number;
  readonly active_clients: number;
  readonly activation_rate_pct: number;
  readonly certified_practitioners: number;
  readonly enablement_stage: PartnerEnablementStage;
  readonly financing_model: PartnerFinancingModel;
  readonly default_commission_bps: number;
  readonly tier: string;
  readonly status: string;
  readonly updated_at: string;
}

export interface GtmMediaAssetRow {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly category: string;
  readonly asset_kind: ResourceAssetKind;
  readonly editorial_stage: ResourceEditorialStage;
  readonly external_url: string | null;
  readonly partner_kit_eligible: boolean;
  readonly audience: string | null;
  readonly updated_at: string;
}

export interface GtmChannelEconomicsRow {
  readonly channel: string;
  readonly spend_eur: number;
  readonly new_logos: number;
  readonly expansion_deals: number;
  readonly new_arr_eur: number | null;
  readonly cac_eur: number | null;
  readonly payback_months: number | null;
}

export interface GtmCostRow {
  readonly id: string;
  readonly period_month: string;
  readonly cost_category: string;
  readonly channel: string;
  readonly cluster: string | null;
  readonly training_session_id: string | null;
  readonly partner_org_id: string | null;
  readonly partner_org_name: string | null;
  readonly amount_cents: number;
  readonly currency: string;
  readonly hours_spent: number | null;
  readonly external_ref: string | null;
  readonly notes: string | null;
  readonly created_by: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface GtmOverview {
  readonly kpis: GtmKpis;
  readonly clusters: readonly GtmClusterRow[];
  readonly relations: readonly GtmRelationRow[];
  readonly partners: readonly GtmPartnerRow[];
  readonly media_assets: readonly GtmMediaAssetRow[];
  readonly channel_economics: readonly GtmChannelEconomicsRow[];
  readonly costs: readonly GtmCostRow[];
}

export interface CreateGtmRelationInput {
  readonly id?: string;
  readonly source_org_id: string;
  readonly target_org_id: string;
  readonly relation_kind: OrgRelationKind;
  readonly intermediary_mode?: IntermediaryMode | null;
  readonly deal_id?: string | null;
  readonly occurred_at?: string;
  readonly confidence?: RelationConfidence;
  readonly provenance?: RelationProvenance;
  readonly notes?: string | null;
  readonly created_by?: string | null;
}

export interface CreateGtmCostInput {
  readonly id?: string;
  readonly period_month: string;
  readonly cost_category: string;
  readonly channel: string;
  readonly cluster?: string | null;
  readonly training_session_id?: string | null;
  readonly partner_org_id?: string | null;
  readonly amount_cents: number;
  readonly currency?: string;
  readonly hours_spent?: number | null;
  readonly external_ref?: string | null;
  readonly notes?: string | null;
  readonly created_by?: string | null;
}

export interface UpdatePartnerPlaybookPatch {
  readonly enablement_stage?: PartnerEnablementStage;
  readonly financing_model?: PartnerFinancingModel;
  readonly default_commission_bps?: number;
}

export interface UpdateResourceEditorialPatch {
  readonly asset_kind?: ResourceAssetKind;
  readonly editorial_stage?: ResourceEditorialStage;
  readonly external_url?: string | null;
  readonly partner_kit_eligible?: boolean;
}

export interface StaffGtmStorage {
  orgExists(orgId: string): Promise<boolean>;
  dealExists(dealId: string): Promise<boolean>;
  trainingSessionExists(sessionId: string): Promise<boolean>;
  getOverview(nowIso: string): Promise<GtmOverview>;
  createRelation(input: CreateGtmRelationInput, nowIso: string): Promise<GtmRelationRow>;
  deleteRelation(id: string): Promise<boolean>;
  createCost(input: CreateGtmCostInput, nowIso: string): Promise<GtmCostRow>;
  deleteCost(id: string): Promise<boolean>;
  updatePartnerPlaybook(
    orgId: string,
    patch: UpdatePartnerPlaybookPatch,
    nowIso: string,
  ): Promise<GtmPartnerRow | null>;
  updateResourceEditorial(
    id: string,
    patch: UpdateResourceEditorialPatch,
    nowIso: string,
  ): Promise<GtmMediaAssetRow | null>;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;

function toIso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function toDateOnly(v: Date | string): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function asStringArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "string" && v.startsWith("{") && v.endsWith("}")) {
    const inner = v.slice(1, -1);
    return inner ? inner.split(",").map((s) => s.replace(/^"|"$/g, "")) : [];
  }
  return [];
}

export function computeClusterStatus(wonPeers: number): GtmClusterStatus {
  if (wonPeers >= 3) return "tipping";
  if (wonPeers >= 1) return "emerging";
  return "cold";
}

export function computePaybackMonths(
  spendEur: number,
  newArrEur: number,
  grossMargin = DIRECT_GROSS_MARGIN,
): number | null {
  if (newArrEur <= 0) return null;
  if (spendEur <= 0) return 0;
  const monthlyGrossProfit = (newArrEur / 12) * grossMargin;
  return round1(spendEur / monthlyGrossProfit);
}

interface RawClusterRow extends Record<string, unknown> {
  country_code: string | null;
  region: string;
  sector: string;
  won_peers: number;
  open_deals: number;
  decided_deals: number;
  warm_won_deals: number;
  warm_decided_deals: number;
  active_bridges: number;
}

interface RawRelationRow extends Record<string, unknown> {
  id: string;
  source_org_id: string;
  source_org_name: string;
  target_org_id: string;
  target_org_name: string;
  relation_kind: string;
  intermediary_mode: string | null;
  deal_id: string | null;
  occurred_at: Date | string;
  confidence: string;
  provenance: string;
  notes: string | null;
  created_at: Date | string;
}

interface RawPartnerRow extends Record<string, unknown> {
  org_id: string;
  org_name: string;
  clients_reached: number;
  active_clients: number;
  certified_practitioners: number;
  enablement_stage: string;
  financing_model: string;
  default_commission_bps: number;
  tier: string;
  status: string;
  updated_at: Date | string;
}

interface RawMediaAssetRow extends Record<string, unknown> {
  id: string;
  slug: string;
  title: string;
  category: string;
  asset_kind: string;
  editorial_stage: string;
  external_url: string | null;
  partner_kit_eligible: boolean;
  audiences: unknown;
  updated_at: Date | string;
}

interface RawCostRow extends Record<string, unknown> {
  id: string;
  period_month: Date | string;
  cost_category: string;
  channel: string;
  cluster: string | null;
  training_session_id: string | null;
  partner_org_id: string | null;
  partner_org_name: string | null;
  amount_cents: string | number;
  currency: string;
  hours_spent: number | null;
  external_ref: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface RawChannelSpendRow extends Record<string, unknown> {
  channel: string;
  spend_cents: string | number;
}

interface RawChannelDealRow extends Record<string, unknown> {
  channel: string;
  new_logos: number;
  expansion_deals: number;
  new_arr_cents: string | number | null;
}

function mapRelation(r: RawRelationRow): GtmRelationRow {
  return {
    id: r.id,
    source_org_id: r.source_org_id,
    source_org_name: r.source_org_name,
    target_org_id: r.target_org_id,
    target_org_name: r.target_org_name,
    relation_kind: r.relation_kind as OrgRelationKind,
    intermediary_mode: (r.intermediary_mode as IntermediaryMode | null) ?? null,
    deal_id: r.deal_id ?? null,
    occurred_at: toIso(r.occurred_at),
    confidence: r.confidence as RelationConfidence,
    provenance: r.provenance as RelationProvenance,
    notes: r.notes ?? null,
    created_at: toIso(r.created_at),
  };
}

function mapPartner(r: RawPartnerRow): GtmPartnerRow {
  const clientsReached = Number(r.clients_reached ?? 0);
  const activeClients = Number(r.active_clients ?? 0);
  return {
    org_id: r.org_id,
    org_name: r.org_name,
    clients_reached: clientsReached,
    active_clients: activeClients,
    activation_rate_pct: clientsReached > 0 ? round1((activeClients / clientsReached) * 100) : 0,
    certified_practitioners: Number(r.certified_practitioners ?? 0),
    enablement_stage: r.enablement_stage as PartnerEnablementStage,
    financing_model: r.financing_model as PartnerFinancingModel,
    default_commission_bps: Number(r.default_commission_bps ?? 0),
    tier: r.tier,
    status: r.status,
    updated_at: toIso(r.updated_at),
  };
}

function mapMediaAsset(r: RawMediaAssetRow): GtmMediaAssetRow {
  const audiences = asStringArray(r.audiences);
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    category: r.category,
    asset_kind: r.asset_kind as ResourceAssetKind,
    editorial_stage: r.editorial_stage as ResourceEditorialStage,
    external_url: r.external_url ?? null,
    partner_kit_eligible: Boolean(r.partner_kit_eligible),
    audience: audiences.length > 0 ? audiences.join(", ") : null,
    updated_at: toIso(r.updated_at),
  };
}

function mapCost(r: RawCostRow): GtmCostRow {
  return {
    id: r.id,
    period_month: toDateOnly(r.period_month),
    cost_category: r.cost_category,
    channel: r.channel,
    cluster: r.cluster ?? null,
    training_session_id: r.training_session_id ?? null,
    partner_org_id: r.partner_org_id ?? null,
    partner_org_name: r.partner_org_name ?? null,
    amount_cents: Number(r.amount_cents ?? 0),
    currency: r.currency || "EUR",
    hours_spent:
      r.hours_spent === null || r.hours_spent === undefined ? null : Number(r.hours_spent),
    external_ref: r.external_ref ?? null,
    notes: r.notes ?? null,
    created_by: r.created_by ?? null,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  };
}

export function staffGtmStorage(db: Db): StaffGtmStorage {
  async function loadPartners(nowIso: string, orgId?: string): Promise<GtmPartnerRow[]> {
    const filter = orgId ? sql`WHERE pp.org_id = ${orgId}::uuid` : sql``;
    const rows = [
      ...(await db.execute<RawPartnerRow>(sql`
        WITH partner_reached AS (
          SELECT pp.org_id AS partner_org_id, client.id AS client_org_id
          FROM partner_profile pp
          JOIN org client ON client.deleted_at IS NULL AND client.id <> pp.org_id
          ${filter}
          AND (
            client.attributed_partner_id = pp.org_id
            OR EXISTS (
              SELECT 1 FROM partner_referral pr
              WHERE pr.partner_org_id = pp.org_id AND pr.client_org_id = client.id
            )
            OR EXISTS (
              SELECT 1 FROM account_deal d
              WHERE d.partner_org_id = pp.org_id AND d.org_id = client.id
            )
            OR EXISTS (
              SELECT 1 FROM org_relation r
              WHERE r.source_org_id = pp.org_id AND r.target_org_id = client.id
            )
            OR EXISTS (
              SELECT 1 FROM workspace w
              WHERE w.deleted_at IS NULL
                AND NOT EXISTS (
                  SELECT 1 FROM account_shared_workspace asw WHERE asw.workspace_id = w.id
                )
                AND (
                  (w.billed_to_team_id = pp.org_id AND w.org_id = client.id)
                  OR (w.org_id = pp.org_id AND w.handoff_target_team_id = client.id)
                )
            )
          )
        ),
        partner_client_counts AS (
          SELECT
            pr.partner_org_id,
            COUNT(DISTINCT pr.client_org_id)::int AS clients_reached,
            COUNT(DISTINCT CASE
              WHEN co.account_stage = 'customer'
                OR EXISTS (
                  SELECT 1 FROM account_deal d
                  WHERE d.org_id = pr.client_org_id AND d.stage = 'won'
                )
                OR EXISTS (
                  SELECT 1 FROM workspace w
                  WHERE w.org_id = pr.client_org_id
                    AND w.deleted_at IS NULL
                    AND NOT EXISTS (
                      SELECT 1 FROM account_shared_workspace asw WHERE asw.workspace_id = w.id
                    )
                    AND EXISTS (
                      SELECT 1 FROM workspace_membership wm
                      WHERE wm.workspace_id = w.id
                        AND wm.deleted_at IS NULL
                        AND (wm.expires_at IS NULL OR wm.expires_at > ${nowIso}::timestamptz)
                        AND wm.source <> 'staff_support'
                    )
                )
              THEN pr.client_org_id
            END)::int AS active_clients
          FROM partner_reached pr
          JOIN org co ON co.id = pr.client_org_id
          GROUP BY pr.partner_org_id
        ),
        partner_certs AS (
          SELECT
            pp.org_id AS partner_org_id,
            COUNT(DISTINCT tl.app_user_id)::int AS certified_practitioners
          FROM partner_profile pp
          JOIN training_license tl
            ON tl.status = 'active'
            AND (tl.expires_at IS NULL OR tl.expires_at > ${nowIso}::timestamptz)
            AND (
              tl.org_id = pp.org_id
              OR EXISTS (
                SELECT 1 FROM org_membership om
                WHERE om.org_id = pp.org_id
                  AND om.user_id = tl.app_user_id
                  AND om.deleted_at IS NULL
              )
            )
          ${filter}
          GROUP BY pp.org_id
        )
        SELECT
          pp.org_id::text AS org_id,
          o.name AS org_name,
          COALESCE(pcc.clients_reached, 0)::int AS clients_reached,
          COALESCE(pcc.active_clients, 0)::int AS active_clients,
          COALESCE(pc.certified_practitioners, 0)::int AS certified_practitioners,
          pp.enablement_stage,
          pp.financing_model,
          pp.default_commission_bps,
          pp.tier,
          pp.status,
          pp.updated_at
        FROM partner_profile pp
        JOIN org o ON o.id = pp.org_id AND o.deleted_at IS NULL
        LEFT JOIN partner_client_counts pcc ON pcc.partner_org_id = pp.org_id
        LEFT JOIN partner_certs pc ON pc.partner_org_id = pp.org_id
        ${filter}
        ORDER BY COALESCE(pcc.active_clients, 0) DESC, o.name ASC
      `)),
    ];
    return rows.map(mapPartner);
  }

  async function loadMediaAssets(resourceId?: string): Promise<GtmMediaAssetRow[]> {
    const filter = resourceId
      ? sql`WHERE ri.id = ${resourceId}::uuid`
      : sql`WHERE ri.archived = false`;
    const rows = [
      ...(await db.execute<RawMediaAssetRow>(sql`
        SELECT
          ri.id::text AS id,
          ri.slug,
          COALESCE(
            (SELECT rv.title
             FROM resource_active_pointer rap
             JOIN resource_version rv ON rv.id = rap.current_version_id
             WHERE rap.resource_id = ri.id
             ORDER BY CASE WHEN rap.locale = 'en' THEN 0 ELSE 1 END, rap.locale
             LIMIT 1),
            (SELECT rd.title
             FROM resource_draft rd
             WHERE rd.resource_id = ri.id
             ORDER BY CASE WHEN rd.locale = 'en' THEN 0 ELSE 1 END, rd.locale
             LIMIT 1),
            ri.slug
          ) AS title,
          ri.resource_type AS category,
          ri.asset_kind,
          ri.editorial_stage,
          ri.external_url,
          ri.partner_kit_eligible,
          ri.audiences,
          ri.updated_at
        FROM resource_item ri
        ${filter}
        ORDER BY ri.updated_at DESC, ri.slug ASC
      `)),
    ];
    return rows.map(mapMediaAsset);
  }

  async function loadRelationById(id: string): Promise<GtmRelationRow | null> {
    const [row] = await db.execute<RawRelationRow>(sql`
      SELECT
        r.id::text AS id,
        r.source_org_id::text AS source_org_id,
        so.name AS source_org_name,
        r.target_org_id::text AS target_org_id,
        to_org.name AS target_org_name,
        r.relation_kind,
        r.intermediary_mode,
        r.deal_id::text AS deal_id,
        r.occurred_at,
        r.confidence,
        r.provenance,
        r.notes,
        r.created_at
      FROM org_relation r
      JOIN org so ON so.id = r.source_org_id
      JOIN org to_org ON to_org.id = r.target_org_id
      WHERE r.id = ${id}::uuid
    `);
    return row ? mapRelation(row) : null;
  }

  async function loadCostById(id: string): Promise<GtmCostRow | null> {
    const [row] = await db.execute<RawCostRow>(sql`
      SELECT
        c.id::text AS id,
        c.period_month,
        c.cost_category,
        c.channel,
        c.cluster,
        c.training_session_id::text AS training_session_id,
        c.partner_org_id::text AS partner_org_id,
        p.name AS partner_org_name,
        c.amount_cents,
        c.currency,
        c.hours_spent,
        c.external_ref,
        c.notes,
        c.created_by::text AS created_by,
        c.created_at,
        c.updated_at
      FROM gtm_acquisition_cost c
      LEFT JOIN org p ON p.id = c.partner_org_id
      WHERE c.id = ${id}::uuid
    `);
    return row ? mapCost(row) : null;
  }

  return {
    async orgExists(orgId) {
      const [row] = await db.execute<{ ok: number }>(sql`
        SELECT 1 AS ok FROM org WHERE id = ${orgId}::uuid AND deleted_at IS NULL
      `);
      return Boolean(row);
    },

    async dealExists(dealId) {
      const [row] = await db.execute<{ ok: number }>(sql`
        SELECT 1 AS ok FROM account_deal WHERE id = ${dealId}::uuid
      `);
      return Boolean(row);
    },

    async trainingSessionExists(sessionId) {
      const [row] = await db.execute<{ ok: number }>(sql`
        SELECT 1 AS ok FROM training_session WHERE id = ${sessionId}::uuid
      `);
      return Boolean(row);
    },

    async getOverview(nowIso) {
      const [rawClusters, rawRelations, partners, mediaAssets, rawCosts, rawSpend12m, rawDeals12m] =
        await Promise.all([
          db.execute<RawClusterRow>(sql`
          WITH cluster_orgs AS (
            SELECT
              o.id,
              NULLIF(BTRIM(o.country_code), '') AS country_code,
              COALESCE(NULLIF(BTRIM(o.region), ''), 'unknown') AS region,
              COALESCE(NULLIF(BTRIM(o.sector), ''), 'unknown') AS sector,
              o.account_stage,
              o.attributed_partner_id
            FROM org o
            WHERE o.deleted_at IS NULL
              AND (
                NULLIF(BTRIM(o.region), '') IS NOT NULL
                OR NULLIF(BTRIM(o.sector), '') IS NOT NULL
              )
          ),
          cluster_deal_stats AS (
            SELECT
              co.country_code,
              co.region,
              co.sector,
              COUNT(DISTINCT CASE
                WHEN d.stage IN ('prospect', 'qualified', 'proposal', 'negotiation') THEN d.id
              END)::int AS open_deals,
              COUNT(DISTINCT CASE
                WHEN d.stage IN ('won', 'lost') THEN d.id
              END)::int AS decided_deals,
              COUNT(DISTINCT CASE
                WHEN d.stage = 'won' AND (
                  d.partner_org_id IS NOT NULL
                  OR co.attributed_partner_id IS NOT NULL
                  OR EXISTS (
                    SELECT 1 FROM org_relation r
                    WHERE r.target_org_id = d.org_id OR r.deal_id = d.id
                  )
                ) THEN d.id
              END)::int AS warm_won_deals,
              COUNT(DISTINCT CASE
                WHEN d.stage IN ('won', 'lost') AND (
                  d.partner_org_id IS NOT NULL
                  OR co.attributed_partner_id IS NOT NULL
                  OR EXISTS (
                    SELECT 1 FROM org_relation r
                    WHERE r.target_org_id = d.org_id OR r.deal_id = d.id
                  )
                ) THEN d.id
              END)::int AS warm_decided_deals
            FROM cluster_orgs co
            LEFT JOIN account_deal d ON d.org_id = co.id
            GROUP BY co.country_code, co.region, co.sector
          ),
          cluster_bridges AS (
            SELECT
              co.country_code,
              co.region,
              co.sector,
              COUNT(DISTINCT r.id)::int AS active_bridges
            FROM cluster_orgs co
            JOIN org_relation r ON r.source_org_id = co.id OR r.target_org_id = co.id
            GROUP BY co.country_code, co.region, co.sector
          )
          SELECT
            co.country_code,
            co.region,
            co.sector,
            COUNT(DISTINCT CASE
              WHEN co.account_stage = 'customer'
                OR EXISTS (SELECT 1 FROM account_deal d WHERE d.org_id = co.id AND d.stage = 'won')
              THEN co.id
            END)::int AS won_peers,
            COALESCE(cds.open_deals, 0)::int AS open_deals,
            COALESCE(cds.decided_deals, 0)::int AS decided_deals,
            COALESCE(cds.warm_won_deals, 0)::int AS warm_won_deals,
            COALESCE(cds.warm_decided_deals, 0)::int AS warm_decided_deals,
            COALESCE(cb.active_bridges, 0)::int AS active_bridges
          FROM cluster_orgs co
          LEFT JOIN cluster_deal_stats cds
            ON cds.country_code IS NOT DISTINCT FROM co.country_code
            AND cds.region = co.region
            AND cds.sector = co.sector
          LEFT JOIN cluster_bridges cb
            ON cb.country_code IS NOT DISTINCT FROM co.country_code
            AND cb.region = co.region
            AND cb.sector = co.sector
          GROUP BY
            co.country_code,
            co.region,
            co.sector,
            cds.open_deals,
            cds.decided_deals,
            cds.warm_won_deals,
            cds.warm_decided_deals,
            cb.active_bridges
          ORDER BY won_peers DESC, open_deals DESC, co.region ASC, co.sector ASC
        `),
          db.execute<RawRelationRow>(sql`
          SELECT
            r.id::text AS id,
            r.source_org_id::text AS source_org_id,
            so.name AS source_org_name,
            r.target_org_id::text AS target_org_id,
            to_org.name AS target_org_name,
            r.relation_kind,
            r.intermediary_mode,
            r.deal_id::text AS deal_id,
            r.occurred_at,
            r.confidence,
            r.provenance,
            r.notes,
            r.created_at
          FROM org_relation r
          JOIN org so ON so.id = r.source_org_id
          JOIN org to_org ON to_org.id = r.target_org_id
          ORDER BY r.occurred_at DESC, r.created_at DESC
        `),
          loadPartners(nowIso),
          loadMediaAssets(),
          db.execute<RawCostRow>(sql`
          SELECT
            c.id::text AS id,
            c.period_month,
            c.cost_category,
            c.channel,
            c.cluster,
            c.training_session_id::text AS training_session_id,
            c.partner_org_id::text AS partner_org_id,
            p.name AS partner_org_name,
            c.amount_cents,
            c.currency,
            c.hours_spent,
            c.external_ref,
            c.notes,
            c.created_by::text AS created_by,
            c.created_at,
            c.updated_at
          FROM gtm_acquisition_cost c
          LEFT JOIN org p ON p.id = c.partner_org_id
          ORDER BY c.period_month DESC, c.created_at DESC
        `),
          db.execute<RawChannelSpendRow>(sql`
          SELECT
            c.channel,
            COALESCE(SUM(c.amount_cents), 0)::bigint AS spend_cents
          FROM gtm_acquisition_cost c
          WHERE c.currency='EUR'
            AND c.period_month >= (date_trunc('month', ${nowIso}::timestamptz AT TIME ZONE 'UTC') - interval '11 months')::date
            AND c.period_month <= (${nowIso}::timestamptz AT TIME ZONE 'UTC')::date
          GROUP BY c.channel
        `),
          db.execute<RawChannelDealRow>(sql`
          -- Rank before filtering by month. A later plan cannot reacquire an existing
          -- customer. A win without an authoritative date never becomes a recent one.
          WITH plans AS (
            SELECT d.*,row_number() OVER (PARTITION BY org_id ORDER BY won_at NULLS FIRST,
              CASE WHEN motion='new_logo' THEN 0 ELSE 1 END,id) AS position
            FROM account_deal d
            WHERE kind='plan' AND (stage='won' OR won_at IS NOT NULL)
          )
          SELECT
            COALESCE(NULLIF(BTRIM(d.acquisition_channel),''),NULLIF(BTRIM(o.acquisition_channel),''),'unattributed') AS channel,
            COUNT(*) FILTER (WHERE d.motion = 'new_logo')::int AS new_logos,
            COUNT(*) FILTER (WHERE d.motion = 'expansion')::int AS expansion_deals,
            CASE WHEN count(d.new_arr_eur_cents)=count(*) THEN sum(d.new_arr_eur_cents)::bigint END AS new_arr_cents
          FROM plans d
          JOIN org o ON o.id=d.org_id AND o.deleted_at IS NULL
          WHERE d.stage='won' AND (d.motion='expansion' OR (d.motion='new_logo' AND d.position=1))
            AND d.won_at >= ((date_trunc('month', ${nowIso}::timestamptz AT TIME ZONE 'UTC') - interval '11 months') AT TIME ZONE 'UTC')
            AND d.won_at <= ${nowIso}::timestamptz
          GROUP BY 1
        `),
        ]);

      const clusters: GtmClusterRow[] = [...rawClusters].map((r) => {
        const wonPeers = Number(r.won_peers ?? 0);
        const warmWon = Number(r.warm_won_deals ?? 0);
        const warmDecided = Number(r.warm_decided_deals ?? 0);
        return {
          id: `${r.country_code ?? "unknown"}:${r.region}:${r.sector}`,
          country_code: r.country_code ?? null,
          region: r.region,
          sector: r.sector,
          won_peers: wonPeers,
          open_deals: Number(r.open_deals ?? 0),
          decided_deals: Number(r.decided_deals ?? 0),
          warm_win_rate_pct: warmDecided > 0 ? round1((warmWon / warmDecided) * 100) : null,
          active_bridges: Number(r.active_bridges ?? 0),
          status: computeClusterStatus(wonPeers),
        };
      });

      const relations = [...rawRelations].map(mapRelation);
      const costs = [...rawCosts].map(mapCost);

      const spendByChannel = new Map<string, number>();
      for (const r of rawSpend12m) {
        spendByChannel.set(r.channel, Number(r.spend_cents ?? 0));
      }
      const dealsByChannel = new Map<
        string,
        { new_logos: number; expansion_deals: number; new_arr_cents: number | null }
      >();
      for (const r of rawDeals12m) {
        dealsByChannel.set(r.channel, {
          new_logos: Number(r.new_logos ?? 0),
          expansion_deals: Number(r.expansion_deals ?? 0),
          new_arr_cents: r.new_arr_cents === null ? null : Number(r.new_arr_cents),
        });
      }

      const channels = new Set<string>([...spendByChannel.keys(), ...dealsByChannel.keys()]);
      const channelEconomics: GtmChannelEconomicsRow[] = [...channels]
        .map((channel) => {
          const spendCents = spendByChannel.get(channel) ?? 0;
          const d = dealsByChannel.get(channel) ?? {
            new_logos: 0,
            expansion_deals: 0,
            new_arr_cents: 0,
          };
          const spendEur = round2(spendCents / 100);
          const newArrEur = d.new_arr_cents === null ? null : round2(d.new_arr_cents / 100);
          return {
            channel,
            spend_eur: spendEur,
            new_logos: d.new_logos,
            expansion_deals: d.expansion_deals,
            new_arr_eur: newArrEur,
            cac_eur: d.new_logos > 0 ? round2(spendEur / d.new_logos) : null,
            payback_months: newArrEur === null ? null : computePaybackMonths(spendEur, newArrEur),
          };
        })
        .sort(
          (a, b) =>
            (b.new_arr_eur ?? -1) - (a.new_arr_eur ?? -1) ||
            b.spend_eur - a.spend_eur ||
            a.channel.localeCompare(b.channel),
        );

      const totalSpendCents = [...spendByChannel.values()].reduce((acc, n) => acc + n, 0);
      const totalNewArrCents = [...dealsByChannel.values()].reduce<number | null>(
        (acc, d) => (acc === null || d.new_arr_cents === null ? null : acc + d.new_arr_cents),
        0,
      );
      const newLogos12m = [...dealsByChannel.values()].reduce((acc, d) => acc + d.new_logos, 0);
      const totalAcquisitionSpendEur = round2(totalSpendCents / 100);
      const totalNewArrEur = totalNewArrCents === null ? null : round2(totalNewArrCents / 100);

      const kpis: GtmKpis = {
        tipping_clusters: clusters.filter((c) => c.status === "tipping").length,
        active_partner_hubs: partners.filter(
          (p) =>
            p.status === "active" &&
            (p.enablement_stage === "first_codelivery" ||
              p.enablement_stage === "repeatable" ||
              p.active_clients > 0),
        ).length,
        pipeline_media_assets: mediaAssets.filter(
          (a) =>
            a.editorial_stage === "idea" ||
            a.editorial_stage === "draft" ||
            a.editorial_stage === "review",
        ).length,
        blended_cac_eur: newLogos12m > 0 ? round2(totalAcquisitionSpendEur / newLogos12m) : null,
        payback_months:
          totalNewArrEur === null
            ? null
            : computePaybackMonths(totalAcquisitionSpendEur, totalNewArrEur),
        total_acquisition_spend_eur: totalAcquisitionSpendEur,
        new_logos_12m: newLogos12m,
      };

      return {
        kpis,
        clusters,
        relations,
        partners,
        media_assets: mediaAssets,
        channel_economics: channelEconomics,
        costs,
      };
    },

    async createRelation(input, nowIso) {
      const id = input.id ?? newId();
      const occurredAt = input.occurred_at ?? nowIso;
      const confidence = input.confidence ?? "verified";
      const provenance = input.provenance ?? "staff_logged";
      const createdByExpr = input.created_by
        ? sql`(SELECT id FROM app_user WHERE id = ${input.created_by}::uuid)`
        : sql`NULL`;

      await db.execute(sql`
        INSERT INTO org_relation (
          id,
          source_org_id,
          target_org_id,
          relation_kind,
          intermediary_mode,
          deal_id,
          occurred_at,
          confidence,
          provenance,
          notes,
          created_by,
          created_at,
          updated_at
        ) VALUES (
          ${id}::uuid,
          ${input.source_org_id}::uuid,
          ${input.target_org_id}::uuid,
          ${input.relation_kind},
          ${input.intermediary_mode ?? null},
          ${input.deal_id ?? null}::uuid,
          ${occurredAt}::timestamptz,
          ${confidence},
          ${provenance},
          ${input.notes ?? null},
          ${createdByExpr},
          ${nowIso}::timestamptz,
          ${nowIso}::timestamptz
        )
      `);

      const created = await loadRelationById(id);
      if (!created) throw new Error("org_relation insert returned no visible row");
      return created;
    },

    async deleteRelation(id) {
      const [row] = await db.execute<{ id: string }>(sql`
        DELETE FROM org_relation WHERE id = ${id}::uuid RETURNING id::text AS id
      `);
      return Boolean(row);
    },

    async createCost(input, nowIso) {
      const id = input.id ?? newId();
      const currency = input.currency ?? "EUR";
      const createdByExpr = input.created_by
        ? sql`(SELECT id FROM app_user WHERE id = ${input.created_by}::uuid)`
        : sql`NULL`;

      await db.execute(sql`
        INSERT INTO gtm_acquisition_cost (
          id,
          period_month,
          cost_category,
          channel,
          cluster,
          training_session_id,
          partner_org_id,
          amount_cents,
          currency,
          hours_spent,
          external_ref,
          notes,
          created_by,
          created_at,
          updated_at
        ) VALUES (
          ${id}::uuid,
          ${input.period_month}::date,
          ${input.cost_category},
          ${input.channel},
          ${input.cluster ?? null},
          ${input.training_session_id ?? null}::uuid,
          ${input.partner_org_id ?? null}::uuid,
          ${input.amount_cents}::bigint,
          ${currency},
          ${input.hours_spent ?? null}::real,
          ${input.external_ref ?? null},
          ${input.notes ?? null},
          ${createdByExpr},
          ${nowIso}::timestamptz,
          ${nowIso}::timestamptz
        )
      `);

      const created = await loadCostById(id);
      if (!created) throw new Error("gtm_acquisition_cost insert returned no visible row");
      return created;
    },

    async deleteCost(id) {
      const [row] = await db.execute<{ id: string }>(sql`
        DELETE FROM gtm_acquisition_cost WHERE id = ${id}::uuid RETURNING id::text AS id
      `);
      return Boolean(row);
    },

    async updatePartnerPlaybook(orgId, patch, nowIso) {
      const [updated] = await db.execute<{ org_id: string }>(sql`
        UPDATE partner_profile
        SET
          enablement_stage = COALESCE(${patch.enablement_stage ?? null}, enablement_stage),
          financing_model = COALESCE(${patch.financing_model ?? null}, financing_model),
          default_commission_bps = COALESCE(${patch.default_commission_bps ?? null}::integer, default_commission_bps),
          updated_at = ${nowIso}::timestamptz
        WHERE org_id = ${orgId}::uuid
        RETURNING org_id::text AS org_id
      `);
      if (!updated) return null;
      const rows = await loadPartners(nowIso, orgId);
      return rows[0] ?? null;
    },

    async updateResourceEditorial(id, patch, nowIso) {
      const hasExternalUrl = patch.external_url !== undefined;
      const [updated] = await db.execute<{ id: string }>(sql`
        UPDATE resource_item
        SET
          asset_kind = COALESCE(${patch.asset_kind ?? null}, asset_kind),
          editorial_stage = COALESCE(${patch.editorial_stage ?? null}, editorial_stage),
          external_url = CASE
            WHEN ${hasExternalUrl}::boolean THEN ${patch.external_url ?? null}
            ELSE external_url
          END,
          partner_kit_eligible = COALESCE(${patch.partner_kit_eligible ?? null}, partner_kit_eligible),
          updated_at = ${nowIso}::timestamptz
        WHERE id = ${id}::uuid
        RETURNING id::text AS id
      `);
      if (!updated) return null;
      const rows = await loadMediaAssets(id);
      return rows[0] ?? null;
    },
  };
}
