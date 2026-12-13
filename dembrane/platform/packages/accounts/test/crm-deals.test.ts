import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { errorBody, newId, PlatformError } from "@dembrane/core";
import { createDb, type Db, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { createCrmDealsRoutes } from "../src/crm-deals-routes";
import {
  type CrmComplianceRecordRow,
  type CrmDealKind,
  type CrmDealRow,
  type CrmDealStage,
  type CrmDealsStorage,
  type CrmNoteRow,
  type CrmOrganisationRow,
  type CrmQuoteRow,
  type CrmRoomItemRow,
  computeComplianceGate,
  crmDealsStorage,
  DEAL_WON_EVENT,
  escapeIlike,
  mergeDealContacts,
  OPEN_CRM_DEAL_STAGES,
} from "../src/crm-deals-storage";
import { dealStage, type StageDocument } from "../src/deal-stage";
import { admin, dropDatabase, freshDatabase } from "./helpers";

const STAFF_USER: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000001",
  directusUserId: "20000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const SUPPORT_ONLY_STAFF: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000002",
  directusUserId: "20000000-0000-4000-8000-000000000002",
  isStaff: true,
  staffPolicies: ["staff:support"],
};

const CUSTOMER_USER: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000003",
  directusUserId: "20000000-0000-4000-8000-000000000003",
  isStaff: false,
};

const ORG_MUNICIPALITY = "30000000-0000-4000-8000-000000000001";
const ORG_PARTNER = "30000000-0000-4000-8000-000000000002";
const ORG_SIGNUP = "30000000-0000-4000-8000-000000000003";
const OWNER_USER = "40000000-0000-4000-8000-000000000001";
const OWNER_USER_2 = "40000000-0000-4000-8000-000000000002";

interface SeedUser {
  id: string;
  directusUserId: string;
  name: string;
  email: string;
}

interface SeedOrg {
  id: string;
  name: string;
  account_stage: "prospect" | "customer" | "churned" | null;
  tier: string;
  is_partner: boolean;
  owner_user_id: string | null;
  billing_complete: boolean;
  member_count: number;
  workspace_count: number;
  shared_workspace_id: string | null;
  created_at: string;
  updated_at: string;
}

