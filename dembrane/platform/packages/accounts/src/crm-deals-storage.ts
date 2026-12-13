import { BadRequestError, isUuid, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { sql } from "drizzle-orm";
import { type DealStage, dealStage } from "./deal-stage";
import { store } from "./storage";
import { billingComplete } from "./tasks";
import { iso } from "./views";

export const CRM_DEAL_KINDS = ["plan", "event", "partnership", "training", "consultancy"] as const;
export type CrmDealKind = (typeof CRM_DEAL_KINDS)[number];

export const CRM_DEAL_MOTIONS = ["new_logo", "expansion", "renewal"] as const;
export type CrmDealMotion = (typeof CRM_DEAL_MOTIONS)[number];

export const CRM_DEAL_STAGES = [
  "prospect",
  "qualified",
  "proposal",
  "negotiation",
  "parked",
  "won",
  "lost",
] as const;
export type CrmDealStage = (typeof CRM_DEAL_STAGES)[number];

/**
 * The stages that count as open pipeline. A parked deal is on hold, neither won nor lost:
 * it is in no open count and no open value.
 */
export const OPEN_CRM_DEAL_STAGES: ReadonlySet<string> = new Set([
  "prospect",
  "qualified",
  "proposal",
  "negotiation",
]);

/**
 * The timeline event written when a deal enters `won` here: created as won, or moved to won
 * from another stage. The automated "offer signed" email flow starts from this event and from
 * nothing else (triggerCandidates in staff/src/communications-storage.ts), so a deal row
 * written any other way (an import, a seed) or a later edit of a won deal starts no email.
 */
export const DEAL_WON_EVENT = "deal.won";

export interface CrmOrganisationRow {
  readonly id: string;
  readonly name: string;
  readonly stage: DealStage | null;
  readonly account_stage: string | null;
  readonly is_customer: boolean;
  readonly tier: string;
  readonly is_partner: boolean;
  readonly owner_user_id: string | null;
  readonly owner_name: string | null;
  readonly owner_email: string | null;
  readonly member_count: number;
  readonly members_count: number;
  readonly workspace_count: number;
  readonly workspaces_count: number;
  readonly open_deals_count: number;
  readonly has_open_deal: boolean;
  readonly open_deals_value_cents: number;
  readonly open_pipeline_cents: number;
  readonly signed_dpa: boolean;
  readonly dpa_signed: boolean;
  readonly has_shared_workspace: boolean;
  readonly shared_workspace_id: string | null;
  readonly billing_complete: boolean;
  readonly created_at: string | null;
  readonly updated_at: string | null;
}

export interface CrmDealRow {
  readonly won_at: string | null;
  readonly motion: CrmDealMotion;
  readonly new_arr_eur_cents: number | null;
  readonly id: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly name: string;
  readonly kind: CrmDealKind;
  readonly stage: CrmDealStage;
  readonly owner_user_id: string | null;
  readonly owner_name: string | null;
  readonly owner_email: string | null;
  readonly expected_value_cents: number | null;
  readonly expected_close_date: string | null;
  readonly partner_org_id: string | null;
  readonly partner_org_name: string | null;
  readonly lost_reason: string | null;
  readonly notes: string | null;
  readonly offers_count: number;
  readonly quotes_count: number;
  readonly signed_offers_count: number;
  readonly documents_count: number;
  readonly dpa_signed: boolean;
  readonly billing_complete: boolean;
  readonly compliance_ready: boolean;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CrmQuoteRow {
  readonly id: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly deal_id: string | null;
  readonly deal_name: string | null;
  readonly kind: string;
  readonly title: string;
  readonly reference: string | null;
  readonly template: string | null;
  readonly version: number;
  readonly status: string;
  readonly requires_signature: boolean;
  readonly amount_cents: number | null;
  readonly total_cents: number | null;
  readonly subtotal_cents: number | null;
  readonly vat_cents: number | null;
  readonly currency: string | null;
  readonly signer_email: string | null;
  readonly signer_name: string | null;
  readonly valid_until: string | null;
  readonly sent_at: string | null;
  readonly signed_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CrmRoomItemRow {
  readonly id: string;
  readonly org_id: string;
  readonly deal_id: string | null;
  readonly kind: string;
  readonly title: string;
  readonly description: string | null;
  readonly target_id: string | null;
  readonly external_url: string | null;
  readonly visible_to_client: boolean;
  readonly pinned: boolean;
  readonly position: number;
  readonly view_count: number;
  readonly last_viewed_at: string | null;
  readonly last_viewed_by_email: string | null;
  readonly created_by: string | null;
  readonly created_at: string;
}

export interface CrmComplianceRecordRow {
  readonly id: string;
  readonly org_id: string;
  readonly framework: string;
  readonly status: string;
  readonly document_id: string | null;
  readonly external_url: string | null;
  readonly owner_email: string | null;
  readonly effective_at: string | null;
  readonly expires_at: string | null;
  readonly notes: string | null;
  readonly updated_by: string | null;
  readonly updated_at: string;
}

export interface CrmDealContactRow {
  readonly app_user_id: string | null;
  readonly room_person_id: string | null;
  readonly email: string | null;
  readonly name: string | null;
  readonly role: string | null;
  readonly labels: readonly string[];
  readonly other: string | null;
  readonly in_room: boolean;
  readonly room_access_granted_at: string | null;
  readonly source: "member" | "room" | "both";
}

export interface CrmDealComplianceGate {
  readonly ready: boolean;
  readonly dpa_signed: boolean;
  readonly billing_complete: boolean;
  readonly offer_signed: boolean;
  readonly missing: readonly string[];
}

export interface CrmDeal360 {
  readonly deal: CrmDealRow;
  readonly organisation: CrmOrganisationRow;
  readonly documents: readonly CrmQuoteRow[];
  readonly quotes: readonly CrmQuoteRow[];
  readonly unattached_documents: readonly CrmQuoteRow[];
  readonly room_items: readonly CrmRoomItemRow[];
  readonly compliance_records: readonly CrmComplianceRecordRow[];
  readonly compliance_gate: CrmDealComplianceGate;
  readonly contacts: readonly CrmDealContactRow[];
}

export interface ListCrmOrganisationsFilter {
  readonly q?: string;
  readonly stage?: string;
  readonly is_partner?: boolean;
}

export interface ListCrmDealsFilter {
  readonly org_id?: string;
  readonly stage?: CrmDealStage;
  readonly kind?: CrmDealKind;
  readonly partner_org_id?: string;
  readonly q?: string;
}

export interface CreateCrmDealInput {
  readonly motion?: CrmDealMotion;
  readonly new_arr_eur_cents?: number | null;
  readonly id: string;
  readonly org_id: string;
  readonly name: string;
  readonly kind: CrmDealKind;
  readonly stage: CrmDealStage;
  readonly owner_user_id: string | null;
  readonly expected_value_cents: number | null;
  readonly expected_close_date: string | null;
  readonly partner_org_id: string | null;
  readonly lost_reason: string | null;
  readonly notes: string | null;
  readonly nowIso: string;
  /** Who made the deal (for a staff key, its holder), for the timeline when it is made as won. */
  readonly actor_user_id?: string | null;
}

export interface UpdateCrmDealPatch {
  readonly motion?: CrmDealMotion;
  readonly new_arr_eur_cents?: number | null;
  readonly name?: string;
  readonly kind?: CrmDealKind;
  readonly stage?: CrmDealStage;
  readonly owner_user_id?: string | null;
  readonly expected_value_cents?: number | null;
  readonly expected_close_date?: string | null;
  readonly partner_org_id?: string | null;
  readonly lost_reason?: string | null;
  readonly notes?: string | null;
}

export interface ListCrmQuotesFilter {
  readonly org_id?: string;
  readonly deal_id?: string;
  readonly status?: string;
  readonly q?: string;
}

export type DocumentLookup = {
  readonly id: string;
  readonly org_id: string;
  readonly deal_id: string | null;
  readonly kind: string;
};

export interface CrmNoteRow {
  readonly id: string;
  readonly org_id: string;
  readonly deal_id: string | null;
  readonly deal_name: string | null;
  readonly body: string;
  readonly pinned: boolean;
  readonly author_user_id: string | null;
  readonly author_name: string | null;
  readonly author_email: string | null;
  readonly created_at: string;
}

export interface ListCrmOrgNotesFilter {
  readonly deal_id?: string;
}

export interface CreateCrmOrgNoteInput {
  readonly id: string;
  readonly org_id: string;
  readonly actor_user_id: string | null;
  readonly body: string;
  readonly deal_id: string | null;
  readonly pinned: boolean;
  readonly nowIso: string;
}

export interface CrmDealsStorage {
  orgExists(orgId: string): Promise<boolean>;
  userExists(userId: string): Promise<boolean>;
  listOrganisations(filter?: ListCrmOrganisationsFilter): Promise<CrmOrganisationRow[]>;
  getOrganisation(orgId: string): Promise<CrmOrganisationRow | null>;
  listDeals(filter?: ListCrmDealsFilter): Promise<CrmDealRow[]>;
  getDeal(dealId: string): Promise<CrmDealRow | null>;
  createDeal(input: CreateCrmDealInput): Promise<CrmDealRow>;
  /** `actorUserId`: who changed it, for the timeline when the change wins the deal. */
  updateDeal(
    dealId: string,
    patch: UpdateCrmDealPatch,
    nowIso: string,
    actorUserId?: string | null,
  ): Promise<CrmDealRow | null>;
  deleteDeal(dealId: string): Promise<boolean>;
  getDeal360(dealId: string): Promise<CrmDeal360 | null>;
  getDocumentLookup(docId: string): Promise<DocumentLookup | null>;
  attachDocumentToDeal(
    docId: string,
    dealId: string | null,
    nowIso: string,
    expected: { orgId: string; dealId: string | null },
  ): Promise<CrmQuoteRow | null>;
  listQuotes(filter?: ListCrmQuotesFilter): Promise<CrmQuoteRow[]>;
  listOrgNotes(orgId: string, filter?: ListCrmOrgNotesFilter): Promise<CrmNoteRow[]>;
  createOrgNote(input: CreateCrmOrgNoteInput): Promise<CrmNoteRow>;
}

export function escapeIlike(raw: string): string {
  const escaped = raw.trim().replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
  return `%${escaped}%`;
}

export function computeComplianceGate(facts: {
  readonly dpaSigned: boolean;
  readonly billingComplete: boolean;
  readonly signedOffersCount: number;
}): CrmDealComplianceGate {
  const offerSigned = facts.signedOffersCount > 0;
  const missing: string[] = [];
  if (!offerSigned) missing.push("signed_offer");
  if (!facts.dpaSigned) missing.push("signed_dpa");
  if (!facts.billingComplete) missing.push("billing_details");
  return {
    ready: missing.length === 0,
    dpa_signed: facts.dpaSigned,
    billing_complete: facts.billingComplete,
    offer_signed: offerSigned,
    missing,
  };
}

export interface RawMemberContactInput {
  readonly app_user_id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly role: string;
}

export interface RawRoomPersonContactInput {
  readonly id: string;
  readonly app_user_id: string | null;
  readonly email: string;
  readonly name: string;
  readonly labels: readonly string[];
  readonly other: string | null;
  readonly access_granted_at: Date | string | null;
}

const ROOM_ROLES: ReadonlySet<string> = new Set(["owner", "admin", "billing"]);

/**
 * Merges live `org_membership` contacts and `account_room_person` rows for one organisation,
 * deduplicating by `app_user_id` or lowercased email while preserving both org role and room
 * stakeholder labels.
 */
export function mergeDealContacts(
  members: readonly RawMemberContactInput[],
  roomPeople: readonly RawRoomPersonContactInput[],
): CrmDealContactRow[] {
  const byAppUser = new Map<string, number>();
  const byEmail = new Map<string, number>();
  const merged: CrmDealContactRow[] = [];

  for (const m of members) {
    const emailNorm = m.email ? m.email.trim().toLowerCase() : null;
    const idx = merged.length;
    merged.push({
      app_user_id: m.app_user_id,
      room_person_id: null,
      email: emailNorm,
      name: m.name ?? null,
      role: m.role,
      labels: [],
      other: null,
      in_room: ROOM_ROLES.has(m.role),
      room_access_granted_at: null,
      source: "member",
    });
    byAppUser.set(m.app_user_id, idx);
    if (emailNorm) byEmail.set(emailNorm, idx);
  }

  for (const rp of roomPeople) {
    const emailNorm = rp.email.trim().toLowerCase();
    const existingIdx =
      (rp.app_user_id ? byAppUser.get(rp.app_user_id) : undefined) ?? byEmail.get(emailNorm);
    const grantedIso = iso(rp.access_granted_at);

    if (existingIdx !== undefined) {
      const prev = merged[existingIdx];
      if (prev) {
        merged[existingIdx] = {
          app_user_id: prev.app_user_id ?? rp.app_user_id,
          room_person_id: rp.id,
          email: prev.email ?? emailNorm,
          name: prev.name || rp.name,
          role: prev.role,
          labels: [...rp.labels],
          other: rp.other ?? null,
          in_room: prev.in_room || grantedIso !== null,
          room_access_granted_at: grantedIso,
          source: "both",
        };
      }
      continue;
    }

    const idx = merged.length;
    merged.push({
      app_user_id: rp.app_user_id ?? null,
      room_person_id: rp.id,
      email: emailNorm,
      name: rp.name,
      role: null,
      labels: [...rp.labels],
      other: rp.other ?? null,
      in_room: grantedIso !== null,
      room_access_granted_at: grantedIso,
      source: "room",
    });
    if (rp.app_user_id) byAppUser.set(rp.app_user_id, idx);
    byEmail.set(emailNorm, idx);
  }

  return merged;
}

type RawOrgRow = {
  id: string;
  name: string;
  account_stage: string | null;
  is_partner: boolean;
  tier: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  member_count: number | string;
  workspace_count: number | string;
  open_deals_count: number | string;
  open_deals_value_cents: number | string;
  signed_dpa: boolean;
  shared_workspace_id: string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
};

type RawDealRow = {
  won_at: Date | string | null;
  motion: CrmDealMotion;
  new_arr_eur_cents: number | null;
  id: string;
  org_id: string;
  org_name: string;
  name: string;
  kind: string;
  stage: string;
  owner_user_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  expected_value_cents: number | string | null;
  expected_close_date: string | null;
  partner_org_id: string | null;
  partner_org_name: string | null;
  lost_reason: string | null;
  notes: string | null;
  offers_count: number | string;
  signed_offers_count: number | string;
  documents_count: number | string;
  dpa_signed: boolean;
  created_at: Date | string;
  updated_at: Date | string;
};

type RawQuoteRow = {
  id: string;
  org_id: string;
  org_name: string;
  deal_id: string | null;
  deal_name: string | null;
  kind: string;
  title: string;
  reference: string | null;
  template: string | null;
  version: number | string;
  status: string;
  requires_signature: boolean;
  total_cents: number | string | null;
  subtotal_cents: number | string | null;
  vat_cents: number | string | null;
  currency: string | null;
  signer_email: string | null;
  signer_name: string | null;
  valid_until: string | null;
  sent_at: Date | string | null;
  signed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type RawRoomItemRow = {
  id: string;
  org_id: string;
  deal_id: string | null;
  kind: string;
  title: string;
  description: string | null;
  target_id: string | null;
  external_url: string | null;
  visible_to_client: boolean;
  pinned: boolean;
  position: number | string;
  view_count: number | string;
  last_viewed_at: Date | string | null;
  last_viewed_by_email: string | null;
  created_by: string | null;
  created_at: Date | string;
};

type RawComplianceRow = {
  id: string;
  org_id: string;
  framework: string;
  status: string;
  document_id: string | null;
  external_url: string | null;
  owner_email: string | null;
  effective_at: Date | string | null;
  expires_at: Date | string | null;
  notes: string | null;
  updated_by: string | null;
  updated_at: Date | string;
};

const toIntOrNull = (v: number | string | null | undefined): number | null =>
  v === null || v === undefined ? null : Number(v);

const toIsoNonNull = (v: Date | string): string =>
  (v instanceof Date ? v : new Date(v)).toISOString();

function mapQuoteRow(r: RawQuoteRow): CrmQuoteRow {
  const total = toIntOrNull(r.total_cents);
  return {
    id: r.id,
    org_id: r.org_id,
    org_name: r.org_name,
    deal_id: r.deal_id ?? null,
    deal_name: r.deal_name ?? null,
    kind: r.kind,
    title: r.title,
    reference: r.reference ?? null,
    template: r.template ?? null,
    version: Number(r.version),
    status: r.status,
    requires_signature: Boolean(r.requires_signature),
    amount_cents: total,
    total_cents: total,
    subtotal_cents: toIntOrNull(r.subtotal_cents),
    vat_cents: toIntOrNull(r.vat_cents),
    currency: r.currency ?? null,
    signer_email: r.signer_email ?? null,
    signer_name: r.signer_name ?? null,
    valid_until: r.valid_until ?? null,
    sent_at: iso(r.sent_at),
    signed_at: iso(r.signed_at),
    created_at: toIsoNonNull(r.created_at),
    updated_at: toIsoNonNull(r.updated_at),
  };
}

function mapRoomItemRow(r: RawRoomItemRow): CrmRoomItemRow {
  return {
    id: r.id,
    org_id: r.org_id,
    deal_id: r.deal_id ?? null,
    kind: r.kind,
    title: r.title,
    description: r.description ?? null,
    target_id: r.target_id ?? null,
    external_url: r.external_url ?? null,
    visible_to_client: Boolean(r.visible_to_client),
    pinned: Boolean(r.pinned),
    position: Number(r.position),
    view_count: Number(r.view_count),
    last_viewed_at: iso(r.last_viewed_at),
    last_viewed_by_email: r.last_viewed_by_email ?? null,
    created_by: r.created_by ?? null,
    created_at: toIsoNonNull(r.created_at),
  };
}

function mapComplianceRow(r: RawComplianceRow): CrmComplianceRecordRow {
  return {
    id: r.id,
    org_id: r.org_id,
    framework: r.framework,
    status: r.status,
    document_id: r.document_id ?? null,
    external_url: r.external_url ?? null,
    owner_email: r.owner_email ?? null,
    effective_at: iso(r.effective_at),
    expires_at: iso(r.expires_at),
    notes: r.notes ?? null,
    updated_by: r.updated_by ?? null,
    updated_at: toIsoNonNull(r.updated_at),
  };
}

/**
 * Whether an organisation has a signed DPA (`account_document` with `kind = 'dpa'` and
 * `status = 'signed'`) or an active `dpa` row in `account_compliance_record`.
 */
const ORG_SIGNED_DPA_SQL = (orgIdExpr: ReturnType<typeof sql>) => sql`
  (
    EXISTS (
      SELECT 1 FROM account_document dpa_doc
      WHERE dpa_doc.org_id = ${orgIdExpr}
        AND dpa_doc.kind = 'dpa'
        AND dpa_doc.status = 'signed'
    )
    OR EXISTS (
      SELECT 1 FROM account_compliance_record cr
      WHERE cr.org_id = ${orgIdExpr}
        AND lower(cr.framework) = 'dpa'
        AND cr.status = 'active'
    )
  )
`;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The open stages as a SQL list, so the queries and OPEN_CRM_DEAL_STAGES cannot disagree. */
const OPEN_STAGES_SQL = sql.join(
  [...OPEN_CRM_DEAL_STAGES].map((stage) => sql`${stage}`),
  sql`, `,
);

/**
 * Notes on the timeline that a deal was won (DEAL_WON_EVENT), in the transaction that won it.
 * `from` is the stage it left, null when it was made as won. The organisation and the id are
 * read from the deal's own row, so the event names the deal as the database holds it. An
 * actor that is no user id (a key with no person behind it) is left out, never refused:
 * who is unknown must not stop a deal from being won.
 */
async function recordDealWon(
  tx: Tx,
  e: {
    readonly dealId: string;
    readonly from: string | null;
    readonly actorUserId: string | null;
    readonly nowIso: string;
  },
): Promise<void> {
  // Lock the organisation too. Two different plan deals can be won together,
  // but only the first one can acquire a new customer.
  await tx.execute(
    sql`SELECT id FROM org WHERE id=(SELECT org_id FROM account_deal WHERE id=${e.dealId}::uuid) FOR NO KEY UPDATE`,
  );
  await tx.execute(sql`
    UPDATE account_deal d SET won_at=${e.nowIso}::timestamptz,
      motion=CASE WHEN d.kind='plan' AND d.motion='new_logo' AND EXISTS (
        SELECT 1 FROM account_deal other WHERE other.org_id=d.org_id AND other.id<>d.id
          AND other.kind='plan' AND (other.stage='won' OR other.won_at IS NOT NULL)
      ) THEN 'expansion' ELSE d.motion END
    WHERE d.id=${e.dealId}::uuid AND d.won_at IS NULL`);
  await tx.execute(sql`
    INSERT INTO account_event (
      id, org_id, actor_kind, actor_user_id, type, subject_type, subject_id, detail, created_at
    )
    SELECT
      ${newId()}::uuid,
      d.org_id,
      'staff',
      ${e.actorUserId && isUuid(e.actorUserId) ? sql`${e.actorUserId}::uuid` : sql`NULL`},
      ${DEAL_WON_EVENT},
      'deal',
      d.id::text,
      ${JSON.stringify({ from: e.from })}::json,
      ${e.nowIso}::timestamptz
    FROM account_deal d
    WHERE d.id = ${e.dealId}::uuid
  `);
}

function validateRevenue(
  kind: CrmDealKind,
  motion: CrmDealMotion,
  value: number | null | undefined,
) {
  if (value != null && (kind !== "plan" || motion === "renewal"))
    throw new BadRequestError("request.invalid", {
      message: "Only new and expanded plans can add recurring revenue.",
    });
}

export function crmDealsStorage(db: Db): CrmDealsStorage {
  async function queryOrganisations(
    clauses: ReturnType<typeof sql>[],
  ): Promise<CrmOrganisationRow[]> {
    const rows = await db.execute<RawOrgRow>(sql`
      SELECT
        o.id,
        o.name,
        o.account_stage,
        o.is_partner,
        ba.tier,
        ba.account_manager_id AS owner_user_id,
        coalesce(owner_u.display_name, owner_au.name) AS owner_name,
        coalesce(owner_au.email, owner_u.email) AS owner_email,
        (
          SELECT count(*)::int FROM org_membership m
          WHERE m.org_id = o.id AND m.deleted_at IS NULL
        ) AS member_count,
        (
          SELECT count(*)::int FROM workspace w
          WHERE w.org_id = o.id AND w.deleted_at IS NULL
        ) AS workspace_count,
        (
          SELECT count(*)::int FROM account_deal ad
          WHERE ad.org_id = o.id AND ad.stage IN (${OPEN_STAGES_SQL})
        ) AS open_deals_count,
        (
          SELECT coalesce(sum(coalesce(ad.expected_value_cents, 0)), 0)::bigint
          FROM account_deal ad
          WHERE ad.org_id = o.id AND ad.stage IN (${OPEN_STAGES_SQL})
        ) AS open_deals_value_cents,
        ${ORG_SIGNED_DPA_SQL(sql`o.id`)} AS signed_dpa,
        sw_ws.id AS shared_workspace_id,
        o.created_at,
        o.updated_at
      FROM org o
      LEFT JOIN LATERAL (
        SELECT b.tier, b.account_manager_id
        FROM billing_account b
        WHERE b.org_id = o.id AND b.deleted_at IS NULL
        ORDER BY b.created_at ASC
        LIMIT 1
      ) ba ON TRUE
      LEFT JOIN app_user owner_u ON owner_u.id = ba.account_manager_id
      LEFT JOIN auth_user owner_au ON owner_au.id = owner_u.directus_user_id
      LEFT JOIN account_shared_workspace sw ON sw.org_id = o.id
      LEFT JOIN workspace sw_ws ON sw_ws.id = sw.workspace_id AND sw_ws.deleted_at IS NULL
      WHERE ${sql.join(clauses, sql` AND `)}
      ORDER BY o.created_at DESC, o.id DESC
    `);

    if (!rows.length) return [];

    const facts = await store.stageFacts(
      db,
      rows.map((r) => r.id),
    );

    return rows.map((r) => {
      const billing = facts.billing.find((b) => b.org_id === r.id) ?? null;
      const savedAt = facts.billingSaved.find((b) => b.orgId === r.id)?.at ?? null;
      const isComplete = billingComplete(billing);
      const computedStage = dealStage({
        isAccount: r.account_stage !== null,
        documents: facts.documents.filter((d) => d.orgId === r.id),
        billingComplete: isComplete,
        billingAt: savedAt ?? billing?.updated_at ?? null,
      });
      const memberCount = Number(r.member_count);
      const workspaceCount = Number(r.workspace_count);
      const openDealsCount = Number(r.open_deals_count);
      const openDealsValueCents = Number(r.open_deals_value_cents);
      const signedDpa = Boolean(r.signed_dpa);
      const sharedWorkspaceId = r.shared_workspace_id ?? null;

      return {
        id: r.id,
        name: r.name,
        stage: computedStage,
        account_stage: r.account_stage ?? null,
        is_customer: r.account_stage === "customer",
        tier: r.tier ?? "free",
        is_partner: Boolean(r.is_partner),
        owner_user_id: r.owner_user_id ?? null,
        owner_name: r.owner_name ?? null,
        owner_email: r.owner_email ?? null,
        member_count: memberCount,
        members_count: memberCount,
        workspace_count: workspaceCount,
        workspaces_count: workspaceCount,
        open_deals_count: openDealsCount,
        has_open_deal: openDealsCount > 0,
        open_deals_value_cents: openDealsValueCents,
        open_pipeline_cents: openDealsValueCents,
        signed_dpa: signedDpa,
        dpa_signed: signedDpa,
        has_shared_workspace: sharedWorkspaceId !== null,
        shared_workspace_id: sharedWorkspaceId,
        billing_complete: isComplete,
        created_at: iso(r.created_at),
        updated_at: iso(r.updated_at),
      };
    });
  }

  async function queryDeals(clauses: ReturnType<typeof sql>[]): Promise<CrmDealRow[]> {
    const rows = await db.execute<RawDealRow>(sql`
      SELECT
        d.id,
        d.org_id,
        o.name AS org_name,
        d.name,
        d.kind,
        d.stage,d.won_at,d.motion,d.new_arr_eur_cents,
        d.owner_user_id,
        owner_info.owner_name,
        owner_info.owner_email,
        d.expected_value_cents,
        d.expected_close_date,
        d.partner_org_id,
        po.name AS partner_org_name,
        d.lost_reason,
        d.notes,
        (
          SELECT count(*)::int FROM account_document doc
          WHERE doc.deal_id = d.id AND doc.kind = 'offer'
        ) AS offers_count,
        (
          SELECT count(*)::int FROM account_document doc
          WHERE doc.deal_id = d.id AND doc.kind = 'offer' AND doc.status = 'signed'
        ) AS signed_offers_count,
        (
          SELECT count(*)::int FROM account_document doc
          WHERE doc.deal_id = d.id
        ) AS documents_count,
        ${ORG_SIGNED_DPA_SQL(sql`d.org_id`)} AS dpa_signed,
        d.created_at,
        d.updated_at
      FROM account_deal d
      INNER JOIN org o ON o.id = d.org_id AND o.deleted_at IS NULL
      LEFT JOIN org po ON po.id = d.partner_org_id AND po.deleted_at IS NULL
      LEFT JOIN LATERAL (
        SELECT
          coalesce(u.display_name, au.name) AS owner_name,
          coalesce(au.email, u.email) AS owner_email
        FROM (SELECT 1) seed
        LEFT JOIN app_user u
          ON d.owner_user_id IS NOT NULL
         AND (u.id = d.owner_user_id OR u.directus_user_id = d.owner_user_id)
        LEFT JOIN auth_user au
          ON d.owner_user_id IS NOT NULL
         AND au.id = coalesce(u.directus_user_id, d.owner_user_id)
        LIMIT 1
      ) owner_info ON TRUE
      WHERE ${sql.join(clauses, sql` AND `)}
      ORDER BY d.updated_at DESC, d.created_at DESC, d.id DESC
    `);

    if (!rows.length) return [];

    const orgIds = [...new Set(rows.map((r) => r.org_id))];
    const facts = await store.stageFacts(db, orgIds);

    return rows.map((r) => {
      const billing = facts.billing.find((b) => b.org_id === r.org_id) ?? null;
      const isBillingComplete = billingComplete(billing);
      const offersCount = Number(r.offers_count);
      const signedOffersCount = Number(r.signed_offers_count);
      const dpaSigned = Boolean(r.dpa_signed);

      return {
        id: r.id,
        org_id: r.org_id,
        org_name: r.org_name,
        name: r.name,
        kind: r.kind as CrmDealKind,
        stage: r.stage as CrmDealStage,
        won_at: r.won_at ? toIsoNonNull(r.won_at) : null,
        motion: r.motion,
        new_arr_eur_cents: toIntOrNull(r.new_arr_eur_cents),
        owner_user_id: r.owner_user_id ?? null,
        owner_name: r.owner_name ?? null,
        owner_email: r.owner_email ?? null,
        expected_value_cents: toIntOrNull(r.expected_value_cents),
        expected_close_date: r.expected_close_date ?? null,
        partner_org_id: r.partner_org_id ?? null,
        partner_org_name: r.partner_org_name ?? null,
        lost_reason: r.lost_reason ?? null,
        notes: r.notes ?? null,
        offers_count: offersCount,
        quotes_count: offersCount,
        signed_offers_count: signedOffersCount,
        documents_count: Number(r.documents_count),
        dpa_signed: dpaSigned,
        billing_complete: isBillingComplete,
        compliance_ready: dpaSigned && isBillingComplete && signedOffersCount > 0,
        created_at: toIsoNonNull(r.created_at),
        updated_at: toIsoNonNull(r.updated_at),
      };
    });
  }

  async function queryDocuments(clauses: ReturnType<typeof sql>[]): Promise<CrmQuoteRow[]> {
    const rows = await db.execute<RawQuoteRow>(sql`
      SELECT
        doc.id,
        doc.org_id,
        o.name AS org_name,
        doc.deal_id,
        ad.name AS deal_name,
        doc.kind,
        doc.title,
        doc.reference,
        doc.template,
        doc.version,
        doc.status,
        doc.requires_signature,
        doc.total_cents,
        doc.subtotal_cents,
        doc.vat_cents,
        doc.currency,
        coalesce(sig.email, doc.signer_email) AS signer_email,
        coalesce(sig.typed_name, doc.signer_name) AS signer_name,
        doc.valid_until,
        doc.sent_at,
        coalesce(doc.signed_at, sig.signed_at) AS signed_at,
        doc.created_at,
        doc.updated_at
      FROM account_document doc
      INNER JOIN org o ON o.id = doc.org_id AND o.deleted_at IS NULL
      LEFT JOIN account_deal ad ON ad.id = doc.deal_id
      LEFT JOIN account_signature sig
        ON sig.document_id = doc.id AND sig.slot = 'customer'
      WHERE ${sql.join(clauses, sql` AND `)}
      ORDER BY doc.created_at DESC, doc.id DESC
    `);
    return rows.map(mapQuoteRow);
  }

  return {
    async orgExists(orgId) {
      const [row] = await db.execute<{ id: string }>(sql`
        SELECT id FROM org WHERE id = ${orgId}::uuid AND deleted_at IS NULL LIMIT 1
      `);
      return Boolean(row);
    },

    async userExists(userId) {
      const [row] = await db.execute<{ id: string }>(sql`
        SELECT id FROM app_user WHERE id = ${userId}::uuid LIMIT 1
      `);
      return Boolean(row);
    },

    async listOrganisations(filter = {}) {
      const clauses = [sql`o.deleted_at IS NULL`];
      if (filter.is_partner !== undefined) {
        clauses.push(sql`o.is_partner = ${filter.is_partner}`);
      }
      if (filter.q?.trim()) {
        const pattern = escapeIlike(filter.q);
        clauses.push(sql`(
          o.name ILIKE ${pattern}
          OR EXISTS (
            SELECT 1 FROM org_membership m
            INNER JOIN app_user u ON u.id = m.user_id
            LEFT JOIN auth_user au ON au.id = u.directus_user_id
            WHERE m.org_id = o.id
              AND m.deleted_at IS NULL
              AND (u.email ILIKE ${pattern} OR au.email ILIKE ${pattern})
          )
        )`);
      }

      const list = await queryOrganisations(clauses);
      if (!filter.stage) return list;
      return list.filter((row) => row.stage === filter.stage || row.account_stage === filter.stage);
    },

    async getOrganisation(orgId) {
      const [row] = await queryOrganisations([
        sql`o.deleted_at IS NULL`,
        sql`o.id = ${orgId}::uuid`,
      ]);
      return row ?? null;
    },

    async listDeals(filter = {}) {
      const clauses = [sql`TRUE`];
      if (filter.org_id) clauses.push(sql`d.org_id = ${filter.org_id}::uuid`);
      if (filter.stage) clauses.push(sql`d.stage = ${filter.stage}`);
      if (filter.kind) clauses.push(sql`d.kind = ${filter.kind}`);
      if (filter.partner_org_id) {
        clauses.push(sql`d.partner_org_id = ${filter.partner_org_id}::uuid`);
      }
      if (filter.q?.trim()) {
        const pattern = escapeIlike(filter.q);
        clauses.push(sql`(d.name ILIKE ${pattern} OR o.name ILIKE ${pattern})`);
      }
      return queryDeals(clauses);
    },

    async getDeal(dealId) {
      const [row] = await queryDeals([sql`d.id = ${dealId}::uuid`]);
      return row ?? null;
    },

    async createDeal(input) {
      validateRevenue(input.kind, input.motion ?? "new_logo", input.new_arr_eur_cents);
      await db.transaction(async (tx) => {
        await tx.execute(sql`
          INSERT INTO account_deal (
            id, org_id, name, kind, stage,motion,new_arr_eur_cents, owner_user_id,
            expected_value_cents, expected_close_date, partner_org_id,
            lost_reason, notes, created_at, updated_at
          )
          VALUES (
            ${input.id}::uuid,
            ${input.org_id}::uuid,
            ${input.name},
            ${input.kind},
            ${input.stage},
            ${input.motion ?? "new_logo"},
            ${input.new_arr_eur_cents ?? null},
            ${input.owner_user_id ? sql`${input.owner_user_id}::uuid` : sql`NULL`},
            ${input.expected_value_cents},
            ${input.expected_close_date},
            ${input.partner_org_id ? sql`${input.partner_org_id}::uuid` : sql`NULL`},
            ${input.lost_reason},
            ${input.notes},
            ${input.nowIso}::timestamptz,
            ${input.nowIso}::timestamptz
          )
        `);
        if (input.stage === "won")
          await recordDealWon(tx, {
            dealId: input.id,
            from: null,
            actorUserId: input.actor_user_id ?? null,
            nowIso: input.nowIso,
          });
      });
      const created = await this.getDeal(input.id);
      if (!created) throw new Error("account_deal insert returned no visible row");
      return created;
    },

    async updateDeal(dealId, patch, nowIso, actorUserId = null) {
      const sets = [sql`updated_at = ${nowIso}::timestamptz`];
      if (patch.name !== undefined) sets.push(sql`name = ${patch.name}`);
      if (patch.kind !== undefined) sets.push(sql`kind = ${patch.kind}`);
      if (patch.stage !== undefined) sets.push(sql`stage = ${patch.stage}`);
      if (patch.owner_user_id !== undefined) {
        sets.push(
          sql`owner_user_id = ${patch.owner_user_id ? sql`${patch.owner_user_id}::uuid` : sql`NULL`}`,
        );
      }
      if (patch.expected_value_cents !== undefined) {
        sets.push(sql`expected_value_cents = ${patch.expected_value_cents}`);
      }
      if (patch.expected_close_date !== undefined) {
        sets.push(sql`expected_close_date = ${patch.expected_close_date}`);
      }
      if (patch.partner_org_id !== undefined) {
        sets.push(
          sql`partner_org_id = ${patch.partner_org_id ? sql`${patch.partner_org_id}::uuid` : sql`NULL`}`,
        );
      }
      if (patch.lost_reason !== undefined) sets.push(sql`lost_reason = ${patch.lost_reason}`);
      if (patch.notes !== undefined) sets.push(sql`notes = ${patch.notes}`);

      const updated = await db.transaction(async (tx) => {
        // Held until the change is written: of two moves to won at once, the second finds
        // the deal won already and notes nothing.
        const [before] = await tx.execute<{
          stage: string;
          kind: CrmDealKind;
          motion: CrmDealMotion;
        }>(sql`
          SELECT stage,kind,motion FROM account_deal WHERE id = ${dealId}::uuid FOR UPDATE
        `);
        if (!before) return false;
        const kind = patch.kind ?? before.kind,
          motion = patch.motion ?? before.motion;
        validateRevenue(kind, motion, patch.new_arr_eur_cents);
        if (patch.motion !== undefined) sets.push(sql`motion=${patch.motion}`);
        if (kind !== "plan" || motion === "renewal") sets.push(sql`new_arr_eur_cents=null`);
        else if (patch.new_arr_eur_cents !== undefined)
          sets.push(sql`new_arr_eur_cents=${patch.new_arr_eur_cents}`);
        await tx.execute(sql`
          UPDATE account_deal
          SET ${sql.join(sets, sql`, `)}
          WHERE id = ${dealId}::uuid
        `);
        // A change to a deal that was won already (its name, its value, "won" again) wins nothing.
        if (patch.stage === "won" && before.stage !== "won")
          await recordDealWon(tx, { dealId, from: before.stage, actorUserId, nowIso });
        return true;
      });
      if (!updated) return null;
      return this.getDeal(dealId);
    },

    async deleteDeal(dealId) {
      const deleted = await db.execute<{ id: string }>(sql`
        DELETE FROM account_deal
        WHERE id = ${dealId}::uuid
        RETURNING id
      `);
      return deleted.length > 0;
    },

    async getDeal360(dealId) {
      const deal = await this.getDeal(dealId);
      if (!deal) return null;

      const [organisation, orgDocs, roomItemsRaw, complianceRaw, membersRaw, roomPeopleRaw] =
        await Promise.all([
          this.getOrganisation(deal.org_id),
          queryDocuments([sql`doc.org_id = ${deal.org_id}::uuid`]),
          db.execute<RawRoomItemRow>(sql`
          SELECT
            id, org_id, deal_id, kind, title, description, target_id, external_url,
            visible_to_client, pinned, position, view_count, last_viewed_at,
            last_viewed_by_email, created_by, created_at
          FROM account_room_item
          WHERE org_id = ${deal.org_id}::uuid
            AND (deal_id = ${deal.id}::uuid OR deal_id IS NULL)
          ORDER BY pinned DESC, position ASC, created_at ASC, id ASC
        `),
          db.execute<RawComplianceRow>(sql`
          SELECT
            id, org_id, framework, status, document_id, external_url,
            owner_email, effective_at, expires_at, notes, updated_by, updated_at
          FROM account_compliance_record
          WHERE org_id = ${deal.org_id}::uuid
          ORDER BY framework ASC, updated_at DESC
        `),
          store.members(db, deal.org_id),
          store.roomPeople(db, deal.org_id),
        ]);

      if (!organisation) return null;

      const documents = orgDocs.filter((d) => d.deal_id === deal.id || d.kind === "dpa");
      const quotes = documents.filter((d) => d.kind === "offer");
      const unattachedDocuments = orgDocs.filter((d) => d.deal_id === null && d.kind !== "dpa");

      const contacts = mergeDealContacts(
        membersRaw.map((m) => ({
          app_user_id: m.appUserId,
          email: m.email,
          name: m.name,
          role: m.role,
        })),
        roomPeopleRaw.map((rp) => ({
          id: rp.row.id,
          app_user_id: rp.row.appUserId,
          email: rp.row.email,
          name: rp.row.name,
          labels: rp.row.labels,
          other: rp.row.other,
          access_granted_at: rp.row.accessGrantedAt,
        })),
      );

      return {
        deal,
        organisation,
        documents,
        quotes,
        unattached_documents: unattachedDocuments,
        room_items: roomItemsRaw.map(mapRoomItemRow),
        compliance_records: complianceRaw.map(mapComplianceRow),
        compliance_gate: computeComplianceGate({
          dpaSigned: deal.dpa_signed,
          billingComplete: deal.billing_complete,
          signedOffersCount: deal.signed_offers_count,
        }),
        contacts,
      };
    },

    async getDocumentLookup(docId) {
      const [row] = await db.execute<DocumentLookup>(sql`
        SELECT doc.id, doc.org_id, doc.deal_id, doc.kind
        FROM account_document doc
        INNER JOIN org o ON o.id = doc.org_id AND o.deleted_at IS NULL
        WHERE doc.id = ${docId}::uuid
        LIMIT 1
      `);
      return row ?? null;
    },

    async attachDocumentToDeal(docId, dealId, nowIso, expected) {
      const updated = await db.execute<{ id: string }>(sql`
        UPDATE account_document
        SET deal_id = ${dealId ? sql`${dealId}::uuid` : sql`NULL`},
            updated_at = ${nowIso}::timestamptz
        WHERE id = ${docId}::uuid
          AND org_id = ${expected.orgId}::uuid
          AND deal_id IS NOT DISTINCT FROM ${expected.dealId}::uuid
          AND (${dealId}::uuid IS NULL OR EXISTS (
            SELECT 1 FROM account_deal d
            WHERE d.id = ${dealId}::uuid AND d.org_id = account_document.org_id
          ))
        RETURNING id
      `);
      if (!updated.length) return null;
      const [docRow] = await queryDocuments([sql`doc.id = ${docId}::uuid`]);
      return docRow ?? null;
    },

    async listQuotes(filter = {}) {
      const clauses = [sql`doc.kind = 'offer'`];
      if (filter.org_id) clauses.push(sql`doc.org_id = ${filter.org_id}::uuid`);
      if (filter.deal_id) clauses.push(sql`doc.deal_id = ${filter.deal_id}::uuid`);
      if (filter.status) clauses.push(sql`doc.status = ${filter.status}`);
      if (filter.q?.trim()) {
        const pattern = escapeIlike(filter.q);
        clauses.push(sql`(
          doc.title ILIKE ${pattern}
          OR o.name ILIKE ${pattern}
          OR coalesce(doc.reference, '') ILIKE ${pattern}
          OR coalesce(sig.email, doc.signer_email, '') ILIKE ${pattern}
        )`);
      }
      return queryDocuments(clauses);
    },

    async listOrgNotes(orgId, filter = {}) {
      const clauses = [sql`e.org_id = ${orgId}::uuid`, sql`e.type = 'staff.note'`];
      if (filter.deal_id) {
        clauses.push(
          sql`(e.detail->>'deal_id' = ${filter.deal_id} OR (e.subject_type = 'deal' AND e.subject_id = ${filter.deal_id}))`,
        );
      }
      return queryOrgNotes(clauses);
    },

    async createOrgNote(input) {
      const detailJson = JSON.stringify({
        body: input.body,
        deal_id: input.deal_id,
        pinned: input.pinned,
      });
      await db.execute(sql`
        INSERT INTO account_event (
          id,
          org_id,
          actor_kind,
          actor_user_id,
          type,
          subject_type,
          subject_id,
          detail,
          created_at
        )
        VALUES (
          ${input.id}::uuid,
          ${input.org_id}::uuid,
          'staff',
          ${input.actor_user_id ? sql`${input.actor_user_id}::uuid` : sql`NULL`},
          'staff.note',
          ${input.deal_id ? "deal" : null},
          ${input.deal_id},
          ${detailJson}::json,
          ${input.nowIso}::timestamptz
        )
      `);
      const [created] = await queryOrgNotes([sql`e.id = ${input.id}::uuid`]);
      if (created) return created;
      return {
        id: input.id,
        org_id: input.org_id,
        deal_id: input.deal_id,
        deal_name: null,
        body: input.body,
        pinned: input.pinned,
        author_user_id: input.actor_user_id,
        author_name: null,
        author_email: null,
        created_at: input.nowIso,
      };
    },
  };

  async function queryOrgNotes(clauses: ReturnType<typeof sql>[]): Promise<CrmNoteRow[]> {
    type RawNoteRow = {
      id: string;
      org_id: string;
      deal_id: string | null;
      deal_name: string | null;
      body: string;
      pinned: boolean;
      author_user_id: string | null;
      author_name: string | null;
      author_email: string | null;
      created_at: Date | string;
    };

    const rows = await db.execute<RawNoteRow>(sql`
      SELECT
        e.id,
        e.org_id,
        coalesce(
          e.detail->>'deal_id',
          CASE WHEN e.subject_type = 'deal' THEN e.subject_id ELSE NULL END
        ) AS deal_id,
        d.name AS deal_name,
        coalesce(e.detail->>'body', '') AS body,
        CASE
          WHEN lower(coalesce(e.detail->>'pinned', 'false')) = 'true' THEN TRUE
          ELSE FALSE
        END AS pinned,
        e.actor_user_id AS author_user_id,
        author_info.author_name,
        author_info.author_email,
        e.created_at
      FROM account_event e
      LEFT JOIN account_deal d
        ON d.org_id = e.org_id
       AND d.id::text = coalesce(
         e.detail->>'deal_id',
         CASE WHEN e.subject_type = 'deal' THEN e.subject_id ELSE NULL END
       )
      LEFT JOIN LATERAL (
        SELECT
          coalesce(u.display_name, au.name) AS author_name,
          coalesce(au.email, u.email) AS author_email
        FROM (SELECT 1) seed
        LEFT JOIN app_user u
          ON e.actor_user_id IS NOT NULL
         AND (u.id = e.actor_user_id OR u.directus_user_id = e.actor_user_id)
        LEFT JOIN auth_user au
          ON e.actor_user_id IS NOT NULL
         AND au.id = coalesce(u.directus_user_id, e.actor_user_id)
        LIMIT 1
      ) author_info ON TRUE
      WHERE ${sql.join(clauses, sql` AND `)}
      ORDER BY e.created_at DESC, e.id DESC
    `);

    return rows.map((r) => ({
      id: r.id,
      org_id: r.org_id,
      deal_id: r.deal_id ?? null,
      deal_name: r.deal_name ?? null,
      body: r.body ?? "",
      pinned: Boolean(r.pinned),
      author_user_id: r.author_user_id ?? null,
      author_name: r.author_name ?? null,
      author_email: r.author_email ?? null,
      created_at: toIsoNonNull(r.created_at),
    }));
  }
}
