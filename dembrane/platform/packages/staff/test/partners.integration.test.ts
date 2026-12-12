import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { connect, createDb, migrate, schema } from "@dembrane/db";
import { type StaffPartnersStorage, staffPartnersStorage } from "../src/partners-storage";

// The partner queries against Postgres: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_partners_${process.pid}`;

const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const KPMG = n("b0", 1);
const BERENSCHOT = n("b0", 2);
const UTRECHT = n("b0", 3);
const STAFF_SHARED = n("b0", 4);
const ACCOUNT = n("ba", 1);
const PIETER = n("a0", 1);
const SANNE = n("a0", 2);
const FORMER = n("a0", 3);
const LAPSED = n("a0", 4);
const W_KPMG_CLIENT = n("c0", 1);
const W_BILLED_TO_BERENSCHOT = n("c0", 2);
const W_KPMG_HANDOFF = n("c0", 3);
const W_SHARED_UTRECHT = n("c0", 4);
const W_SHARED_KPMG = n("c0", 5);
const W_UTRECHT_OWN = n("c0", 6);
const NOW = "2026-12-09T10:00:00.000Z";

run("partners against Postgres", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let storage: StaffPartnersStorage;

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    const db = database.db;
    storage = staffPartnersStorage(db);

    await db.insert(schema.org).values([
      { id: KPMG, name: "KPMG Public Advisory NL", is_partner: true },
      // A partner by its profile alone.
      { id: BERENSCHOT, name: "Berenschot Participatie" },
      { id: UTRECHT, name: "Gemeente Utrecht" },
      { id: STAFF_SHARED, name: "dembrane (staff shared)" },
    ]);
    await db.insert(schema.partner_profile).values([
      { orgId: KPMG, tier: "strategic" },
      { orgId: BERENSCHOT, tier: "certified" },
    ]);
    await db.insert(schema.billing_account).values({ id: ACCOUNT });
    const ws = (id: string, org_id: string, name: string, extra: Record<string, unknown> = {}) => ({
      id,
      org_id,
      name,
      billing_account_id: ACCOUNT,
      ...extra,
    });
    await db.insert(schema.workspace).values([
      ws(W_KPMG_CLIENT, KPMG, "Dijkversterking", { usage_context: "external" }),
      ws(W_BILLED_TO_BERENSCHOT, UTRECHT, "Omgevingsvisie", { billed_to_team_id: BERENSCHOT }),
      ws(W_KPMG_HANDOFF, KPMG, "Burgerberaad", {
        usage_context: "external",
        handoff_status: "pending",
        handoff_target_team_id: UTRECHT,
      }),
      // dembrane's own shared workspaces with a customer: external, but no partner's.
      ws(W_SHARED_UTRECHT, STAFF_SHARED, "dembrane x Gemeente Utrecht", {
        usage_context: "external",
      }),
      ws(W_SHARED_KPMG, STAFF_SHARED, "dembrane x KPMG Public Advisory NL", {
        usage_context: "external",
      }),
      ws(W_UTRECHT_OWN, UTRECHT, "Utrecht intern"),
    ]);

    await db.insert(schema.app_user).values([
      { id: PIETER, email: "pieter@kpmg.test", display_name: "Pieter Janssen" },
      { id: SANNE, email: "sanne@utrecht.test", display_name: "Sanne Bakker" },
      { id: FORMER, email: "former@utrecht.test", display_name: "Former Colleague" },
      { id: LAPSED, email: "lapsed@kpmg.test", display_name: "Lapsed Licence" },
    ]);
    const member = (i: number, org_id: string, user_id: string, deleted_at?: string) => ({
      id: n("b1", i),
      org_id,
      user_id,
      role: "member",
      ...(deleted_at && { deleted_at }),
    });
    await db.insert(schema.org_membership).values([
      member(1, KPMG, PIETER),
      // Certified through Utrecht, and a member of KPMG too: the certificate travels.
      member(2, UTRECHT, SANNE),
      member(3, KPMG, SANNE),
      // Left KPMG: no longer one of its practitioners.
      member(4, UTRECHT, FORMER),
      member(5, KPMG, FORMER, "2026-11-01T00:00:00.000Z"),
      member(6, KPMG, LAPSED),
    ]);
    const licence = (i: number, app_user_id: string, org_id: string, expires_at: string) => ({
      id: n("d0", i),
      app_user_id,
      org_id,
      status: "active",
      certificate_code: `DEM-2026-${i}`,
      completed_at: "2026-06-01T00:00:00.000Z",
      expires_at,
    });
    await db
      .insert(schema.training_license)
      .values([
        licence(1, PIETER, KPMG, "2027-06-01T00:00:00.000Z"),
        licence(2, SANNE, UTRECHT, "2027-06-01T00:00:00.000Z"),
        licence(3, FORMER, UTRECHT, "2027-06-01T00:00:00.000Z"),
        licence(4, LAPSED, UTRECHT, "2026-06-01T00:00:00.000Z"),
      ]);
  });

  afterAll(async () => {
    await database?.close?.();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("a certificate counts for every partner its holder is a member of", async () => {
    const directory = await storage.listPartnerDirectory({}, NOW);
    const count = (orgId: string) =>
      directory.find((p) => p.org_id === orgId)?.certified_practitioners_count;
    // Pieter (paid by KPMG) and Sanne (paid by Utrecht, a KPMG member). Not the colleague
    // who left, and not the lapsed licence.
    expect(count(KPMG)).toBe(2);
    expect(count(BERENSCHOT)).toBe(0);

    const kpmg = await storage.getPartner360(KPMG, NOW);
    expect(kpmg?.partner.certified_practitioners_count).toBe(2);
    expect(kpmg?.practitioners.map((p) => [p.display_name, p.status]).sort()).toEqual([
      ["Lapsed Licence", "expired"],
      ["Pieter Janssen", "active"],
      ["Sanne Bakker", "active"],
    ]);
    // Sanne is listed once per partner she belongs to, never for one she does not.
    const berenschot = await storage.getPartner360(BERENSCHOT, NOW);
    expect(berenschot?.practitioners).toEqual([]);
  });

  test("managed workspaces are the partners' own: the list and the counts agree", async () => {
    const directory = await storage.listPartnerDirectory({}, NOW);
    const counted = directory.reduce((sum, p) => sum + p.managed_workspaces_count, 0);
    const listed = await storage.listManagedWorkspaces({});
    expect(listed.map((w) => w.workspace_id).sort()).toEqual([
      W_KPMG_CLIENT,
      W_BILLED_TO_BERENSCHOT,
      W_KPMG_HANDOFF,
    ]);
    expect(listed).toHaveLength(counted);
    // dembrane's shared workspaces are external too, but belong to no partner.
    expect(listed.some((w) => w.workspace_name.startsWith("dembrane x"))).toBe(false);

    const ofKpmg = await storage.listManagedWorkspaces({ partner_org_id: KPMG });
    expect(ofKpmg.map((w) => w.workspace_id).sort()).toEqual([W_KPMG_CLIENT, W_KPMG_HANDOFF]);
    const pending = await storage.listManagedWorkspaces({ handoff_state: "handoff_pending" });
    expect(pending.map((w) => w.workspace_id)).toEqual([W_KPMG_HANDOFF]);
  });
});