interface StoredDeal {
  motion?: CrmDealRow["motion"];
  new_arr_eur_cents?: number | null;
  id: string;
  org_id: string;
  name: string;
  kind: CrmDealKind;
  stage: CrmDealStage;
  owner_user_id: string | null;
  expected_value_cents: number | null;
  expected_close_date: string | null;
  partner_org_id: string | null;
  lost_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface StoredDocument {
  id: string;
  org_id: string;
  deal_id: string | null;
  kind: "offer" | "dpa" | "invoice";
  title: string;
  reference: string | null;
  template: string | null;
  version: number;
  status: "draft" | "sent" | "viewed" | "signed" | "declined" | "void";
  requires_signature: boolean;
  total_cents: number | null;
  subtotal_cents: number | null;
  vat_cents: number | null;
  currency: string | null;
  signer_email: string | null;
  signer_name: string | null;
  customer_signature_email: string | null;
  customer_signature_name: string | null;
  customer_signed_at: string | null;
  dpa_text_id: string | null;
  invoice_status: string | null;
  valid_until: string | null;
  sent_at: string | null;
  signed_at: string | null;
  created_at: string;
  updated_at: string;
}

function createMemoryCrmStorage() {
  const users = new Map<string, SeedUser>([
    [
      OWNER_USER,
      {
        id: OWNER_USER,
        directusUserId: STAFF_USER.directusUserId,
        name: "Sam AccountOwner",
        email: "sam@example.test",
      },
    ],
    [
      OWNER_USER_2,
      {
        id: OWNER_USER_2,
        directusUserId: "20000000-0000-4000-8000-000000000099",
        name: "Eva Sales",
        email: "eva@example.test",
      },
    ],
  ]);

  const orgs = new Map<string, SeedOrg>([
    [
      ORG_MUNICIPALITY,
      {
        id: ORG_MUNICIPALITY,
        name: "Gemeente Utrecht",
        account_stage: "prospect",
        tier: "innovator",
        is_partner: false,
        owner_user_id: OWNER_USER,
        billing_complete: true,
        member_count: 4,
        workspace_count: 2,
        shared_workspace_id: "50000000-0000-4000-8000-000000000001",
        created_at: "2026-10-01T10:00:00.000Z",
        updated_at: "2026-11-15T10:00:00.000Z",
      },
    ],
    [
      ORG_PARTNER,
      {
        id: ORG_PARTNER,
        name: "Bureau Burgerparticipatie",
        account_stage: "customer",
        tier: "steward",
        is_partner: true,
        owner_user_id: OWNER_USER_2,
        billing_complete: true,
        member_count: 7,
        workspace_count: 5,
        shared_workspace_id: null,
        created_at: "2026-09-01T08:00:00.000Z",
        updated_at: "2026-11-20T08:00:00.000Z",
      },
    ],
    [
      ORG_SIGNUP,
      {
        id: ORG_SIGNUP,
        name: "Stichting Buurtlab",
        account_stage: null,
        tier: "free",
        is_partner: false,
        owner_user_id: null,
        billing_complete: false,
        member_count: 1,
        workspace_count: 1,
        shared_workspace_id: null,
        created_at: "2026-12-01T12:00:00.000Z",
        updated_at: "2026-12-01T12:00:00.000Z",
      },
    ],
  ]);

  const deals = new Map<string, StoredDeal>();
  const documents = new Map<string, StoredDocument>();
  const roomItems = new Map<string, CrmRoomItemRow>();
  const complianceRecords = new Map<string, CrmComplianceRecordRow>();
  const staffNotes: Array<{
    id: string;
    org_id: string;
    actor_user_id: string | null;
    body: string;
    deal_id: string | null;
    pinned: boolean;
    created_at: string;
  }> = [];
  const orgMembers = new Map<
    string,
    Array<{ app_user_id: string; email: string | null; name: string | null; role: string }>
  >();
  const orgRoomPeople = new Map<
    string,
    Array<{
      id: string;
      app_user_id: string | null;
      email: string;
      name: string;
      labels: string[];
      other: string | null;
      access_granted_at: string | null;
    }>
  >();

  function resolveUser(userId: string | null) {
    if (!userId) return null;
    for (const u of users.values()) {
      if (u.id === userId || u.directusUserId === userId) return u;
    }
    return null;
  }

  function hasSignedDpa(orgId: string): boolean {
    for (const d of documents.values()) {
      if (d.org_id === orgId && d.kind === "dpa" && d.status === "signed") return true;
    }
    for (const cr of complianceRecords.values()) {
      if (cr.org_id === orgId && cr.framework.toLowerCase() === "dpa" && cr.status === "active") {
        return true;
      }
    }
    return false;
  }

  function buildOrgRow(o: SeedOrg): CrmOrganisationRow {
    const owner = resolveUser(o.owner_user_id);
    const orgDeals = [...deals.values()].filter((d) => d.org_id === o.id);
    const openDeals = orgDeals.filter((d) => OPEN_CRM_DEAL_STAGES.has(d.stage));
    const openValue = openDeals.reduce((sum, d) => sum + (d.expected_value_cents ?? 0), 0);

    const stageDocs: StageDocument[] = [...documents.values()]
      .filter((d) => d.org_id === o.id)
      .map((d) => ({
        id: d.id,
        kind: d.kind,
        status: d.status,
        createdAt: new Date(d.created_at),
        sentAt: d.sent_at ? new Date(d.sent_at) : null,
        signedAt: d.signed_at ? new Date(d.signed_at) : null,
        dpaTextId: d.dpa_text_id,
        invoiceStatus: d.invoice_status,
      }));

    const computedStage = dealStage({
      isAccount: o.account_stage !== null,
      documents: stageDocs,
      billingComplete: o.billing_complete,
      billingAt: o.updated_at,
    });
    const signedDpa = hasSignedDpa(o.id);

    return {
      id: o.id,
      name: o.name,
      stage: computedStage,
      account_stage: o.account_stage,
      is_customer: o.account_stage === "customer",
      tier: o.tier,
      is_partner: o.is_partner,
      owner_user_id: o.owner_user_id,
      owner_name: owner?.name ?? null,
      owner_email: owner?.email ?? null,
      member_count: o.member_count,
      members_count: o.member_count,
      workspace_count: o.workspace_count,
      workspaces_count: o.workspace_count,
      open_deals_count: openDeals.length,
      has_open_deal: openDeals.length > 0,
      open_deals_value_cents: openValue,
      open_pipeline_cents: openValue,
      signed_dpa: signedDpa,
      dpa_signed: signedDpa,
      has_shared_workspace: o.shared_workspace_id !== null,
      shared_workspace_id: o.shared_workspace_id,
      billing_complete: o.billing_complete,
      created_at: o.created_at,
      updated_at: o.updated_at,
    };
  }

  function buildDealRow(d: StoredDeal): CrmDealRow {
    const org = orgs.get(d.org_id)!;
    const partner = d.partner_org_id ? orgs.get(d.partner_org_id) : null;
    const owner = resolveUser(d.owner_user_id);
    const attached = [...documents.values()].filter((doc) => doc.deal_id === d.id);
    const offers = attached.filter((doc) => doc.kind === "offer");
    const signedOffers = offers.filter((doc) => doc.status === "signed");
    const dpaSigned = hasSignedDpa(d.org_id);

    return {
      id: d.id,
      org_id: d.org_id,
      org_name: org.name,
      name: d.name,
      kind: d.kind,
      stage: d.stage,
      motion: d.motion ?? "new_logo",
      won_at: d.stage === "won" ? d.updated_at : null,
      new_arr_eur_cents: d.new_arr_eur_cents ?? null,
      owner_user_id: d.owner_user_id,
      owner_name: owner?.name ?? null,
      owner_email: owner?.email ?? null,
      expected_value_cents: d.expected_value_cents,
      expected_close_date: d.expected_close_date,
      partner_org_id: d.partner_org_id,
      partner_org_name: partner?.name ?? null,
      lost_reason: d.lost_reason,
      notes: d.notes,
      offers_count: offers.length,
      quotes_count: offers.length,
      signed_offers_count: signedOffers.length,
      documents_count: attached.length,
      dpa_signed: dpaSigned,
      billing_complete: org.billing_complete,
      compliance_ready: dpaSigned && org.billing_complete && signedOffers.length > 0,
      created_at: d.created_at,
      updated_at: d.updated_at,
    };
  }

  function buildQuoteRow(doc: StoredDocument): CrmQuoteRow {
    const org = orgs.get(doc.org_id)!;
    const deal = doc.deal_id ? deals.get(doc.deal_id) : null;
    return {
      id: doc.id,
      org_id: doc.org_id,
      org_name: org.name,
      deal_id: doc.deal_id,
      deal_name: deal?.name ?? null,
      kind: doc.kind,
      title: doc.title,
      reference: doc.reference,
      template: doc.template,
      version: doc.version,
      status: doc.status,
      requires_signature: doc.requires_signature,
      amount_cents: doc.total_cents,
      total_cents: doc.total_cents,
      subtotal_cents: doc.subtotal_cents,
      vat_cents: doc.vat_cents,
      currency: doc.currency,
      signer_email: doc.customer_signature_email ?? doc.signer_email,
      signer_name: doc.customer_signature_name ?? doc.signer_name,
      valid_until: doc.valid_until,
      sent_at: doc.sent_at,
      signed_at: doc.signed_at ?? doc.customer_signed_at,
      created_at: doc.created_at,
      updated_at: doc.updated_at,
    };
  }

  const storage: CrmDealsStorage & {
    orgs: Map<string, SeedOrg>;
    deals: Map<string, StoredDeal>;
    documents: Map<string, StoredDocument>;
    roomItems: Map<string, CrmRoomItemRow>;
    complianceRecords: Map<string, CrmComplianceRecordRow>;
    orgMembers: typeof orgMembers;
    orgRoomPeople: typeof orgRoomPeople;
  } = {
    orgs,
    deals,
    documents,
    roomItems,
    complianceRecords,
    orgMembers,
    orgRoomPeople,

    async orgExists(orgId) {
      return orgs.has(orgId);
    },

    async userExists(userId) {
      return users.has(userId);
    },

    async listOrganisations(filter = {}) {
      let list = [...orgs.values()].map(buildOrgRow);
      if (filter.is_partner !== undefined) {
        list = list.filter((o) => o.is_partner === filter.is_partner);
      }
      if (filter.q) {
        const needle = filter.q.toLowerCase();
        list = list.filter((o) => o.name.toLowerCase().includes(needle));
      }
      if (filter.stage) {
        list = list.filter((o) => o.stage === filter.stage || o.account_stage === filter.stage);
      }
      return list.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
    },

    async getOrganisation(orgId) {
      const o = orgs.get(orgId);
      return o ? buildOrgRow(o) : null;
    },

    async listDeals(filter = {}) {
      let list = [...deals.values()].map(buildDealRow);
      if (filter.org_id) list = list.filter((d) => d.org_id === filter.org_id);
      if (filter.stage) list = list.filter((d) => d.stage === filter.stage);
      if (filter.kind) list = list.filter((d) => d.kind === filter.kind);
      if (filter.partner_org_id) {
        list = list.filter((d) => d.partner_org_id === filter.partner_org_id);
      }
      if (filter.q) {
        const needle = filter.q.toLowerCase();
        list = list.filter(
          (d) => d.name.toLowerCase().includes(needle) || d.org_name.toLowerCase().includes(needle),
        );
      }
      return list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    },

    async getDeal(dealId) {
      const d = deals.get(dealId);
      return d ? buildDealRow(d) : null;
    },

    async createDeal(input) {
      const row: StoredDeal = {
        id: input.id,
        org_id: input.org_id,
        name: input.name,
        kind: input.kind,
        stage: input.stage,
        owner_user_id: input.owner_user_id,
        motion: input.motion ?? "new_logo",
        new_arr_eur_cents: input.new_arr_eur_cents ?? null,
        expected_value_cents: input.expected_value_cents,
        expected_close_date: input.expected_close_date,
        partner_org_id: input.partner_org_id,
        lost_reason: input.lost_reason,
        notes: input.notes,
        created_at: input.nowIso,
        updated_at: input.nowIso,
      };
      deals.set(row.id, row);
      return buildDealRow(row);
    },

    async updateDeal(dealId, patch, nowIso) {
      const existing = deals.get(dealId);
      if (!existing) return null;
      const updated: StoredDeal = {
        ...existing,
        ...(patch.name !== undefined && { name: patch.name }),
        ...(patch.kind !== undefined && { kind: patch.kind }),
        ...(patch.stage !== undefined && { stage: patch.stage }),
        ...(patch.owner_user_id !== undefined && { owner_user_id: patch.owner_user_id }),
        ...(patch.motion !== undefined && { motion: patch.motion }),
        ...(patch.new_arr_eur_cents !== undefined && {
          new_arr_eur_cents: patch.new_arr_eur_cents,
        }),
        ...(patch.expected_value_cents !== undefined && {
          expected_value_cents: patch.expected_value_cents,
        }),
        ...(patch.expected_close_date !== undefined && {
          expected_close_date: patch.expected_close_date,
        }),
        ...(patch.partner_org_id !== undefined && { partner_org_id: patch.partner_org_id }),
        ...(patch.lost_reason !== undefined && { lost_reason: patch.lost_reason }),
        ...(patch.notes !== undefined && { notes: patch.notes }),
        updated_at: nowIso,
      };
      deals.set(dealId, updated);
      return buildDealRow(updated);
    },

    async deleteDeal(dealId) {
      if (!deals.delete(dealId)) return false;
      for (const doc of documents.values()) {
        if (doc.deal_id === dealId) {
          doc.deal_id = null;
        }
      }
      for (const [itemId, item] of roomItems.entries()) {
        if (item.deal_id === dealId) {
          roomItems.set(itemId, { ...item, deal_id: null });
        }
      }
      return true;
    },

    async getDeal360(dealId) {
      const deal = await this.getDeal(dealId);
      if (!deal) return null;
      const organisation = await this.getOrganisation(deal.org_id);
      if (!organisation) return null;

      const orgDocs = [...documents.values()]
        .filter((d) => d.org_id === deal.org_id)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map(buildQuoteRow);

      const dealDocuments = orgDocs.filter((d) => d.deal_id === deal.id || d.kind === "dpa");
      const quotes = dealDocuments.filter((d) => d.kind === "offer");
      const unattached = orgDocs.filter((d) => d.deal_id === null && d.kind !== "dpa");

      const items = [...roomItems.values()]
        .filter((i) => i.org_id === deal.org_id && (i.deal_id === deal.id || i.deal_id === null))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.position - b.position);

      const compliance = [...complianceRecords.values()].filter((c) => c.org_id === deal.org_id);
      const contacts = mergeDealContacts(
        orgMembers.get(deal.org_id) ?? [],
        orgRoomPeople.get(deal.org_id) ?? [],
      );

      return {
        deal,
        organisation,
        documents: dealDocuments,
        quotes,
        unattached_documents: unattached,
        room_items: items,
        compliance_records: compliance,
        compliance_gate: computeComplianceGate({
          dpaSigned: deal.dpa_signed,
          billingComplete: deal.billing_complete,
          signedOffersCount: deal.signed_offers_count,
        }),
        contacts,
      };
    },

    async getDocumentLookup(docId) {
      const doc = documents.get(docId);
      if (!doc || !orgs.has(doc.org_id)) return null;
      return { id: doc.id, org_id: doc.org_id, deal_id: doc.deal_id, kind: doc.kind };
    },

    async attachDocumentToDeal(docId, dealId, nowIso, expected) {
      const doc = documents.get(docId);
      if (!doc || doc.deal_id !== expected.dealId || doc.org_id !== expected.orgId) return null;
      doc.deal_id = dealId;
      doc.updated_at = nowIso;
      return buildQuoteRow(doc);
    },

    async listQuotes(filter = {}) {
      let list = [...documents.values()]
        .filter((d) => d.kind === "offer" && orgs.has(d.org_id))
        .map(buildQuoteRow);
      if (filter.org_id) list = list.filter((q) => q.org_id === filter.org_id);
      if (filter.deal_id) list = list.filter((q) => q.deal_id === filter.deal_id);
      if (filter.status) list = list.filter((q) => q.status === filter.status);
      if (filter.q) {
        const needle = filter.q.toLowerCase();
        list = list.filter(
          (q) =>
            q.title.toLowerCase().includes(needle) ||
            q.org_name.toLowerCase().includes(needle) ||
            (q.signer_email ?? "").toLowerCase().includes(needle),
        );
      }
      return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async listOrgNotes(orgId, filter = {}) {
      return staffNotes
        .filter((n) => {
          if (n.org_id !== orgId) return false;
          if (filter.deal_id && n.deal_id !== filter.deal_id) return false;
          return true;
        })
        .map((n) => {
          const author = resolveUser(n.actor_user_id);
          const deal = n.deal_id ? deals.get(n.deal_id) : undefined;
          return {
            id: n.id,
            org_id: n.org_id,
            deal_id: n.deal_id,
            deal_name: deal?.name ?? null,
            body: n.body,
            pinned: n.pinned,
            author_user_id: n.actor_user_id,
            author_name: author?.name ?? null,
            author_email: author?.email ?? null,
            created_at: n.created_at,
          };
        })
        .sort((a, b) => {
          const cmp = b.created_at.localeCompare(a.created_at);
          return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
        });
    },

    async createOrgNote(input) {
      staffNotes.push({
        id: input.id,
        org_id: input.org_id,
        actor_user_id: input.actor_user_id,
        body: input.body,
        deal_id: input.deal_id,
        pinned: input.pinned,
        created_at: input.nowIso,
      });
      const author = resolveUser(input.actor_user_id);
      const deal = input.deal_id ? deals.get(input.deal_id) : undefined;
      return {
        id: input.id,
        org_id: input.org_id,
        deal_id: input.deal_id,
        deal_name: deal?.name ?? null,
        body: input.body,
        pinned: input.pinned,
        author_user_id: input.actor_user_id,
        author_name: author?.name ?? null,
        author_email: author?.email ?? null,
        created_at: input.nowIso,
      };
    },
  };

  return storage;
}

function buildApp(
  storage: CrmDealsStorage,
  principal: Signed | null,
  audit = new MemoryStaffAudit(),
  fixedNow = "2026-12-08T10:00:00.000Z",
) {
  const app = new Hono<Env>();
  app.use("*", async (c, next) => {
    c.set("principal", principal);
    c.set("requestId", "req-crm-test");
    await next();
  });
  app.route(
    "/",
    createCrmDealsRoutes({
      storage,
      staffAudit: audit,
      now: () => new Date(fixedNow),
    }),
  );
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json(errorBody(err), err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );
  return { app, audit };
}

async function reqJson<T = unknown>(
  app: Hono<Env>,
  method: string,
  path: string,
  jsonBody?: unknown,
): Promise<{ status: number; data: T }> {
  const res = await app.request(path, {
    method,
    ...(jsonBody !== undefined && {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(jsonBody),
    }),
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

function makeDoc(
  overrides: Partial<StoredDocument> & { id: string; org_id: string },
): StoredDocument {
  return {
    deal_id: null,
    kind: "offer",
    title: "Annual Innovator Subscription",
    reference: "DMB-2026-001",
    template: "subscription",
    version: 1,
    status: "draft",
    requires_signature: true,
    total_cents: 1_210_000,
    subtotal_cents: 1_000_000,
    vat_cents: 210_000,
    currency: "EUR",
    signer_email: "wethouder@utrecht.nl",
    signer_name: "Jan de Vries",
    customer_signature_email: null,
    customer_signature_name: null,
    customer_signed_at: null,
    dpa_text_id: null,
    invoice_status: null,
    valid_until: "2026-12-31",
    sent_at: null,
    signed_at: null,
    created_at: "2026-12-01T09:00:00.000Z",
    updated_at: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}

describe("CRM deals pure helpers", () => {
  test("escapeIlike escapes SQL wildcards and backslashes", () => {
    const bs = String.fromCharCode(92);
    expect(escapeIlike(` 100%_deal${bs}test `)).toBe(`%100${bs}%${bs}_deal${bs}${bs}test%`);
  });

  test("computeComplianceGate reports ready only when offer, DPA, and billing are all complete", () => {
    expect(
      computeComplianceGate({
        dpaSigned: false,
        billingComplete: true,
        signedOffersCount: 0,
      }),
    ).toEqual({
      ready: false,
      dpa_signed: false,
      billing_complete: true,
      offer_signed: false,
      missing: ["signed_offer", "signed_dpa"],
    });

    expect(
      computeComplianceGate({
        dpaSigned: true,
        billingComplete: true,
        signedOffersCount: 1,
      }),
    ).toEqual({
      ready: true,
      dpa_signed: true,
      billing_complete: true,
      offer_signed: true,
      missing: [],
    });
  });

  test("mergeDealContacts deduplicates org members and data room people by appUserId or email", () => {
    const merged = mergeDealContacts(
      [
        {
          app_user_id: "u-owner",
          email: "Anna@Utrecht.nl",
          name: "Anna Vermeer",
          role: "owner",
        },
        {
          app_user_id: "u-member",
          email: "colleague@utrecht.nl",
          name: "Bram Bakker",
          role: "member",
        },
      ],
      [
        {
          id: "rp-1",
          app_user_id: null,
          email: "anna@utrecht.nl",
          name: "A. Vermeer",
          labels: ["go_ahead", "budget"],
          other: null,
          access_granted_at: "2026-11-10T10:00:00.000Z",
        },
        {
          id: "rp-2",
          app_user_id: null,
          email: "dpo@utrecht.nl",
          name: "DPO Legal",
          labels: ["privacy_ai"],
          other: "External DPO",
          access_granted_at: null,
        },
      ],
    );

    expect(merged).toHaveLength(3);
    expect(merged[0]).toEqual({
      app_user_id: "u-owner",
      room_person_id: "rp-1",
      email: "anna@utrecht.nl",
      name: "Anna Vermeer",
      role: "owner",
      labels: ["go_ahead", "budget"],
      other: null,
      in_room: true,
      room_access_granted_at: "2026-11-10T10:00:00.000Z",
      source: "both",
    });
    expect(merged[1]).toEqual({
      app_user_id: "u-member",
      room_person_id: null,
      email: "colleague@utrecht.nl",
      name: "Bram Bakker",
      role: "member",
      labels: [],
      other: null,
      in_room: false,
      room_access_granted_at: null,
      source: "member",
    });
    expect(merged[2]).toEqual({
      app_user_id: null,
      room_person_id: "rp-2",
      email: "dpo@utrecht.nl",
      name: "DPO Legal",
      role: null,
      labels: ["privacy_ai"],
      other: "External DPO",
      in_room: false,
      room_access_granted_at: null,
      source: "room",
    });
  });
});

describe("CRM routes access control and staff:accounts audit", () => {
  test("rejects unauthenticated requests with 401 and records no audit entry", async () => {
    const storage = createMemoryCrmStorage();
    const { app, audit } = buildApp(storage, null);

    const r1 = await reqJson(app, "GET", "/api/v2/admin/crm/organisations");
    const r2 = await reqJson(app, "GET", "/api/v2/admin/crm/deals");
    const r3 = await reqJson(app, "GET", "/api/v2/admin/crm/quotes");
    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);
    expect(audit.entries).toHaveLength(0);
  });

  test("rejects non-staff and staff without staff:accounts with 403 and records no audit entry", async () => {
    const storage = createMemoryCrmStorage();
    const customer = buildApp(storage, CUSTOMER_USER);
    const supportStaff = buildApp(storage, SUPPORT_ONLY_STAFF);

    expect((await reqJson(customer.app, "GET", "/api/v2/admin/crm/organisations")).status).toBe(
      403,
    );
    expect(
      (
        await reqJson(customer.app, "POST", "/api/v2/admin/crm/deals", {
          org_id: ORG_MUNICIPALITY,
          name: "Blocked deal",
        })
      ).status,
    ).toBe(403);
    expect((await reqJson(supportStaff.app, "GET", "/api/v2/admin/crm/quotes")).status).toBe(403);

    expect(customer.audit.entries).toHaveLength(0);
    expect(supportStaff.audit.entries).toHaveLength(0);
  });

  test("audits every staff:accounts action before executing", async () => {
    const storage = createMemoryCrmStorage();
    const { app, audit } = buildApp(storage, STAFF_USER);

    const res = await reqJson(app, "GET", "/api/v2/admin/crm/deals/not-a-uuid");
    expect(res.status).toBe(404);
    expect(audit.entries).toEqual([
      {
        permission: "staff:accounts",
        action: "crm.deals.read",
        targetType: "account_deal",
        targetId: "not-a-uuid",
        requestId: "req-crm-test",
        staffUserId: STAFF_USER.directusUserId,
      },
    ]);
  });
});

describe("Sales CRM, Deals & Quotes endpoints", () => {
  test("GET /organisations enriches stage, tier, owner, open deal totals, signed_dpa, and shared workspace", async () => {
    const storage = createMemoryCrmStorage();
    const { app } = buildApp(storage, STAFF_USER);

    // Seed a sent offer on Utrecht -> dealStage becomes "offer_sent"
    storage.documents.set(
      "60000000-0000-4000-8000-000000000001",
      makeDoc({
        id: "60000000-0000-4000-8000-000000000001",
        org_id: ORG_MUNICIPALITY,
        status: "sent",
        sent_at: "2026-12-02T10:00:00.000Z",
      }),
    );

    // Active DPA compliance record on Partner org -> signed_dpa = true even without dpa doc
    storage.complianceRecords.set("70000000-0000-4000-8000-000000000001", {
      id: "70000000-0000-4000-8000-000000000001",
      org_id: ORG_PARTNER,
      framework: "dpa",
      status: "active",
      document_id: null,
      external_url: "https://example.com/dpa.pdf",
      owner_email: "eva@example.test",
      effective_at: "2026-09-10T00:00:00.000Z",
      expires_at: null,
      notes: null,
      updated_by: STAFF_USER.directusUserId,
      updated_at: "2026-09-10T00:00:00.000Z",
    });

    // Create two open deals and one won deal for Utrecht
    await reqJson(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Utrecht Plan 2027",
      kind: "plan",
      stage: "proposal",
      expected_value_cents: 1_500_000,
    });
    await reqJson(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Utrecht Burgerberaad Training",
      kind: "training",
      stage: "qualified",
      expected_value_cents: 450_000,
    });
    await reqJson(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Closed 2026 Pilot",
      kind: "event",
      stage: "won",
      expected_value_cents: 900_000,
    });

    const { status, data } = await reqJson<{ organisations: CrmOrganisationRow[] }>(
      app,
      "GET",
      "/api/v2/admin/crm/organisations",
    );
    expect(status).toBe(200);
    expect(data.organisations).toHaveLength(3);

    const utrecht = data.organisations.find((o) => o.id === ORG_MUNICIPALITY)!;
    expect(utrecht).toMatchObject({
      id: ORG_MUNICIPALITY,
      name: "Gemeente Utrecht",
      stage: "offer_sent",
      tier: "innovator",
      is_partner: false,
      owner_user_id: OWNER_USER,
      owner_name: "Sam AccountOwner",
      owner_email: "sam@example.test",
      member_count: 4,
      workspace_count: 2,
      open_deals_count: 2,
      open_deals_value_cents: 1_950_000,
      signed_dpa: false,
      has_shared_workspace: true,
      created_at: "2026-10-01T10:00:00.000Z",
      updated_at: "2026-11-15T10:00:00.000Z",
    });

    const partner = data.organisations.find((o) => o.id === ORG_PARTNER)!;
    expect(partner).toMatchObject({
      id: ORG_PARTNER,
      stage: "in_progress",
      tier: "steward",
      is_partner: true,
      owner_name: "Eva Sales",
      owner_email: "eva@example.test",
      signed_dpa: true,
      has_shared_workspace: false,
    });

    const signup = data.organisations.find((o) => o.id === ORG_SIGNUP)!;
    expect(signup.stage).toBeNull();
    expect(signup.tier).toBe("free");

    // Partner filter
    const partnersOnly = await reqJson<{ organisations: CrmOrganisationRow[] }>(
      app,
      "GET",
      "/api/v2/admin/crm/organisations?is_partner=true",
    );
    expect(partnersOnly.data.organisations.map((o) => o.id)).toEqual([ORG_PARTNER]);
  });

  test("POST, GET (with filters & empty params), PATCH, and DELETE /deals lifecycle", async () => {
    const storage = createMemoryCrmStorage();
    const { app } = buildApp(storage, STAFF_USER);

    // Validation: self-partner & missing org
    const selfPartner = await reqJson(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Invalid Partner Deal",
      partner_org_id: ORG_MUNICIPALITY,
    });
    expect(selfPartner.status).toBe(422);

    const missingOrg = await reqJson(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: "99999999-0000-4000-8000-000000000099",
      name: "Ghost Org Deal",
    });
    expect(missingOrg.status).toBe(404);

    // Create two deals
    const created1 = await reqJson<{ deal: CrmDealRow }>(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Wijkdialogen 2027",
      kind: "event",
      stage: "negotiation",
      owner_user_id: OWNER_USER,
      expected_value_cents: 850_000,
      expected_close_date: "2027-01-15",
      partner_org_id: ORG_PARTNER,
      notes: "Co-delivered with Bureau Burgerparticipatie",
    });
    expect(created1.status).toBe(201);
    expect(created1.data.deal).toMatchObject({
      org_id: ORG_MUNICIPALITY,
      org_name: "Gemeente Utrecht",
      name: "Wijkdialogen 2027",
      kind: "event",
      stage: "negotiation",
      owner_user_id: OWNER_USER,
      owner_name: "Sam AccountOwner",
      owner_email: "sam@example.test",
      expected_value_cents: 850_000,
      expected_close_date: "2027-01-15",
      partner_org_id: ORG_PARTNER,
      partner_org_name: "Bureau Burgerparticipatie",
      offers_count: 0,
      signed_offers_count: 0,
      dpa_signed: false,
      notes: "Co-delivered with Bureau Burgerparticipatie",
    });

    const dealId = created1.data.deal.id;

    const created2 = await reqJson<{ deal: CrmDealRow }>(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_PARTNER,
      name: "Partner Enablement Licence",
      kind: "partnership",
      stage: "prospect",
    });
    expect(created2.status).toBe(201);

