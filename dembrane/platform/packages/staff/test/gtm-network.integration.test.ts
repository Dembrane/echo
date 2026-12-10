import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { MemoryStaffAudit } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import { connect, createDb, migrate, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import {
  buildNetwork,
  createStaffGtmRoutes,
  type GtmNetwork,
  momentumSeries,
  touchDomains,
} from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_gtm_network_${process.pid}`;
const NOW = new Date("2026-12-10T10:00:00.000Z");
const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const key = (id: string) => createHash("sha256").update(id).digest("hex");

describe("network helpers", () => {
  test("touchDomains keeps outside organisations only, and drops mass mail", () => {
    expect(
      touchDomains(["A@Utrecht.nl", "staff@dembrane.com", "x@gmail.com", "www.zeist.nl", "bad"]),
    ).toEqual(["utrecht.nl", "zeist.nl"]);
    expect(touchDomains(["staff@dembrane.com", "b@gmail.com"])).toBeNull();
    expect(touchDomains(Array.from({ length: 9 }, (_, i) => `a@org${i}.nl`))).toBeNull();
  });

  test("momentum decays by half every half-life and adds new activity", () => {
    expect(momentumSeries([4, 0, 0, 0, 0], 1)).toEqual([4, 2, 1, 0.5, 0.25]);
    expect(momentumSeries([0, 2, 2], 1)).toEqual([0, 2, 3]);
  });

  test("a prospect linked to two customers ranks above one linked to none", () => {
    const net = buildNetwork(
      {
        orgs: [
          { id: "c1", name: "Customer 1", is_customer: true },
          { id: "c2", name: "Customer 2", is_customer: true },
          { id: "p1", name: "Prospect", is_customer: false },
        ],
        orgDomains: [
          { org_id: "c1", domain: "c1.nl", people: 2 },
          { org_id: "c2", domain: "c2.nl", people: 1 },
          { org_id: "p1", domain: "p1.nl", people: 1 },
        ],
        sharedPeople: [{ a: "c2", b: "p1", people: 1 }],
        relations: [],
        touchLinks: [{ source: "meeting", domains: ["c1.nl", "p1.nl"] }],
        domainActivity: [
          { domain: "c1.nl", week: 3, n: 1 },
          { domain: "p1.nl", week: 3, n: 1 },
          { domain: "lone.nl", week: 3, n: 1 },
        ],
        orgActivity: [],
      },
      4,
    );
    expect(net.nodes.map((x) => [x.key, x.customer_links])).toEqual([
      ["p1", 2],
      ["domain:lone.nl", 0],
      ["c1", 0],
      ["c2", 0],
    ]);
    expect(net.groups[0]).toMatchObject({ size: 3, customers: 2 });
  });
});

test("two tight triangles joined by one link are two communities, and links keep their kind", () => {
  const ids = ["a1", "a2", "a3", "b1", "b2", "b3"];
  const rel = (a: string, b: string, kind = "partner_of") => ({ a, b, kind });
  const net = buildNetwork(
    {
      orgs: ids.map((id) => ({
        id,
        name: id,
        is_customer: id === "a1",
        account_stage: "prospect",
      })),
      orgDomains: [],
      sharedPeople: [],
      relations: [
        rel("a1", "a2"),
        rel("a2", "a3"),
        rel("a1", "a3"),
        rel("b1", "b2"),
        rel("b2", "b3"),
        rel("b1", "b3"),
        rel("a3", "b1", "client_of"),
      ],
      touchLinks: [],
      domainActivity: [],
      orgActivity: [],
    },
    4,
  );
  const community = new Map(net.nodes.map((n) => [n.key, n.community]));
  expect(new Set(["a1", "a2", "a3"].map((k) => community.get(k))).size).toBe(1);
  expect(new Set(["b1", "b2", "b3"].map((k) => community.get(k))).size).toBe(1);
  expect(community.get("a1")).not.toBe(community.get("b1"));
  expect(net.nodes.find((n) => n.key === "a1")?.status).toBe("customer");
  expect(net.edges.find((e) => e.a === "a3" && e.b === "b1")?.kinds).toEqual(["client_of"]);
});

run("GTM network (Postgres)", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;
  let principal: Signed;
  const READER: Signed = {
    appUserId: n("a1", 9),
    directusUserId: n("d1", 9),
    isStaff: true,
    staffPolicies: ["staff:gtm_ingest"],
  };
  const ACCOUNTS: Signed = {
    appUserId: n("a1", 8),
    directusUserId: n("d1", 8),
    isStaff: true,
    staffPolicies: ["staff:accounts"],
  };
  const CUSTOMER = n("0c", 1);
  const PROSPECT = n("0c", 2);

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    const db = database.db;
    await db.insert(schema.app_user).values([
      { id: n("a2", 1), email: "a@utrecht.nl" },
      { id: n("a2", 2), email: "b@zeist.nl" },
    ]);
    await db.insert(schema.org).values([
      { id: CUSTOMER, name: "Gemeente Utrecht", account_stage: "customer" },
      { id: PROSPECT, name: "Gemeente Zeist" },
    ]);
    await db.insert(schema.org_membership).values([
      { id: n("0e", 1), org_id: CUSTOMER, user_id: n("a2", 1), role: "member" },
      { id: n("0e", 2), org_id: PROSPECT, user_id: n("a2", 2), role: "member" },
    ]);

    // Customer activity late on Sunday (UTC) counts in that week, whatever the session zone.
    await db.insert(schema.account_event).values({
      id: n("0f", 1),
      orgId: PROSPECT,
      actorKind: "customer",
      type: "room.viewed",
      createdAt: new Date("2026-11-08T23:30:00Z"),
    });

    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-gtm-net");
      c.set("principal", principal);
      await next();
    });
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code, detail: err.message }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    app.route(
      "/",
      createStaffGtmRoutes({ db, staffAudit: new MemoryStaffAudit(), clock: () => NOW }),
    );
  });

  afterAll(async () => {
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const post = (touches: unknown[]) =>
    app.request("/api/v2/admin/gtm/touches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ touches }),
    });
  const meeting = {
    source: "meeting",
    dedupe_key: key("ical-uid-1@google.com"),
    occurred_at: "2026-11-02T09:00:00Z",
    domains: ["a@utrecht.nl", "b@zeist.nl", "staff@dembrane.com"],
  };

  test("only the reader's permission can send touches", async () => {
    principal = ACCOUNTS;
    expect((await post([meeting])).status).toBe(403);
  });

  test("one meeting seen in two mailboxes is one touch and one link, and reruns change nothing", async () => {
    principal = READER;
    const first = await post([meeting, { ...meeting }]);
    expect(await first.json()).toEqual({ inserted: 1, skipped: 1 });

    principal = ACCOUNTS;
    const before = (await (
      await app.request("/api/v2/admin/gtm/network?weeks=8")
    ).json()) as GtmNetwork;

    principal = READER;
    expect(await (await post([meeting])).json()).toEqual({ inserted: 0, skipped: 1 });

    principal = ACCOUNTS;
    const after = (await (
      await app.request("/api/v2/admin/gtm/network?weeks=8")
    ).json()) as GtmNetwork;
    expect(after).toEqual(before);
    expect(after.edges).toEqual([{ a: CUSTOMER, b: PROSPECT, weight: 1, kinds: ["meeting"] }]);
    const zeist = after.nodes.find((x) => x.key === PROSPECT);
    expect(zeist).toMatchObject({ customer_links: 1, name: "Gemeente Zeist" });
    // The meeting and the app visit fall in the week of Monday 2026-11-02; momentum decays after.
    const week = after.week_starts.indexOf("2026-11-02");
    expect(after.week_starts).toHaveLength(8);
    expect(zeist?.momentum_weekly).toHaveLength(8);
    expect(zeist?.momentum_weekly[week]).toBe(2);
    expect(zeist?.momentum).toBeLessThan(2);
  });

  test("one organisation's network lists its customer link first", async () => {
    principal = ACCOUNTS;
    const res = await app.request(`/api/v2/admin/gtm/orgs/${PROSPECT}`);
    const body = (await res.json()) as {
      node: { customer_links: number } | null;
      links: { org_id: string; status: string; kinds: string[] }[];
    };
    expect(res.status).toBe(200);
    expect(body.node?.customer_links).toBe(1);
    expect(body.links).toEqual([
      expect.objectContaining({ org_id: CUSTOMER, status: "customer", kinds: ["meeting"] }),
    ]);
    expect((await app.request("/api/v2/admin/gtm/orgs/not-a-uuid")).status).toBe(400);
  });

  test("weeks outside 8 to 260 are refused", async () => {
    principal = ACCOUNTS;
    expect((await app.request("/api/v2/admin/gtm/network?weeks=3")).status).toBe(400);
  });
});
