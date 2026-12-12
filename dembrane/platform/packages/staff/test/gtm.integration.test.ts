import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryStaffAudit } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import { connect, createDb, migrate, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import {
  AUTOMATIONS,
  computeClusterStatus,
  computePaybackMonths,
  createStaffGtmRoutes,
  runAutomation,
  syncAutomationsToDb,
} from "../src";

const SRC = join(import.meta.dir, "../src");
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_gtm_${process.pid}`;

const NOW = new Date("2026-12-10T10:00:00.000Z");

const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

const STAFF_ACCOUNTS: Signed = {
  appUserId: n("a1", 1),
  directusUserId: n("d1", 1),
  isStaff: true,
  staffPolicies: ["staff:accounts"],
};

const STAFF_NO_ACCOUNTS: Signed = {
  appUserId: n("a1", 2),
  directusUserId: n("d1", 2),
  isStaff: true,
  staffPolicies: ["staff:training"],
};

const NON_STAFF: Signed = {
  appUserId: n("a1", 3),
  directusUserId: n("d1", 3),
  isStaff: false,
};

// ── no database ───────────────────────────────────────────────────────────────

describe("GTM privacy invariant & unit helpers", () => {
  const CONTENT_TABLES =
    /\b(conversation|conversation_chunk|conversation_artifact|conversation_reply|project_conversation_link|project_chat|project_chat_message|project_report)\b/i;

  test("gtm-storage.ts, gtm-routes.ts and gtm-network.ts never reference customer content tables", () => {
    for (const file of ["gtm-storage.ts", "gtm-routes.ts", "gtm-network.ts"]) {
      const hits = readFileSync(join(SRC, file), "utf8")
        .split(/\r?\n/)
        .flatMap((line, i) =>
          CONTENT_TABLES.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [],
        );
      expect(hits).toEqual([]);
    }
  });

  test("computeClusterStatus classifies cold, emerging, and tipping thresholds", () => {
    expect(computeClusterStatus(0)).toBe("cold");
    expect(computeClusterStatus(1)).toBe("emerging");
    expect(computeClusterStatus(2)).toBe("emerging");
    expect(computeClusterStatus(3)).toBe("tipping");
    expect(computeClusterStatus(7)).toBe("tipping");
  });

  test("computePaybackMonths uses 85% direct gross margin", () => {
    // EUR 8,500 spend vs EUR 24,000 ARR -> EUR 2,000 MRR -> EUR 1,700 monthly gross profit -> 5.0 months
    expect(computePaybackMonths(8500, 24000)).toBe(5);
    expect(computePaybackMonths(0, 12000)).toBe(0);
    expect(computePaybackMonths(5000, 0)).toBeNull();
  });
});

// ── against Postgres ──────────────────────────────────────────────────────────

run("GTM workflow backend against Postgres", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;
  let audit: MemoryStaffAudit;
  let principal: Signed = STAFF_ACCOUNTS;

  // Seed entity IDs
  const STAFF_USER = n("a1", 1);
  const PARTNER_ACTIVE = n("b1", 1);
  const PARTNER_STALLED = n("b1", 2);

  // Tipping cluster: NL / Utrecht / municipality (3 won peers + 1 lost + 1 open)
  const UTR_1 = n("b2", 1);
  const UTR_2 = n("b2", 2);
  const UTR_3 = n("b2", 3);
  const UTR_4 = n("b2", 4);
  // Emerging cluster: NL / Brabant / waterboard (1 won peer)
  const BRA_1 = n("b2", 5);
  // Cold cluster with only region set: NL / Gelderland / unknown
  const GEL_1 = n("b2", 6);
  // Partner client with ONLY a shared workspace (should NOT count as active client)
  const SHARED_ONLY_CLIENT = n("b2", 7);
  // Paid org with >= 4 active members and open expansion deal (excluded by gtm-expansion-signal)
  const ALREADY_EXPANDING_ORG = n("b2", 8);

  const DEAL_UTR_1 = n("d2", 1);
  const DEAL_UTR_2 = n("d2", 2);
  const DEAL_UTR_3 = n("d2", 3);
  const DEAL_UTR_4_LOST = n("d2", 4);
  const DEAL_UTR_4_OPEN = n("d2", 5);
  const DEAL_UTR_1_EXP = n("d2", 6);
  const DEAL_BRA_1 = n("d2", 7);
  const DEAL_OPEN_EXP = n("d2", 8);

  const RES_DOC = n("e1", 1);
  const RES_PARTNER_KIT = n("e1", 2);
  const RES_DISTRIBUTED = n("e1", 3);

  const TRAINING_SESS = n("f1", 1);
  const BA_PAID_1 = n("ba", 1);
  const BA_PAID_2 = n("ba", 2);
  const BA_FREE = n("ba", 3);
  const WS_UTR_1 = n("c1", 1);
  const WS_SHARED = n("c1", 2);
  const WS_EXPANDING = n("c1", 3);

  async function call(method: string, path: string, body?: unknown, as: Signed = STAFF_ACCOUNTS) {
    principal = as;
    const res = await app.request(`/api/v2/admin/gtm${path}`, {
      method,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      }),
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    const db = database.db;

    // Seed staff + customer users
    const memberIds = [1, 2, 3, 4, 5, 6].map((i) => n("a2", i));
    await db.insert(schema.app_user).values([
      { id: STAFF_USER, email: "staff@dembrane.com", display_name: "Staff GTM" },
      ...memberIds.map((id, i) => ({
        id,
        email: `member${i + 1}@utrecht.nl`,
        display_name: `Member ${i + 1}`,
      })),
    ]);

    // Seed orgs
    await db.insert(schema.org).values([
      { id: PARTNER_ACTIVE, name: "KPMG Public Advisory", is_partner: true },
      { id: PARTNER_STALLED, name: "Slow Consultancy BV", is_partner: true },
      {
        id: UTR_1,
        name: "Gemeente Utrecht",
        country_code: "NL",
        region: "Utrecht",
        sector: "municipality",
        acquisition_channel: "peer_referral",
        account_stage: "customer",
        attributed_partner_id: PARTNER_ACTIVE,
      },
      {
        id: UTR_2,
        name: "Gemeente Amersfoort",
        country_code: "NL",
        region: "Utrecht",
        sector: "municipality",
        acquisition_channel: "peer_referral",
      },
      {
        id: UTR_3,
        name: "Gemeente Zeist",
        country_code: "NL",
        region: "Utrecht",
        sector: "municipality",
        acquisition_channel: "partner_codelivery",
        attributed_partner_id: PARTNER_ACTIVE,
      },
      {
        id: UTR_4,
        name: "Gemeente Nieuwegein",
        country_code: "NL",
        region: "Utrecht",
        sector: "municipality",
        acquisition_channel: "peer_referral",
      },
      {
        id: BRA_1,
        name: "Waterschap De Dommel",
        country_code: "NL",
        region: "Brabant",
        sector: "waterboard",
        acquisition_channel: "training",
        account_stage: "customer",
      },
      {
        id: GEL_1,
        name: "Provincie Gelderland",
        country_code: "NL",
        region: "Gelderland",
        sector: null,
      },
      {
        id: SHARED_ONLY_CLIENT,
        name: "Shared Workspace Only Org",
        attributed_partner_id: PARTNER_ACTIVE,
      },
      {
        id: ALREADY_EXPANDING_ORG,
        name: "Already Expanding Org",
        account_stage: "customer",
      },
    ]);

    // Seed partner profiles: verify migration 0082 defaults on PARTNER_ACTIVE
    await db.insert(schema.partner_profile).values([
      {
        orgId: PARTNER_ACTIVE,
        tier: "certified",
        status: "active",
        updatedAt: NOW,
      },
      {
        orgId: PARTNER_STALLED,
        tier: "registered",
        status: "active",
        enablementStage: "training",
        financingModel: "free_training_grant",
        createdAt: new Date("2026-10-01T10:00:00.000Z"),
        updatedAt: new Date("2026-10-15T10:00:00.000Z"),
      },
    ]);

    // Seed certified practitioner for PARTNER_ACTIVE
    await db.insert(schema.training_license).values({
      id: n("f2", 1),
      org_id: PARTNER_ACTIVE,
      app_user_id: memberIds[0],
      status: "active",
      expires_at: "2027-12-01T00:00:00.000Z",
    });

    // Seed training session
    await db.insert(schema.training_session).values({
      id: TRAINING_SESS,
      title: "Facilitator Certification Q4",
      starts_at: "2026-11-01T09:00:00.000Z",
    });

    // Seed billing accounts & workspaces (including a shared workspace to test exclusion)
    await db.insert(schema.billing_account).values([
      { id: BA_PAID_1, org_id: UTR_1, tier: "pioneer", payment_mode: "invoice", status: "active" },
      {
        id: BA_PAID_2,
        org_id: ALREADY_EXPANDING_ORG,
        tier: "innovator",
        payment_mode: "invoice",
        status: "active",
      },
      {
        id: BA_FREE,
        org_id: SHARED_ONLY_CLIENT,
        tier: "free",
        payment_mode: "none",
        status: "none",
      },
    ]);

    await db.insert(schema.workspace).values([
      {
        id: WS_UTR_1,
        name: "Utrecht Real Workspace",
        org_id: UTR_1,
        billing_account_id: BA_PAID_1,
      },
      {
        id: WS_SHARED,
        name: "Sales Shared Workspace",
        org_id: SHARED_ONLY_CLIENT,
        billing_account_id: BA_FREE,
      },
      {
        id: WS_EXPANDING,
        name: "Expanding Real Workspace",
        org_id: ALREADY_EXPANDING_ORG,
        billing_account_id: BA_PAID_2,
      },
    ]);

    // Mark WS_SHARED as an account_shared_workspace
    await db.insert(schema.account_shared_workspace).values({
      orgId: SHARED_ONLY_CLIENT,
      workspaceId: WS_SHARED,
    });

    // Give UTR_1 4 real members, SHARED_ONLY_CLIENT 4 members (in shared ws only), ALREADY_EXPANDING_ORG 4 real members
    await db.insert(schema.workspace_membership).values([
      ...memberIds.slice(0, 4).map((uid, i) => ({
        id: n("c2", i + 1),
        workspace_id: WS_UTR_1,
        user_id: uid,
        role: "member",
        source: "direct",
      })),
      ...memberIds.slice(0, 4).map((uid, i) => ({
        id: n("c3", i + 1),
        workspace_id: WS_SHARED,
        user_id: uid,
        role: "member",
        source: "direct",
      })),
      ...memberIds.slice(0, 4).map((uid, i) => ({
        id: n("c4", i + 1),
        workspace_id: WS_EXPANDING,
        user_id: uid,
        role: "member",
        source: "direct",
      })),
    ]);

    // Seed deals
    await db.insert(schema.account_deal).values([
      {
        id: DEAL_UTR_1,
        orgId: UTR_1,
        name: "Utrecht Pioneer",
        stage: "won",
        motion: "new_logo",
        acquisitionChannel: "peer_referral",
        newArrEurCents: 1_200_000,
        expectedValueCents: 1_200_000, // EUR 12,000
        wonAt: new Date("2026-06-01T10:00:00.000Z"),
        partnerOrgId: PARTNER_ACTIVE,
      },
      {
        id: DEAL_UTR_2,
        orgId: UTR_2,
        name: "Amersfoort Pioneer",
        stage: "won",
        motion: "new_logo",
        acquisitionChannel: "peer_referral",
        newArrEurCents: 1_200_000,
        expectedValueCents: 1_200_000, // EUR 12,000
        wonAt: new Date("2026-09-01T10:00:00.000Z"),
      },
      {
        id: DEAL_UTR_3,
        orgId: UTR_3,
        name: "Zeist Pilot",
        stage: "won",
        motion: "new_logo",
        acquisitionChannel: "partner_codelivery",
        newArrEurCents: 600_000,
        expectedValueCents: 600_000, // EUR 6,000
        wonAt: new Date("2026-10-15T10:00:00.000Z"),
        partnerOrgId: PARTNER_ACTIVE,
      },
      {
        id: DEAL_UTR_4_LOST,
        orgId: UTR_4,
        name: "Nieuwegein Initial",
        stage: "lost",
        motion: "new_logo",
        acquisitionChannel: "peer_referral",
      },
      {
        id: DEAL_UTR_4_OPEN,
        orgId: UTR_4,
        name: "Nieuwegein Followup",
        stage: "proposal",
        motion: "new_logo",
        acquisitionChannel: "peer_referral",
      },
      {
        id: DEAL_UTR_1_EXP,
        orgId: UTR_1,
        name: "Utrecht Extra Seats",
        stage: "won",
        motion: "expansion",
        acquisitionChannel: "peer_referral",
        newArrEurCents: 400_000,
        expectedValueCents: 400_000, // EUR 4,000
        wonAt: new Date("2026-11-10T10:00:00.000Z"),
      },
      {
        id: DEAL_BRA_1,
        orgId: BRA_1,
        name: "Dommel Training -> Plan",
        stage: "won",
        motion: "new_logo",
        acquisitionChannel: "training",
        attributedTrainingSessionId: TRAINING_SESS,
        newArrEurCents: 1_000_000,
        expectedValueCents: 1_000_000, // EUR 10,000
        wonAt: new Date("2026-11-20T10:00:00.000Z"),
      },
      {
        id: DEAL_OPEN_EXP,
        orgId: ALREADY_EXPANDING_ORG,
        name: "Open Expansion Deal",
        stage: "negotiation",
        motion: "expansion",
      },
    ]);

    // Seed resources
    await db.insert(schema.resource_item).values([
      {
        id: RES_DOC,
        slug: "municipal-dpia-pack",
        resourceType: "assessment",
        ownerEmail: "legal@dembrane.com",
        audiences: ["privacy_ai", "it_security"],
      },
      {
        id: RES_PARTNER_KIT,
        slug: "partner-enablement-deck",
        resourceType: "commercial",
        ownerEmail: "gtm@dembrane.com",
        audiences: ["go_ahead"],
        assetKind: "deck",
        editorialStage: "published",
        partnerKitEligible: true,
      },
      {
        id: RES_DISTRIBUTED,
        slug: "waterboard-case-video",
        resourceType: "commercial",
        ownerEmail: "gtm@dembrane.com",
        audiences: ["go_ahead"],
        assetKind: "video",
        editorialStage: "distributed",
        partnerKitEligible: true,
      },
    ]);

    await db.insert(schema.resource_draft).values([
      {
        resourceId: RES_DOC,
        locale: "en",
        title: "Municipal DPIA Pack",
        bodyMarkdown: "# DPIA",
      },
      {
        resourceId: RES_PARTNER_KIT,
        locale: "en",
        title: "Partner Enablement Deck",
        bodyMarkdown: "# Deck",
      },
      {
        resourceId: RES_DISTRIBUTED,
        locale: "en",
        title: "Waterboard Case Study Video",
        bodyMarkdown: "# Video",
      },
    ]);

    audit = new MemoryStaffAudit();
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-gtm-int");
      c.set("principal", principal);
      await next();
    });
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code, detail: err.message }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    app.route("/", createStaffGtmRoutes({ db, staffAudit: audit, clock: () => NOW }));
  });

  afterAll(async () => {
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("migration 0082 is idempotent and DB CHECK rejects org_relation self-links", async () => {
    const migrationSql = readFileSync(
      join(import.meta.dir, "../../db/migrations/0082_expand_gtm_workflow.sql"),
      "utf8",
    );
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    const raw = connect(url, { max: 1, onnotice: () => {} });
    try {
      for (const stmt of migrationSql
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean)) {
        await raw.unsafe(stmt);
      }

      let failedCode: string | undefined;
      try {
        await raw`
          insert into org_relation (id, source_org_id, target_org_id, relation_kind)
          values (${n("9a", 1)}::uuid, ${UTR_1}::uuid, ${UTR_1}::uuid, 'introduced_by')
        `;
      } catch (err) {
        failedCode = (err as { code?: string }).code;
      }
      expect(failedCode).toBe("23514");
    } finally {
      await raw.end();
    }
  });

  test("gates GTM routes on staff:accounts policy and audits requests", async () => {
    expect((await call("GET", "/overview", undefined, NON_STAFF)).status).toBe(403);
    expect((await call("GET", "/overview", undefined, STAFF_NO_ACCOUNTS)).status).toBe(403);

    const before = audit.entries.length;
    const res = await call("GET", "/overview", undefined, STAFF_ACCOUNTS);
    expect(res.status).toBe(200);
    expect(audit.entries.length).toBe(before + 1);
    expect(audit.entries.at(-1)?.permission).toBe("staff:accounts");
  });

  test("migration 0082 defaults apply cleanly on partner_profile and resource_item", async () => {
    const res = await call("GET", "/overview");
    expect(res.status).toBe(200);

    const activePartner = res.json.partners.find(
      (p: { org_id: string }) => p.org_id === PARTNER_ACTIVE,
    );
    expect(activePartner).toBeDefined();
    expect(activePartner.default_commission_bps).toBe(0);
    expect(activePartner.enablement_stage).toBe("identified");
    expect(activePartner.financing_model).toBe("infra_split");
    expect(activePartner.certified_practitioners).toBe(1);
    // Reached UTR_1, UTR_3, SHARED_ONLY_CLIENT (3); active = UTR_1, UTR_3 (2, NOT SHARED_ONLY_CLIENT!)
    expect(activePartner.clients_reached).toBe(3);
    expect(activePartner.active_clients).toBe(2);
    expect(activePartner.activation_rate_pct).toBe(66.7);

    const docAsset = res.json.media_assets.find((a: { id: string }) => a.id === RES_DOC);
    expect(docAsset).toMatchObject({
      slug: "municipal-dpia-pack",
      title: "Municipal DPIA Pack",
      category: "assessment",
      asset_kind: "document",
      editorial_stage: "published",
      external_url: null,
      partner_kit_eligible: false,
      audience: "privacy_ai, it_security",
    });
  });

  test("org_relation CRUD rejects self-links, enforces org existence, and updates cluster bridges & warm win rate", async () => {
    // Reject self-link at route level
    const selfRes = await call("POST", "/relations", {
      source_org_id: UTR_1,
      target_org_id: UTR_1,
      relation_kind: "introduced_by",
    });
    expect(selfRes.status).toBe(400);

    // Reject unknown org
    const missingOrg = await call("POST", "/relations", {
      source_org_id: UTR_1,
      target_org_id: n("99", 99),
      relation_kind: "introduced_by",
    });
    expect(missingOrg.status).toBe(404);

    // Create two peer bridges inside NL/Utrecht/municipality:
    // UTR_1 -> UTR_2 (won), UTR_1 -> UTR_4 (has 1 lost decided deal)
    const rel1 = await call("POST", "/relations", {
      source_org_id: UTR_1,
      target_org_id: UTR_2,
      relation_kind: "introduced_by",
      intermediary_mode: "direct_unmediated",
      deal_id: DEAL_UTR_2,
      notes: "Policy advisor intro",
    });
    expect(rel1.status).toBe(201);
    expect(rel1.json.relation).toMatchObject({
      source_org_id: UTR_1,
      source_org_name: "Gemeente Utrecht",
      target_org_id: UTR_2,
      target_org_name: "Gemeente Amersfoort",
      relation_kind: "introduced_by",
      intermediary_mode: "direct_unmediated",
      deal_id: DEAL_UTR_2,
      confidence: "verified",
      provenance: "staff_logged",
    });

    const rel2 = await call("POST", "/relations", {
      source_org_id: UTR_1,
      target_org_id: UTR_4,
      relation_kind: "shared_dpia",
    });
    expect(rel2.status).toBe(201);

    // Check cluster tipping status, active bridges, and warm win rate
    const ov = await call("GET", "/overview");
    expect(ov.status).toBe(200);
    expect(ov.json.kpis.tipping_clusters).toBe(1);

    const utrecht = ov.json.clusters.find(
      (c: { region: string; sector: string }) =>
        c.region === "Utrecht" && c.sector === "municipality",
    );
    expect(utrecht).toMatchObject({
      country_code: "NL",
      region: "Utrecht",
      sector: "municipality",
      won_peers: 3,
      open_deals: 1,
      decided_deals: 5, // 3 new_logo won + 1 expansion won + 1 lost
      warm_win_rate_pct: 80, // 4 warm won / 5 warm decided
      active_bridges: 2,
      status: "tipping",
    });

    const brabant = ov.json.clusters.find((c: { region: string }) => c.region === "Brabant");
    expect(brabant).toMatchObject({
      won_peers: 1,
      status: "emerging",
    });

    const gelderland = ov.json.clusters.find((c: { region: string }) => c.region === "Gelderland");
    expect(gelderland).toMatchObject({
      region: "Gelderland",
      sector: "unknown",
      won_peers: 0,
      status: "cold",
    });

    // Delete second relation
    const del = await call("DELETE", `/relations/${rel2.json.relation.id}`);
    expect(del.status).toBe(200);
    expect(del.json).toEqual({ deleted: true, id: rel2.json.relation.id });

    // Second delete returns 404
    expect((await call("DELETE", `/relations/${rel2.json.relation.id}`)).status).toBe(404);
  });

  test("gtm_acquisition_cost CRUD & trailing-12m CAC / payback economics", async () => {
    // Add EUR 8,500 spend on peer_referral (which has 2 new_logos, 1 expansion, EUR 28,000 new ARR)
    const c1 = await call("POST", "/costs", {
      period_month: "2026-10",
      cost_category: "peer_roundtable",
      channel: "peer_referral",
      cluster: "NL:Utrecht:municipality",
      amount_cents: 850_000, // EUR 8,500
      hours_spent: 16.5,
      notes: "Utrecht municipal roundtable",
    });
    expect(c1.status).toBe(201);
    expect(c1.json.cost).toMatchObject({
      period_month: "2026-10-01",
      cost_category: "peer_roundtable",
      channel: "peer_referral",
      amount_cents: 850_000,
      currency: "EUR",
      hours_spent: 16.5,
      partner_org_name: null,
    });

    // Add EUR 3,000 spend linked to PARTNER_ACTIVE
    const c2 = await call("POST", "/costs", {
      period_month: "2026-11-01",
      cost_category: "partner_enablement",
      channel: "partner_codelivery",
      partner_org_id: PARTNER_ACTIVE,
      training_session_id: TRAINING_SESS,
      amount_cents: 300_000, // EUR 3,000
    });
    expect(c2.status).toBe(201);
    expect(c2.json.cost.partner_org_name).toBe("KPMG Public Advisory");

    // Add old spend (> 12 months ago): appears in costs list, excluded from 12m economics
    const cOld = await call("POST", "/costs", {
      period_month: "2025-05-01",
      cost_category: "legacy_event",
      channel: "peer_referral",
      amount_cents: 500_000,
    });
    expect(cOld.status).toBe(201);

    const ov = await call("GET", "/overview");
    expect(ov.status).toBe(200);

    const peer = ov.json.channel_economics.find(
      (r: { channel: string }) => r.channel === "peer_referral",
    );
    // spend = 8500, new_logos = 2, expansion_deals = 1, new_arr = 28000
    // cac = 8500 / 2 = 4250; payback = 8500 / ((28000/12)*0.85) = 4.3 months
    expect(peer).toEqual({
      channel: "peer_referral",
      spend_eur: 8500,
      new_logos: 2,
      expansion_deals: 1,
      new_arr_eur: 28000,
      cac_eur: 4250,
      payback_months: 4.3,
    });

    // Total 12m spend = 8500 + 3000 = 11500; total 12m new_logos = 4 (UTR_1, UTR_2, UTR_3, BRA_1)
    // blended CAC = 11500 / 4 = 2875; total new ARR = 28000 + 6000 + 10000 = 44000
    // payback = 11500 / ((44000/12)*0.85) = 3.7 months
    expect(ov.json.kpis).toMatchObject({
      total_acquisition_spend_eur: 11500,
      new_logos_12m: 4,
      blended_cac_eur: 2875,
      payback_months: 3.7,
    });

    // Delete the old cost entry
    const del = await call("DELETE", `/costs/${cOld.json.cost.id}`);
    expect(del.status).toBe(200);
    expect(del.json).toEqual({ deleted: true, id: cOld.json.cost.id });
    expect((await call("DELETE", `/costs/${cOld.json.cost.id}`)).status).toBe(404);
  });

  test("PATCH partner playbook and resource editorial endpoints update state and KPIs", async () => {
    const pRes = await call("PATCH", `/partners/${PARTNER_ACTIVE}/playbook`, {
      enablement_stage: "repeatable",
      financing_model: "reseller_bundle",
    });
    expect(pRes.status).toBe(200);
    expect(pRes.json.partner).toMatchObject({
      org_id: PARTNER_ACTIVE,
      enablement_stage: "repeatable",
      financing_model: "reseller_bundle",
    });

    // Reject empty playbook patch
    expect((await call("PATCH", `/partners/${PARTNER_ACTIVE}/playbook`, {})).status).toBe(400);
    // 404 unknown partner
    expect(
      (
        await call("PATCH", `/partners/${n("99", 1)}/playbook`, {
          enablement_stage: "signed",
        })
      ).status,
    ).toBe(404);

    // Update resource editorial metadata -> move RES_DOC into 'review' (editorial pipeline)
    const rRes = await call("PATCH", `/resources/${RES_DOC}/editorial`, {
      asset_kind: "training_pack",
      editorial_stage: "review",
      external_url: "https://dembrane.com/packs/municipal-dpia",
      partner_kit_eligible: true,
    });
    expect(rRes.status).toBe(200);
    expect(rRes.json.asset).toMatchObject({
      id: RES_DOC,
      asset_kind: "training_pack",
      editorial_stage: "review",
      external_url: "https://dembrane.com/packs/municipal-dpia",
      partner_kit_eligible: true,
    });

    const ov = await call("GET", "/overview");
    expect(ov.json.kpis.pipeline_media_assets).toBe(1);
    expect(ov.json.kpis.active_partner_hubs).toBe(1);
  });

  test("3 GTM policy automations sync and execute cleanly against Postgres", async () => {
    await syncAutomationsToDb(database.db, AUTOMATIONS, NOW);
    const runDeps = { db: database.db, services: { communications: null }, now: () => NOW };

    // 1. gtm-expansion-signal: UTR_1 has 4 active real members & no open expansion deal;
    //    SHARED_ONLY_CLIENT (shared ws only) and ALREADY_EXPANDING_ORG (open expansion deal) are excluded.
    const expRun = await runAutomation(runDeps, "gtm-expansion-signal", {
      trigger: "manual",
      dryRun: false,
      actorUserId: STAFF_USER,
      input: {},
    });
    expect(expRun.run.status).toBe("succeeded");
    expect(expRun.impact.affected_count).toBe(1);
    expect(expRun.impact.items[0]?.entity_id).toBe(UTR_1);

    // 2. gtm-partner-enablement-stalled: PARTNER_STALLED has been in 'training' since Oct 15 (>30d);
    //    PARTNER_ACTIVE is now 'repeatable' so excluded.
    const stalledRun = await runAutomation(runDeps, "gtm-partner-enablement-stalled", {
      trigger: "manual",
      dryRun: false,
      actorUserId: STAFF_USER,
      input: {},
    });
    expect(stalledRun.run.status).toBe("succeeded");
    expect(stalledRun.impact.affected_count).toBe(1);
    expect(stalledRun.impact.items[0]?.entity_id).toBe(PARTNER_STALLED);

    // 3. gtm-content-distribution-nudge: RES_PARTNER_KIT is partner_kit_eligible & published;
    //    RES_DOC is 'review' and RES_DISTRIBUTED is 'distributed' so both excluded.
    const nudgeRun = await runAutomation(runDeps, "gtm-content-distribution-nudge", {
      trigger: "manual",
      dryRun: false,
      actorUserId: STAFF_USER,
      input: {},
    });
    expect(nudgeRun.run.status).toBe("succeeded");
    expect(nudgeRun.impact.affected_count).toBe(1);
    expect(nudgeRun.impact.items[0]?.entity_id).toBe(RES_PARTNER_KIT);
  });

  test("channel economics uses the first dated plan win, actual added revenue and contemporaneous euro spend", async () => {
    const db = database.db;
    const before = (await call("GET", "/overview")).json;
    const existing = {
      orgId: UTR_1,
      acquisitionChannel: "peer_referral",
      stage: "won",
      name: "Additional deal",
      expectedValueCents: 9000000,
      wonAt: new Date("2026-12-01T10:00:00Z"),
    };
    await db.insert(schema.account_deal).values([
      { ...existing, id: n("fd", 1) },
      { ...existing, id: n("fd", 2), orgId: GEL_1, kind: "consultancy" },
      { ...existing, id: n("fd", 3), orgId: GEL_1, kind: "training" },
      { ...existing, id: n("fd", 4), orgId: GEL_1, kind: "event" },
      {
        ...existing,
        id: n("fd", 5),
        orgId: GEL_1,
        wonAt: null,
        updatedAt: NOW,
        createdAt: new Date("2024-01-01"),
      },
      { ...existing, id: n("fd", 6), orgId: SHARED_ONLY_CLIENT, wonAt: new Date("2027-01-01") },
      { ...existing, id: n("fd", 7), motion: "renewal" },
    ]);
    for (const [currency, month] of [
      ["USD", "2026-11"],
      ["EUR", "2027-01"],
    ]) {
      expect(
        (
          await call("POST", "/costs", {
            currency,
            period_month: month,
            amount_cents: 500000,
            cost_category: "event",
            channel: "peer_referral",
          })
        ).status,
      ).toBe(201);
    }
    const updated = (await call("GET", "/overview")).json;
    expect(updated.channel_economics).toEqual(before.channel_economics);
    expect(updated.kpis.new_logos_12m).toBe(before.kpis.new_logos_12m);
    await db
      .insert(schema.account_deal)
      .values({ ...existing, id: n("fd", 8), motion: "expansion" });
    const missing = (await call("GET", "/overview")).json;
    expect(missing.kpis.payback_months).toBeNull();
    expect(missing.channel_economics).toContainEqual(
      expect.objectContaining({
        channel: "peer_referral",
        new_arr_eur: null,
        payback_months: null,
      }),
    );
  });
});