    // Empty query parameters (?org_id=&stage=&kind=&partner_org_id=) return all deals cleanly
    const allDeals = await reqJson<{ deals: CrmDealRow[] }>(
      app,
      "GET",
      "/api/v2/admin/crm/deals?org_id=&stage=&kind=&partner_org_id=",
    );
    expect(allDeals.status).toBe(200);
    expect(allDeals.data.deals).toHaveLength(2);

    // Filter by org_id, stage, kind, partner_org_id
    const filtered = await reqJson<{ deals: CrmDealRow[] }>(
      app,
      "GET",
      `/api/v2/admin/crm/deals?org_id=${ORG_MUNICIPALITY}&stage=negotiation&kind=event&partner_org_id=${ORG_PARTNER}`,
    );
    expect(filtered.status).toBe(200);
    expect(filtered.data.deals.map((d) => d.id)).toEqual([dealId]);

    // PATCH empty body -> 400
    const emptyPatch = await reqJson(app, "PATCH", `/api/v2/admin/crm/deals/${dealId}`, {});
    expect(emptyPatch.status).toBe(400);

    // PATCH deal stage to lost with lost_reason & owner reassignment
    const patched = await reqJson<{ deal: CrmDealRow }>(
      app,
      "PATCH",
      `/api/v2/admin/crm/deals/${dealId}`,
      {
        stage: "lost",
        lost_reason: "Budget deferred to Q3",
        owner_user_id: OWNER_USER_2,
        expected_value_cents: 900_000,
        partner_org_id: null,
      },
    );
    expect(patched.status).toBe(200);
    expect(patched.data.deal).toMatchObject({
      id: dealId,
      stage: "lost",
      lost_reason: "Budget deferred to Q3",
      owner_user_id: OWNER_USER_2,
      owner_name: "Eva Sales",
      owner_email: "eva@example.test",
      expected_value_cents: 900_000,
      partner_org_id: null,
      partner_org_name: null,
    });

