import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHmac } from "node:crypto";
import { MemoryStaffAudit } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import { connect, createDb, migrate, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  buildNetwork,
  createStaffGtmRoutes,
  type GtmNetwork,
  momentumSeries,
  touchDomains,
} from "../src";
import { decideDomain, ingestTouches, purgeGtmSignals } from "../src/gtm-signal-storage";
import { contactKey, projectGtmSignals, signGtmBatch } from "../src/gtm-signals";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_gtm_network_${process.pid}`;
const NOW = new Date("2026-12-10T10:00:00.000Z");
const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const secret = "synthetic-reader-key-for-integration-only";
const key = (id: string) => createHmac("sha256", secret).update(id).digest("hex");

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
        sharedPeople: [{ a: "c2", b: "p1", people: 1 }],
        relations: [],
        touchLinks: [{ source: "meeting", a: "c1", b: "p1", n: 1 }],
        orgActivity: [
          { org_id: "c1", week: 3, n: 1 },
          { org_id: "p1", week: 3, n: 1 },
        ],
      },
      4,
    );
    expect(net.nodes.map((x) => [x.key, x.customer_links])).toEqual([
      ["p1", 2],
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
    isStaff: false,
    authKind: "staff_api_key",
    apiKey: { kind: "staff_api_key", id: n("ab", 3) },
    staffPolicies: ["staff:gtm_ingest"],
  };
  const ACCOUNTS: Signed = {
    appUserId: n("a1", 8),
    directusUserId: n("d1", 8),
    isStaff: true,
    staffPolicies: ["staff:accounts", "staff:gtm_signals"],
  };
  const REVIEWER: Signed = {
    ...ACCOUNTS,
    staffPolicies: ["staff:gtm_match"],
    staffConfirmed: true,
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

    await db.insert(schema.gtm_domain).values([
      {
        id: n("ba", 1),
        name: "utrecht.nl",
        state: "matched",
        orgId: CUSTOMER,
        firstSeen: "2026-11-01",
        lastSeen: "2026-11-01",
      },
      {
        id: n("ba", 2),
        name: "zeist.nl",
        state: "matched",
        orgId: PROSPECT,
        firstSeen: "2026-11-01",
        lastSeen: "2026-11-01",
      },
    ]);
    // Customer activity late on Sunday (UTC) counts in that week, whatever the session zone.
    await db.insert(schema.account_event).values({
      id: n("0f", 1),
      orgId: PROSPECT,
      actorKind: "customer",
      type: "room.viewed",
      createdAt: new Date("2026-12-06T23:30:00Z"),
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
      createStaffGtmRoutes({
        db,
        staffAudit: new MemoryStaffAudit(),
        clock: () => NOW,
        signalSecret: secret,
      }),
    );
  });

  afterAll(async () => {
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const post = (touches: unknown[], sig?: string) => {
    const body = JSON.stringify({ touches });
    return app.request("/api/v2/admin/gtm/touches", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-gtm-signature": sig ?? signGtmBatch(secret, body),
      },
      body,
    });
  };
  const meeting = {
    kind: "meeting_held" as const,
    dedupe_key: key("occurrence-1"),
    day: "2026-12-03",
    parties: [
      { domain: "utrecht.nl", contacts: [contactKey(secret, "a@utrecht.nl")] },
      { domain: "zeist.nl", contacts: [contactKey(secret, "b@zeist.nl")] },
    ],
  };
  const decide = (id: string, data: object) =>
    app.request(`/api/v2/admin/gtm/domains/${id}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });

  test("network access is human-only and separate from account notes, domain review and service keys", async () => {
    const base = "/api/v2/admin/gtm";
    const network = base + "/network";
    const org = base + "/orgs/" + PROSPECT;
    const signals = org + "/signals";
    for (const who of [
      { ...ACCOUNTS, staffPolicies: ["staff:accounts"] as const },
      REVIEWER,
      READER,
      { ...READER, isStaff: true, staffPolicies: ["staff:accounts", "staff:gtm_signals"] as const },
    ]) {
      principal = who;
      for (const path of [network, org, signals])
        expect((await app.request(path)).status).toBe(403);
    }
    principal = { ...ACCOUNTS, staffPolicies: ["staff:gtm_signals"] };
    for (const path of [network, signals]) {
      const result = await app.request(path);
      expect(result.status).toBe(200);
      expect(result.headers.get("cache-control")).toContain("no-store");
    }
    for (const path of [org, base + "/domains", base + "/overview"])
      expect((await app.request(path)).status).toBe(403);
  });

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
    // The meeting and the app visit fall in the week of Monday 2026-11-30; momentum decays after.
    const week = after.week_starts.indexOf("2026-11-30");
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
  test("the intake refuses dashboard users, broad keys, untrusted batches, addresses, text and out-of-window signals", async () => {
    for (const who of [
      { ...ACCOUNTS, staffPolicies: ["staff:gtm_ingest"] as const },
      { ...READER, staffPolicies: ["staff:gtm_ingest", "staff:accounts"] as const },
      { ...READER, apiKey: { id: n("ac", 1), kind: "legacy" as const } },
    ]) {
      principal = who;
      expect((await post([meeting])).status).toBe(403);
    }
    principal = READER;
    expect((await post([meeting], "0".repeat(64))).status).toBe(403);
    for (const extra of [
      { subject: "private" },
      { day: "2026-12-11" },
      { day: "2026-11-26" },
      { parties: [{ domain: "name@company.nl", contacts: [] }] },
      { parties: [{ domain: "company.nl", contacts: ["person@company.nl"] }] },
      { occurred_at: NOW.toISOString() },
      { day: "2026-02-31" },
      { dedupe_key: "raw id" },
    ]) {
      const res = await post([{ ...meeting, ...extra }]);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain("company.nl");
    }
    expect((await app.request("/api/v2/admin/gtm/network")).status).toBe(403);
    expect((await app.request("/api/v2/admin/gtm/domains")).status).toBe(403);
  });
  test("booking and occurrence count on different days, matching contacts once and adding one pair per phase", async () => {
    const calendar = {
      source: "meeting" as const,
      bookedAt: new Date("2026-12-08T09:00:00Z"),
      startsAt: new Date("2026-12-10T09:00:00Z"),
      stableId: "ical/instance",
      cancelled: false,
      externalAddresses: [
        "A@utrecht.nl",
        "a@utrecht.nl",
        "b@zeist.nl",
        "second@utrecht.nl",
        "us@dembrane.com",
      ],
    };
    const yesterday = new Date("2026-12-09T23:59:59Z");
    const booked = projectGtmSignals(secret, calendar, new Date("2026-12-07"), yesterday);
    const held = projectGtmSignals(secret, calendar, yesterday, NOW);
    expect(booked.map((t) => [t.day, t.kind])).toEqual([["2026-12-08", "meeting_booked"]]);
    expect(held.map((t) => [t.day, t.kind])).toEqual([["2026-12-10", "meeting_held"]]);
    expect(projectGtmSignals(secret, { ...calendar, cancelled: true }, yesterday, NOW)).toEqual([]);
    expect(
      projectGtmSignals(secret, { ...calendar, startsAt: new Date("2026-12-14") }, yesterday, NOW),
    ).toEqual([]);
    expect(
      projectGtmSignals(secret, { ...calendar, bookedAt: calendar.startsAt }, yesterday, NOW),
    ).toHaveLength(2);
    expect(JSON.stringify([...booked, ...held])).not.toMatch(/@|ical|09:00/);
    principal = READER;
    const replies = await Promise.all([post([...booked, ...held]), post([...booked, ...held])]);
    const counts = await Promise.all(
      replies.map(async (r) => ((await r.json()) as { inserted: number }).inserted),
    );
    expect(counts.sort()).toEqual([0, 2]);
    const url = `/api/v2/admin/gtm/orgs/${CUSTOMER}/signals`;
    expect((await app.request(url)).status).toBe(403);
    principal = ACCOUNTS;
    const res = await app.request(url);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const out = (await res.json()) as {
      days: { day: string; kind: string; n: number }[];
      contacts: unknown[];
    };
    expect(out.days.map((r) => [r.day, r.kind, r.n])).toEqual([
      ["2026-12-03", "meeting_held", 1],
      ["2026-12-08", "meeting_booked", 1],
      ["2026-12-10", "meeting_held", 1],
    ]);
    expect(out.contacts).toEqual([expect.objectContaining({ id: n("a2", 1), total: 3 })]);
    expect(JSON.stringify(out)).not.toMatch(/@|contact_key|dedupe_key|[0-9a-f]{64}/);
    expect((await database.db.select().from(schema.gtm_pair_daily)).length).toBe(3);
  });
  test("unknown domains are review-only. Matching retains history and ignoring deletes signal rows", async () => {
    const db = database.db;
    const item = {
      source: "email" as const,
      stableId: "email-2",
      direction: "in" as const,
      sentAt: NOW,
      externalAddresses: [
        "a@utrecht.nl",
        "x@newco.test",
        "other@noise.test",
        "sales@sub.dembrane.com",
        "test@gmail.com",
      ],
    };
    const touches = projectGtmSignals(secret, item, new Date("2026-12-09"), NOW);
    principal = READER;
    expect((await post(touches)).status).toBe(200);
    const list = () => app.request("/api/v2/admin/gtm/domains");
    principal = ACCOUNTS;
    expect((await list()).status).toBe(403);
    expect(await (await app.request("/api/v2/admin/gtm/network")).text()).not.toMatch(
      /newco|noise|sub.dembrane|gmail/,
    );
    principal = REVIEWER;
    const { domains } = (await (await list()).json()) as {
      domains: { id: string; name: string }[];
    };
    expect(domains.map((x) => x.name).sort()).toEqual(["newco.test", "noise.test"]);
    const id = domains.find((d) => d.name === "newco.test")!.id;
    const ignored = domains.find((d) => d.name === "noise.test")!.id;
    const orgId = n("0c", 3);
    await db.insert(schema.org).values({ id: orgId, name: "New customer" });
    const match = { action: "match", org_id: orgId };
    principal = { ...ACCOUNTS, authKind: "staff_api_key", staffPolicies: ["staff:gtm_match"] };
    expect((await decide(id, match)).status).toBe(403);
    principal = { ...REVIEWER, staffConfirmed: false };
    const locked = await decide(id, match);
    expect(locked.status).toBe(403);
    expect(await locked.json()).toMatchObject({ code: "staff.confirmation_required" });
    principal = REVIEWER;
    expect((await decide(id, match)).status).toBe(200);
    expect((await decide(id, { action: "ignore" })).status).toBe(409);
    expect((await decide(ignored, { action: "ignore" })).status).toBe(200);
    expect(await (await list()).json()).toEqual({ domains: [] });
    principal = ACCOUNTS;
    const net = (await (await app.request("/api/v2/admin/gtm/network")).json()) as GtmNetwork;
    expect(net.edges).toContainEqual({ a: CUSTOMER, b: orgId, weight: 1, kinds: ["email"] });
    expect(
      await db
        .select()
        .from(schema.gtm_activity_daily)
        .where(eq(schema.gtm_activity_daily.domainId, ignored)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.gtm_contact_daily)
        .where(eq(schema.gtm_contact_daily.domainId, ignored)),
    ).toHaveLength(0);
    expect(
      await db.execute(
        sql`select * from gtm_pair_daily where domain_id=${ignored} or other_id=${ignored}`,
      ),
    ).toHaveLength(0);
  });
  test("one org with two approved domains counts once and old pairs never link outside the window", async () => {
    const db = database.db;
    const alias = n("ab", 7);
    await db.insert(schema.gtm_domain).values({
      id: alias,
      name: "utrecht.test",
      state: "matched",
      orgId: CUSTOMER,
      firstSeen: "2026-12-01",
      lastSeen: "2026-12-01",
    });
    await ingestTouches(
      db,
      [
        {
          ...meeting,
          dedupe_key: key("alias"),
          day: "2026-12-10",
          kind: "email_out",
          parties: [...meeting.parties, { domain: "utrecht.test", contacts: [key("new-person")] }],
        },
      ],
      NOW,
    );
    const rows = await db
      .select()
      .from(schema.gtm_activity_daily)
      .where(eq(schema.gtm_activity_daily.kind, "email_out"));
    expect(rows).toHaveLength(2);
    const pairs = await db
      .select()
      .from(schema.gtm_pair_daily)
      .where(eq(schema.gtm_pair_daily.kind, "email_out"));
    expect(pairs).toHaveLength(1);
    const orgId = n("0c", 4),
      old = n("bb", 4);
    await db.insert(schema.org).values({ id: orgId, name: "Old lead" });
    await db.insert(schema.gtm_domain).values({
      id: old,
      name: "old.test",
      state: "matched",
      orgId,
      firstSeen: "2026-09-01",
      lastSeen: "2026-09-01",
    });
    await db
      .insert(schema.gtm_pair_daily)
      .values({ day: "2026-09-01", domainId: n("ba", 1), otherId: old, kind: "email_in", n: 25 });
    principal = ACCOUNTS;
    const network = async (weeks: number) =>
      (await (await app.request(`/api/v2/admin/gtm/network?weeks=${weeks}`)).json()) as GtmNetwork;
    expect((await network(8)).edges.some((e) => e.b === orgId)).toBe(false);
    expect((await network(26)).edges.some((e) => e.b === orgId)).toBe(true);
  });
  test("the previous four weeks remain comparable and a late alias does not add a second signal", async () => {
    const db = database.db;
    const day = "2026-11-07";
    const p = meeting.parties[0]!;
    await ingestTouches(
      db,
      [
        {
          ...meeting,
          day,
          kind: "email_in",
          dedupe_key: key("old-alias"),
          parties: [p, { domain: "new-alias.test", contacts: [key("new-person")] }],
        },
      ],
      new Date(day),
    );
    const [alias] = await db
      .select()
      .from(schema.gtm_domain)
      .where(eq(schema.gtm_domain.name, "new-alias.test"));
    // Review while the candidate is still inside its 30-day window.
    await decideDomain(
      db,
      alias!.id,
      { action: "match", org_id: CUSTOMER },
      new Date("2026-11-12"),
    );
    principal = ACCOUNTS;
    const url = `/api/v2/admin/gtm/orgs/${CUSTOMER}/signals`;
    const summary = (await (await app.request(url)).json()) as {
      previous_total: number;
      contacts: unknown[];
    };
    expect(summary.previous_total).toBe(1);
    expect(summary.contacts).toEqual([
      expect.objectContaining({ id: n("a2", 1), previous_total: 1 }),
    ]);
  });

  test("a reviewed prospect can join the network before having an account, then merge into one without duplicate edges", async () => {
    const db = database.db;
    await ingestTouches(
      db,
      [
        {
          ...meeting,
          dedupe_key: key("discovery"),
          parties: [meeting.parties[0]!, { domain: "newnetwork.test", contacts: [] }],
        },
      ],
      NOW,
    );
    const [domain] = await db
      .select()
      .from(schema.gtm_domain)
      .where(eq(schema.gtm_domain.name, "newnetwork.test"));
    const id = domain!.id;
    const before = (await db.select().from(schema.org)).length;
    principal = REVIEWER;
    expect((await decide(id, { action: "prospect", name: "newnetwork.test" })).status).toBe(400);
    for (const name of ["person@newnetwork.test", "\n"])
      expect((await decide(id, { action: "prospect", name })).status).toBe(422);
    expect((await decide(id, { action: "prospect", name: "Municipal Network" })).status).toBe(200);
    expect((await decide(id, { action: "ignore" })).status).toBe(409);
    expect((await db.select().from(schema.org)).length).toBe(before);
    expect(
      await (await app.request("/api/v2/admin/gtm/domains?state=prospect")).json(),
    ).toMatchObject({ domains: [{ id, prospect_name: "Municipal Network" }] });
    principal = ACCOUNTS;
    const network = async () =>
      (await (await app.request("/api/v2/admin/gtm/network")).json()) as GtmNetwork;
    const net = await network();
    expect(net.nodes).toContainEqual(
      expect.objectContaining({
        key: `prospect:${id}`,
        org_id: null,
        name: "Municipal Network",
        customer_links: 1,
      }),
    );
    expect(JSON.stringify(net)).not.toContain("newnetwork.test");
    principal = REVIEWER;
    expect(
      (await decide(id, { action: "match", org_id: PROSPECT, expected_state: "prospect" })).status,
    ).toBe(200);
    principal = ACCOUNTS;
    const merged = await network();
    expect(merged.nodes.some((n) => n.key === `prospect:${id}`)).toBe(false);
    expect(merged.edges.filter((e) => e.a === CUSTOMER && e.b === PROSPECT)).toHaveLength(1);
  });

  test("the reviewer can move beyond the oldest twenty and a stale candidate is never approved", async () => {
    const db = database.db;
    await db.insert(schema.gtm_domain).values(
      Array.from({ length: 22 }, (_, i) => ({
        id: n("dd", i + 1),
        name: `queue${i}.test`,
        firstSeen: i === 0 ? "2026-10-01" : "2026-12-01",
        lastSeen: "2026-12-01",
      })),
    );
    principal = REVIEWER;
    const url = "/api/v2/admin/gtm/domains";
    const first = (await (await app.request(url)).json()) as {
      domains: { id: string }[];
      next: string;
    };
    expect(first.domains).toHaveLength(20);
    const second = (await (
      await app.request(`${url}?after=${encodeURIComponent(first.next)}`)
    ).json()) as { domains: { id: string }[] };
    expect(second.domains.map((row) => row.id)).toEqual([n("dd", 22)]);
    expect((await app.request(`${url}?after=not-a-cursor`)).status).toBe(400);
    expect((await decide(n("dd", 1), { action: "match", org_id: CUSTOMER })).status).toBe(404);
  });

  test("replay tokens expire separately. Older events cannot be replayed and contact retention leaves org totals", async () => {
    const db = database.db;
    expect(await db.select().from(schema.gtm_seen)).not.toHaveLength(0);
    const later = new Date("2027-04-04");
    await purgeGtmSignals(db, new Date("2027-01-02"));
    expect(
      await db
        .select()
        .from(schema.gtm_contact_daily)
        .where(eq(schema.gtm_contact_daily.day, "2026-11-07")),
    ).toHaveLength(0);
    expect(await db.select().from(schema.gtm_contact_daily)).not.toHaveLength(0);
    await purgeGtmSignals(db, later);
    expect(await db.select().from(schema.gtm_seen)).toHaveLength(0);
    expect(await db.select().from(schema.gtm_contact_daily)).toHaveLength(0);
    expect(await db.select().from(schema.gtm_activity_daily)).not.toHaveLength(0);
    await expect(ingestTouches(db, [meeting], later)).rejects.toThrow("14-day");
    expect(await db.execute(sql`select to_regclass('public.gtm_touch') as old`)).toMatchObject([
      { old: null },
    ]);
  });
});