    // DELETE deal
    const deleted = await reqJson<{ deleted: boolean; id: string }>(
      app,
      "DELETE",
      `/api/v2/admin/crm/deals/${dealId}`,
    );
    expect(deleted.status).toBe(200);
    expect(deleted.data).toEqual({ deleted: true, id: dealId });

    // Second DELETE -> 404
    expect((await reqJson(app, "DELETE", `/api/v2/admin/crm/deals/${dealId}`)).status).toBe(404);
  });

  test("a parked consultancy deal is created, listed and updated, and is not open pipeline", async () => {
    const storage = createMemoryCrmStorage();
    const { app } = buildApp(storage, STAFF_USER);
    const DEALS = "/api/v2/admin/crm/deals";
    const openOf = async () => {
      const res = await reqJson<{ organisations: CrmOrganisationRow[] }>(
        app,
        "GET",
        "/api/v2/admin/crm/organisations",
      );
      const org = res.data.organisations.find((o) => o.id === ORG_MUNICIPALITY);
      return [org?.open_deals_count, org?.open_deals_value_cents, org?.has_open_deal];
    };
    const listed = async (query: string) => {
      const res = await reqJson<{ deals: CrmDealRow[] }>(app, "GET", `${DEALS}?${query}`);
      expect(res.status).toBe(200);
      return res.data.deals.map((d) => d.id);
    };

    const created = await reqJson<{ deal: CrmDealRow }>(app, "POST", DEALS, {
      org_id: ORG_MUNICIPALITY,
      name: "Participatieadvies omgevingsvisie",
      kind: "consultancy",
      stage: "parked",
      expected_value_cents: 1_200_000,
    });
    expect(created.status).toBe(201);
    expect(created.data.deal).toMatchObject({
      kind: "consultancy",
      stage: "parked",
      expected_value_cents: 1_200_000,
    });
    const dealId = created.data.deal.id;
    // On hold: in no open count and no open value.
    expect(await openOf()).toEqual([0, 0, false]);

    expect(await listed("stage=parked")).toEqual([dealId]);
    expect(await listed("kind=consultancy")).toEqual([dealId]);
    expect(await listed(`org_id=${ORG_MUNICIPALITY}&stage=parked&kind=consultancy`)).toEqual([
      dealId,
    ]);
    expect(await listed("stage=negotiation")).toEqual([]);
    expect(await listed("kind=plan")).toEqual([]);

    // Taken up again it is open pipeline; parked again, as another kind, it is not.
    const patch = (body: Record<string, unknown>) =>
      reqJson<{ deal: CrmDealRow }>(app, "PATCH", `${DEALS}/${dealId}`, body);
    const reopened = await patch({ stage: "negotiation" });
    expect(reopened.status).toBe(200);
    expect(reopened.data.deal).toMatchObject({ stage: "negotiation", kind: "consultancy" });
    expect(await openOf()).toEqual([1, 1_200_000, true]);
    const parkedAgain = await patch({ stage: "parked", kind: "plan" });
    expect(parkedAgain.data.deal).toMatchObject({ stage: "parked", kind: "plan" });
    expect(await openOf()).toEqual([0, 0, false]);
    expect((await patch({ kind: "consultancy" })).data.deal).toMatchObject({
      stage: "parked",
      kind: "consultancy",
    });

    // The lists stay closed: a stage or a kind nobody defined is refused everywhere.
    const base = { org_id: ORG_MUNICIPALITY, name: "Not a stage" };
    expect((await reqJson(app, "POST", DEALS, { ...base, stage: "on_ice" })).status).toBe(422);
    expect((await reqJson(app, "POST", DEALS, { ...base, kind: "retainer" })).status).toBe(422);
    expect((await patch({ stage: "on_ice" })).status).toBe(422);
    expect((await patch({ kind: "retainer" })).status).toBe(422);
    expect((await reqJson(app, "GET", `${DEALS}?stage=on_ice`)).status).toBe(422);
    expect((await reqJson(app, "GET", `${DEALS}?kind=retainer`)).status).toBe(422);
    expect(await listed("")).toEqual([dealId]);
  });

  test("attach-deal links/unlinks quotes, blocks cross-org attach, and powers Deal 360° + Quotes ledger", async () => {
    const storage = createMemoryCrmStorage();
    const { app } = buildApp(storage, STAFF_USER);

    const dealRes = await reqJson<{ deal: CrmDealRow }>(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Utrecht Enterprise Rollout",
      kind: "plan",
      stage: "proposal",
      expected_value_cents: 2_400_000,
    });
    const dealId = dealRes.data.deal.id;

    const otherOrgDealRes = await reqJson<{ deal: CrmDealRow }>(
      app,
      "POST",
      "/api/v2/admin/crm/deals",
      {
        org_id: ORG_PARTNER,
        name: "Partner Deal",
        kind: "partnership",
        stage: "qualified",
      },
    );
    const otherOrgDealId = otherOrgDealRes.data.deal.id;

    const offerId = "60000000-0000-4000-8000-000000000010";
    const dpaDocId = "60000000-0000-4000-8000-000000000011";
    const partnerOfferId = "60000000-0000-4000-8000-000000000012";
    const invoiceDocId = "60000000-0000-4000-8000-000000000013";

    // Signed offer where customer signed via org membership (customer_signature_email overrides null signer_email)
    storage.documents.set(
      offerId,
      makeDoc({
        id: offerId,
        org_id: ORG_MUNICIPALITY,
        title: "Enterprise Rollout Offer",
        status: "signed",
        total_cents: 2_420_000,
        currency: "EUR",
        signer_email: null,
        customer_signature_email: "griffier@utrecht.nl",
        customer_signature_name: "M. Jansen",
        sent_at: "2026-12-02T10:00:00.000Z",
        signed_at: "2026-12-05T14:30:00.000Z",
      }),
    );

    // Org-level signed DPA (deal_id = null, should still appear in Deal 360° documents and flip dpa_signed)
    storage.documents.set(
      dpaDocId,
      makeDoc({
        id: dpaDocId,
        org_id: ORG_MUNICIPALITY,
        kind: "dpa",
        title: "Data Processing Agreement v3",
        status: "signed",
        total_cents: null,
        signed_at: "2026-12-05T15:00:00.000Z",
        created_at: "2026-12-02T10:05:00.000Z",
      }),
    );

    // Offer on Partner org
    storage.documents.set(
      partnerOfferId,
      makeDoc({
        id: partnerOfferId,
        org_id: ORG_PARTNER,
        deal_id: otherOrgDealId,
        title: "Partner Annual Quote",
        status: "sent",
        total_cents: 605_000,
        signer_email: "directie@partner.nl",
        created_at: "2026-12-06T11:00:00.000Z",
      }),
    );

    // Non-offer invoice document (must NOT appear in GET /quotes)
    storage.documents.set(
      invoiceDocId,
      makeDoc({
        id: invoiceDocId,
        org_id: ORG_MUNICIPALITY,
        kind: "invoice",
        title: "Invoice INV-2026-99",
        status: "sent",
        total_cents: 2_420_000,
      }),
    );

    // Seed Deal 360° room items, compliance records, org members & room people
    storage.roomItems.set("80000000-0000-4000-8000-000000000001", {
      id: "80000000-0000-4000-8000-000000000001",
      org_id: ORG_MUNICIPALITY,
      deal_id: dealId,
      kind: "deck",
      title: "Utrecht Security Architecture Deck",
      description: "Overview for CISO review",
      target_id: null,
      external_url: "https://dembrane.com/security",
      visible_to_client: true,
      pinned: true,
      position: 1,
      view_count: 3,
      last_viewed_at: "2026-12-06T09:00:00.000Z",
      last_viewed_by_email: "ciso@utrecht.nl",
      created_by: STAFF_USER.directusUserId,
      created_at: "2026-12-03T10:00:00.000Z",
    });

    storage.complianceRecords.set("70000000-0000-4000-8000-000000000010", {
      id: "70000000-0000-4000-8000-000000000010",
      org_id: ORG_MUNICIPALITY,
      framework: "bio",
      status: "in_review",
      document_id: null,
      external_url: null,
      owner_email: "ciso@utrecht.nl",
      effective_at: null,
      expires_at: null,
      notes: "Self-assessment shared",
      updated_by: STAFF_USER.directusUserId,
      updated_at: "2026-12-04T12:00:00.000Z",
    });

    storage.orgMembers.set(ORG_MUNICIPALITY, [
      {
        app_user_id: "90000000-0000-4000-8000-000000000001",
        email: "griffier@utrecht.nl",
        name: "M. Jansen",
        role: "owner",
      },
    ]);
    storage.orgRoomPeople.set(ORG_MUNICIPALITY, [
      {
        id: "91000000-0000-4000-8000-000000000001",
        app_user_id: null,
        email: "ciso@utrecht.nl",
        name: "K. Security",
        labels: ["privacy_ai"],
        other: null,
        access_granted_at: "2026-12-03T10:00:00.000Z",
      },
    ]);

    // Cross-org attach is rejected with 422
    const crossOrgAttach = await reqJson(
      app,
      "POST",
      `/api/v2/admin/crm/documents/${offerId}/attach-deal`,
      { deal_id: otherOrgDealId },
    );
    expect(crossOrgAttach.status).toBe(422);

    // Valid attach to Utrecht deal
    const attached = await reqJson<{ document: CrmQuoteRow }>(
      app,
      "POST",
      `/api/v2/admin/crm/documents/${offerId}/attach-deal`,
      { deal_id: dealId },
    );
    expect(attached.status).toBe(200);
    expect(attached.data.document).toMatchObject({
      id: offerId,
      deal_id: dealId,
      deal_name: "Utrecht Enterprise Rollout",
      amount_cents: 2_420_000,
      signer_email: "griffier@utrecht.nl",
    });

    // Deal 360° includes attached offer + org-level DPA, room_items, compliance_records, contacts
    const deal360 = await reqJson<{
      deal: CrmDealRow;
      organisation: CrmOrganisationRow;
      documents: CrmQuoteRow[];
      unattached_documents: CrmQuoteRow[];
      room_items: CrmRoomItemRow[];
      compliance_records: CrmComplianceRecordRow[];
      contacts: Array<{ email: string | null; source: string }>;
    }>(app, "GET", `/api/v2/admin/crm/deals/${dealId}`);

    expect(deal360.status).toBe(200);
    expect(deal360.data.deal).toMatchObject({
      id: dealId,
      offers_count: 1,
      signed_offers_count: 1,
      dpa_signed: true,
      compliance_ready: true,
    });
    expect(deal360.data.organisation.id).toBe(ORG_MUNICIPALITY);
    expect(deal360.data.documents.map((d) => d.id).sort()).toEqual([offerId, dpaDocId].sort());
    expect(deal360.data.unattached_documents.map((d) => d.id)).toEqual([invoiceDocId]);
    expect(deal360.data.room_items).toHaveLength(1);
    expect(deal360.data.room_items[0]?.title).toBe("Utrecht Security Architecture Deck");
    expect(deal360.data.compliance_records).toHaveLength(1);
    expect(deal360.data.compliance_records[0]?.framework).toBe("bio");
    expect(deal360.data.contacts).toHaveLength(2);

    // Cross-org Quotes ledger lists only kind='offer' rows with exact required columns
    const quotesRes = await reqJson<{ quotes: CrmQuoteRow[] }>(
      app,
      "GET",
      "/api/v2/admin/crm/quotes",
    );
    expect(quotesRes.status).toBe(200);
    expect(quotesRes.data.quotes.map((q) => q.id)).toEqual([partnerOfferId, offerId]);
    expect(quotesRes.data.quotes[1]).toMatchObject({
      id: offerId,
      org_id: ORG_MUNICIPALITY,
      org_name: "Gemeente Utrecht",
      deal_id: dealId,
      deal_name: "Utrecht Enterprise Rollout",
      title: "Enterprise Rollout Offer",
      status: "signed",
      amount_cents: 2_420_000,
      currency: "EUR",
      signer_email: "griffier@utrecht.nl",
      signed_at: "2026-12-05T14:30:00.000Z",
      created_at: "2026-12-01T09:00:00.000Z",
    });

    // Filter quotes by status
    const signedQuotes = await reqJson<{ quotes: CrmQuoteRow[] }>(
      app,
      "GET",
      "/api/v2/admin/crm/quotes?status=signed",
    );
    expect(signedQuotes.data.quotes.map((q) => q.id)).toEqual([offerId]);

    // Unlink offer from deal ({ deal_id: null })
    const detached = await reqJson<{ document: CrmQuoteRow }>(
      app,
      "POST",
      `/api/v2/admin/crm/documents/${offerId}/attach-deal`,
      { deal_id: null },
    );
    expect(detached.status).toBe(200);
    expect(detached.data.document.deal_id).toBeNull();
    expect(detached.data.document.deal_name).toBeNull();
  });

  test("logs and lists organisation and deal CRM notes newest first with author details", async () => {
    const storage = createMemoryCrmStorage();
    let tick = 0;
    const timestamps = [
      "2026-12-08T09:00:00.000Z",
      "2026-12-08T10:30:00.000Z",
      "2026-12-08T11:45:00.000Z",
    ];
    const audit = new MemoryStaffAudit();
    const app = new Hono<Env>();
    app.use("*", async (c, next) => {
      c.set("principal", STAFF_USER);
      c.set("requestId", "req-crm-notes");
      await next();
    });
    app.route(
      "/",
      createCrmDealsRoutes({
        storage,
        staffAudit: audit,
        now: () => new Date(timestamps[Math.min(tick++, timestamps.length - 1)]!),
      }),
    );
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json(errorBody(err), err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );

    const dealCreated = await reqJson<{ deal: CrmDealRow }>(
      app,
      "POST",
      "/api/v2/admin/crm/deals",
      {
        org_id: ORG_MUNICIPALITY,
        name: "Utrecht Q1 Expansion",
        kind: "plan",
        stage: "qualified",
      },
    );
    expect(dealCreated.status).toBe(201);
    const dealId = dealCreated.data.deal.id;

    const partnerDeal = await reqJson<{ deal: CrmDealRow }>(
      app,
      "POST",
      "/api/v2/admin/crm/deals",
      {
        org_id: ORG_PARTNER,
        name: "Partner Deal",
        kind: "partnership",
        stage: "prospect",
      },
    );
    expect(partnerDeal.status).toBe(201);

    // Reset clock ticks for the two note inserts
    tick = 0;
    const orgNoteRes = await reqJson<{ note: CrmNoteRow }>(
      app,
      "POST",
      `/api/v2/admin/crm/orgs/${ORG_MUNICIPALITY}/notes`,
      { body: "Discovery call with Griffie: procurement review in January." },
    );
    expect(orgNoteRes.status).toBe(201);
    expect(orgNoteRes.data.note).toMatchObject({
      org_id: ORG_MUNICIPALITY,
      deal_id: null,
      body: "Discovery call with Griffie: procurement review in January.",
      pinned: false,
      author_name: "Sam AccountOwner",
      author_email: "sam@example.test",
      created_at: "2026-12-08T09:00:00.000Z",
    });

    const dealNoteRes = await reqJson<{ note: CrmNoteRow }>(
      app,
      "POST",
      `/api/v2/admin/crm/orgs/${ORG_MUNICIPALITY}/notes`,
      {
        body: "Sent revised Changemaker pricing breakdown; follow up Friday.",
        deal_id: dealId,
        pinned: true,
      },
    );
    expect(dealNoteRes.status).toBe(201);
    expect(dealNoteRes.data.note).toMatchObject({
      org_id: ORG_MUNICIPALITY,
      deal_id: dealId,
      deal_name: "Utrecht Q1 Expansion",
      body: "Sent revised Changemaker pricing breakdown; follow up Friday.",
      pinned: true,
      author_name: "Sam AccountOwner",
      author_email: "sam@example.test",
      created_at: "2026-12-08T10:30:00.000Z",
    });

    // Listing all org notes returns newest first
    const allNotes = await reqJson<{ notes: CrmNoteRow[] }>(
      app,
      "GET",
      `/api/v2/admin/crm/orgs/${ORG_MUNICIPALITY}/notes`,
    );
    expect(allNotes.status).toBe(200);
    expect(allNotes.data.notes).toHaveLength(2);
    expect(allNotes.data.notes.map((n) => n.id)).toEqual([
      dealNoteRes.data.note.id,
      orgNoteRes.data.note.id,
    ]);

    // Filtering by ?deal_id= returns only notes for that deal
    const dealNotes = await reqJson<{ notes: CrmNoteRow[] }>(
      app,
      "GET",
      `/api/v2/admin/crm/orgs/${ORG_MUNICIPALITY}/notes?deal_id=${dealId}`,
    );
    expect(dealNotes.status).toBe(200);
    expect(dealNotes.data.notes).toHaveLength(1);
    expect(dealNotes.data.notes[0]?.id).toBe(dealNoteRes.data.note.id);

    // Cross-org deal_id is rejected with 422
    const wrongOrgDeal = await reqJson(
      app,
      "POST",
      `/api/v2/admin/crm/orgs/${ORG_MUNICIPALITY}/notes`,
      { body: "Wrong deal link", deal_id: partnerDeal.data.deal.id },
    );
    expect(wrongOrgDeal.status).toBe(422);

    // Support-only staff without staff:accounts cannot access CRM notes
    const { app: supportApp } = buildApp(storage, SUPPORT_ONLY_STAFF);
    const forbidden = await reqJson(
      supportApp,
      "GET",
      `/api/v2/admin/crm/orgs/${ORG_MUNICIPALITY}/notes`,
    );
    expect(forbidden.status).toBe(403);
  });

  test("validates expected_close_date (422) and owner_user_id existence (400) on create and update", async () => {
    const storage = createMemoryCrmStorage();
    const { app } = buildApp(storage, STAFF_USER);

    const badDateCreate = await reqJson(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Bad Close Date Deal",
      expected_close_date: "not-a-date",
    });
    expect(badDateCreate.status).toBe(422);

    const impossibleDateCreate = await reqJson(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Impossible Calendar Date Deal",
      expected_close_date: "2026-02-31",
    });
    expect(impossibleDateCreate.status).toBe(422);

    const unknownOwnerCreate = await reqJson(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Unknown Owner Deal",
      owner_user_id: "99999999-0000-4000-8000-000000000099",
    });
    expect(unknownOwnerCreate.status).toBe(400);

    const created = await reqJson<{ deal: CrmDealRow }>(app, "POST", "/api/v2/admin/crm/deals", {
      org_id: ORG_MUNICIPALITY,
      name: "Valid Deal",
      owner_user_id: OWNER_USER,
      expected_close_date: "2027-03-15",
    });
    expect(created.status).toBe(201);
    expect(created.data.deal.expected_close_date).toBe("2027-03-15");

    const dealId = created.data.deal.id;

    const badDatePatch = await reqJson(app, "PATCH", `/api/v2/admin/crm/deals/${dealId}`, {
      expected_close_date: "15/03/2027",
    });
    expect(badDatePatch.status).toBe(422);

    const unknownOwnerPatch = await reqJson(app, "PATCH", `/api/v2/admin/crm/deals/${dealId}`, {
      owner_user_id: "99999999-0000-4000-8000-000000000099",
    });
    expect(unknownOwnerPatch.status).toBe(400);

    const clearedOwnerAndDate = await reqJson<{ deal: CrmDealRow }>(
      app,
      "PATCH",
      `/api/v2/admin/crm/deals/${dealId}`,
      {
        owner_user_id: null,
        expected_close_date: "",
      },
    );
    expect(clearedOwnerAndDate.status).toBe(200);
    expect(clearedOwnerAndDate.data.deal.owner_user_id).toBeNull();
    expect(clearedOwnerAndDate.data.deal.expected_close_date).toBeNull();
  });
});

const runDb = admin ? describe : describe.skip;
const CRM_DEALS_DB = `accounts_crm_deals_${process.pid}`;

runDb("crmDealsStorage SQL invariants against Postgres", () => {
  test("ignores soft-deleted shared workspaces in listOrganisations and getOrganisation", async () => {
    const url = await freshDatabase(CRM_DEALS_DB);
    const { db, close } = createDb({ url, poolMax: 4 });
    try {
      const storage = crmDealsStorage(db as Db);
      const clientOrgId = newId();
      const staffOrgId = newId();
      const billingId = newId();
      const wsId = newId();

      await db.insert(schema.org).values([
        { id: clientOrgId, name: "Gemeente Haarlem", account_stage: "prospect" },
        { id: staffOrgId, name: "dembrane (staff shared)" },
      ]);
      await db.insert(schema.billing_account).values({
        id: billingId,
        org_id: staffOrgId,
        tier: "guardian",
        payment_mode: "none",
        status: "active",
      });
      await db.insert(schema.workspace).values({
        id: wsId,
        org_id: staffOrgId,
        billing_account_id: billingId,
        name: "dembrane x Gemeente Haarlem",
      });
      await db.insert(schema.account_shared_workspace).values({
        orgId: clientOrgId,
        workspaceId: wsId,
      });

      const activeOrg = await storage.getOrganisation(clientOrgId);
      expect(activeOrg?.has_shared_workspace).toBe(true);
      expect(activeOrg?.shared_workspace_id).toBe(wsId);

      await db
        .update(schema.workspace)
        .set({ deleted_at: "2026-12-08T12:00:00.000Z" })
        .where(eq(schema.workspace.id, wsId));

      const afterSoftDelete = await storage.getOrganisation(clientOrgId);
      expect(afterSoftDelete?.has_shared_workspace).toBe(false);
      expect(afterSoftDelete?.shared_workspace_id).toBeNull();
    } finally {
      await close();
      await dropDatabase(CRM_DEALS_DB);
    }
  });

  /** A scratch database with one organisation, and the storage over it. */
  async function withOrg(
    fn: (x: { db: Db; storage: CrmDealsStorage; orgId: string }) => Promise<void>,
  ) {
    const url = await freshDatabase(CRM_DEALS_DB);
    const { db, close } = createDb({ url, poolMax: 4 });
    try {
      const orgId = newId();
      await db
        .insert(schema.org)
        .values({ id: orgId, name: "Gemeente Zwolle", account_stage: "prospect" });
      await fn({ db: db as Db, storage: crmDealsStorage(db as Db), orgId });
    } finally {
      await close();
      await dropDatabase(CRM_DEALS_DB);
    }
  }
  const dealInput = (orgId: string, stage: CrmDealStage, kind: CrmDealKind, cents: number) => ({
    id: newId(),
    org_id: orgId,
    name: `${kind} at ${stage}`,
    kind,
    stage,
    owner_user_id: null,
    expected_value_cents: cents,
    expected_close_date: null,
    partner_org_id: null,
    lost_reason: null,
    notes: null,
    nowIso: "2026-12-08T10:00:00.000Z",
  });

  test("a parked deal is stored and listed, in no open count and no open value", async () => {
    await withOrg(async ({ storage, orgId }) => {
      const open = async () => {
        const org = await storage.getOrganisation(orgId);
        return [org?.open_deals_count, org?.open_deals_value_cents, org?.has_open_deal];
      };
      await storage.createDeal(dealInput(orgId, "negotiation", "plan", 500_000));
      const parked = await storage.createDeal(dealInput(orgId, "parked", "consultancy", 1_200_000));
      await storage.createDeal(dealInput(orgId, "won", "plan", 900_000));
      await storage.createDeal(dealInput(orgId, "lost", "event", 300_000));
      expect(parked).toMatchObject({
        stage: "parked",
        kind: "consultancy",
        expected_value_cents: 1_200_000,
      });
      // Only the deal in negotiation is open: not the parked one, the won one or the lost one.
      expect(await open()).toEqual([1, 500_000, true]);

      const ids = async (filter: Parameters<CrmDealsStorage["listDeals"]>[0]) =>
        (await storage.listDeals({ org_id: orgId, ...filter })).map((d) => d.id);
      expect(await ids({ stage: "parked" })).toEqual([parked.id]);
      expect(await ids({ kind: "consultancy" })).toEqual([parked.id]);
      expect(await ids({})).toHaveLength(4);

      // Taken up again it counts; parked again, as another kind, it does not.
      await storage.updateDeal(parked.id, { stage: "qualified" }, "2026-12-08T11:00:00.000Z");
      expect(await open()).toEqual([2, 1_700_000, true]);
      const again = await storage.updateDeal(
        parked.id,
        { stage: "parked", kind: "plan" },
        "2026-12-08T12:00:00.000Z",
      );
      expect(again).toMatchObject({ stage: "parked", kind: "plan" });
      expect(await open()).toEqual([1, 500_000, true]);
    });
  }, 60_000);

  test("one new customer per organisation, even with simultaneous plan wins, renewals and later edits", async () => {
    await withOrg(async ({ storage, orgId }) => {
      const first = await storage.createDeal({
        ...dealInput(orgId, "negotiation", "plan", 990_000),
        new_arr_eur_cents: 50_000,
      });
      const second = await storage.createDeal(dealInput(orgId, "prospect", "plan", 100_000));
      const at = "2026-10-10T12:00:00.000Z";
      const wins = await Promise.all(
        [first, second].map((deal) => storage.updateDeal(deal.id, { stage: "won" }, at)),
      );
      expect(wins.map((d) => d?.motion).sort()).toEqual(["expansion", "new_logo"]);
      expect(wins.map((d) => d?.won_at)).toEqual([at, at]);
      expect(wins[0]?.new_arr_eur_cents).toBe(50_000);
      const later = "2026-12-10T12:00:00.000Z";
      await storage.updateDeal(first.id, { stage: "proposal" }, later);
      expect(
        await storage.updateDeal(
          first.id,
          { stage: "won", notes: "Updated", expected_value_cents: 5 },
          later,
        ),
      ).toMatchObject({ won_at: at, new_arr_eur_cents: 50_000 });
      const renewal = await storage.createDeal({
        ...dealInput(orgId, "won", "plan", 200000),
        motion: "renewal",
      });
      expect(renewal.motion).toBe("renewal");
      await expect(storage.updateDeal(renewal.id, { new_arr_eur_cents: 5 }, later)).rejects.toThrow(
        "recurring revenue",
      );
      await expect(
        storage.createDeal({
          ...dealInput(orgId, "won", "training", 5000),
          new_arr_eur_cents: 5000,
        }),
      ).rejects.toThrow("recurring revenue");
      expect(
        (await storage.updateDeal(first.id, { kind: "consultancy" }, later))?.new_arr_eur_cents,
      ).toBeNull();
    });
  }, 60_000);

  test("a deal is noted as won when it enters won here, and by nothing else", async () => {
    await withOrg(async ({ db, storage, orgId }) => {
      const STAFF = STAFF_USER.directusUserId;
      const noted = async (dealId?: string) =>
        [
          ...(await db.execute<{
            org_id: string;
            actor_kind: string;
            actor_user_id: string | null;
            subject_type: string;
            subject_id: string;
            detail: { from: string | null };
            created_at: Date | string;
          }>(sql`
            select org_id, actor_kind, actor_user_id, subject_type, subject_id, detail, created_at
            from account_event
            where type = ${DEAL_WON_EVENT} ${dealId ? sql`and subject_id = ${dealId}` : sql``}
            order by created_at, id`)),
        ].map((e) => ({ ...e, created_at: new Date(e.created_at).toISOString() }));

      // A deal that was won elsewhere, loaded with its own dates and no service call.
      const loaded = newId();
      await db.insert(schema.account_deal).values({
        id: loaded,
        orgId,
        name: "Jaarplan 2024",
        stage: "won",
        createdAt: new Date("2024-03-01T09:00:00.000Z"),
        updatedAt: new Date("2024-03-15T09:00:00.000Z"),
      });
      // Edited since in every way but its stage, and saved as won once more: nothing was won.
      const edited = await storage.updateDeal(
        loaded,
        { name: "Jaarplan 2024 (verlengd)", expected_value_cents: 950_000, notes: "By phone" },
        "2026-12-08T10:00:00.000Z",
        STAFF,
      );
      expect(edited).toMatchObject({
        stage: "won",
        won_at: null,
        updated_at: "2026-12-08T10:00:00.000Z",
      });
      await storage.updateDeal(loaded, { stage: "won" }, "2026-12-08T10:05:00.000Z", STAFF);
      expect(await noted()).toEqual([]);

      // A deal moved to won: one note, with who did it, when, and the stage it left.
      const open = await storage.createDeal(dealInput(orgId, "negotiation", "plan", 500_000));
      expect(await noted()).toEqual([]);
      await storage.updateDeal(open.id, { stage: "won" }, "2026-12-08T11:00:00.000Z", STAFF);
      expect(await noted(open.id)).toEqual([
        {
          org_id: orgId,
          actor_kind: "staff",
          actor_user_id: STAFF,
          subject_type: "deal",
          subject_id: open.id,
          detail: { from: "negotiation" },
          created_at: "2026-12-08T11:00:00.000Z",
        },
      ]);
      // Later edits of the won deal add nothing.
      await storage.updateDeal(open.id, { notes: "PO received" }, "2026-12-08T12:00:00.000Z");
      await storage.updateDeal(
        open.id,
        { stage: "won", expected_value_cents: 510_000 },
        "2026-12-08T12:05:00.000Z",
      );
      expect(await noted(open.id)).toHaveLength(1);
      // Reopened and won again, this time by a key with no user behind it: it was won a
      // second time, and not knowing who did it stops nothing.
      await storage.updateDeal(open.id, { stage: "proposal" }, "2026-12-08T13:00:00.000Z");
      await storage.updateDeal(open.id, { stage: "won" }, "2026-12-08T14:00:00.000Z", "a-key");
      expect(
        (await noted(open.id)).map((e) => [e.detail.from, e.created_at, e.actor_user_id]),
      ).toEqual([
        ["negotiation", "2026-12-08T11:00:00.000Z", STAFF],
        ["proposal", "2026-12-08T14:00:00.000Z", null],
      ]);

      // Made as won: noted once, with no stage left behind.
      const direct = await storage.createDeal({
        ...dealInput(orgId, "won", "event", 300_000),
        actor_user_id: STAFF,
      });
      expect((await noted(direct.id)).map((e) => [e.detail.from, e.actor_user_id])).toEqual([
        [null, STAFF],
      ]);

      // No other stage is noted, and a deal that is not there changes nothing.
      const parked = await storage.createDeal(dealInput(orgId, "parked", "consultancy", 100_000));
      await storage.updateDeal(parked.id, { stage: "lost" }, "2026-12-08T15:00:00.000Z");
      expect(
        await storage.updateDeal(newId(), { stage: "won" }, "2026-12-08T15:00:00.000Z"),
      ).toBeNull();
      expect(await noted()).toHaveLength(3);
    });
  }, 60_000);
});
