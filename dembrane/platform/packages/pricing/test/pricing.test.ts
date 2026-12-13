import { afterAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage } from "@dembrane/storage";
import { Hono } from "hono";
import {
  buildAnswersSummary,
  configWithBooking,
  type PricingRow,
  type PricingStore,
  pricingRoutes,
  upsertConfiguration,
} from "../src";

const root = join(tmpdir(), `pricing-test-${process.pid}`);
afterAll(() => rm(root, { recursive: true, force: true }));
const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);

/** In-memory twin of pricingStorage for the upsert rules. */
function memStore() {
  const rows = new Map<string, PricingRow>();
  const store: PricingStore = {
    directusEmail: async () => "Someone@Example.com",
    bySession: async (s) => [...rows.values()].find((r) => r.config_session_id === s) ?? null,
    insert: async (r) => {
      const row = {
        booking_status: "none",
        booking_uid: null,
        voice_audio: null,
        booking_notified_at: null,
        updated_at: null,
        ...r,
      } as PricingRow;
      if ([...rows.values()].some((x) => x.reference === row.reference)) throw new Error("dup");
      rows.set(row.id, row);
      return row;
    },
    update: async (id, patch, now) => {
      const row = {
        ...(rows.get(id) as PricingRow),
        ...patch,
        updated_at: now.toISOString(),
      } as PricingRow;
      rows.set(id, row);
      return row;
    },
    unforwardedBookings: async () =>
      [...rows.values()].filter((r) => r.booking_uid && !r.booking_notified_at),
    unforwardedEnquiries: async () => [],
    recentEnquiries: async (since) =>
      [...rows.values()].filter(
        (r) => !r.is_internal && r.email && r.updated_at && new Date(r.updated_at) > since,
      ),
  };
  return { store, rows };
}

const base = {
  config_session_id: "s1",
  question_set_version: "",
  config_shape_version: null,
  mount: "app" as const,
  locale: "",
  wall_key: null,
  workspace_id: null,
  org_id: null,
  project_id: null,
  answers_raw: {},
  config: {},
  status: "in_progress" as const,
  booking_uid: null,
  booking_status: null,
  booking_start: null,
};
const id = { email: "a@x.com", userId: "u1", isInternal: false, prefix: "DEM-" };

test("one row per session, a stable reference, submitted never goes back", async () => {
  const { store, rows } = memStore();
  const d = { store, storage: new FilesystemStorage(root, "http://t"), logger };
  const first = await upsertConfiguration(d, { ...base, status: "submitted" }, [], id);
  expect(first.reference).toMatch(/^DEM-[2-9A-HJKMNP-Z]{4}$/);
  const second = await upsertConfiguration(d, base, [], id);
  expect(second.reference).toBe(first.reference);
  expect(rows.size).toBe(1);
  expect([...rows.values()][0]?.status).toBe("submitted");
});

test("submitted_at is set once, when the row first becomes submitted", async () => {
  const { store, rows } = memStore();
  let now = new Date("2026-11-04T09:00:00.000Z");
  const d = {
    store,
    storage: new FilesystemStorage(root, "http://t"),
    logger,
    clock: () => now,
  };
  await upsertConfiguration(d, base, [], id);
  expect([...rows.values()][0]?.submitted_at ?? null).toBeNull();
  now = new Date("2026-11-04T09:05:00.000Z");
  await upsertConfiguration(d, { ...base, status: "submitted" }, [], id);
  now = new Date("2026-11-04T09:09:00.000Z");
  await upsertConfiguration(d, { ...base, status: "submitted" }, [], id);
  expect([...rows.values()][0]?.submitted_at).toBe("2026-11-04T09:05:00.000Z");
});

test("another user's session is refused", async () => {
  const { store } = memStore();
  const d = { store, storage: new FilesystemStorage(root, "http://t"), logger };
  await upsertConfiguration(d, base, [], id);
  await expect(upsertConfiguration(d, base, [], { ...id, userId: "u2" })).rejects.toThrow(
    "This configuration belongs to another user",
  );
});

test("a booking is kept through later step writes and a rebook clears the forward stamp", async () => {
  const { store, rows } = memStore();
  const d = { store, storage: new FilesystemStorage(root, "http://t"), logger };
  await upsertConfiguration(
    d,
    { ...base, booking_uid: "b1", booking_status: "Accepted", booking_start: "2026-10-01" },
    [],
    id,
  );
  const row = () => [...rows.values()][0] as PricingRow;
  expect(row().booking_status).toBe("accepted");
  expect(row().status).toBe("submitted");
  await store.update(row().id, { booking_notified_at: "2026-09-01T00:00:00Z" }, new Date());
  await upsertConfiguration(d, { ...base, config: { answered: 2 } }, [], id);
  expect(row().config).toEqual({
    answered: 2,
    booking: { uid: "b1", status: "accepted", start: "2026-10-01" },
  });
  expect(row().booking_notified_at).toBe("2026-09-01T00:00:00Z");
  await upsertConfiguration(d, { ...base, booking_uid: "b2" }, [], id);
  expect(row().booking_uid).toBe("b2");
  expect(row().booking_notified_at).toBeNull();
  expect((row().config as { booking: unknown }).booking).toEqual({ uid: "b2" });
});

test("a site write without an email keeps the email the booking brought", async () => {
  const { store, rows } = memStore();
  const d = { store, storage: new FilesystemStorage(root, "http://t"), logger };
  const site = { ...id, userId: null, prefix: "WEB-" };
  await upsertConfiguration(d, { ...base, mount: "site" }, [], {
    ...site,
    email: "b@dembrane.com",
    isInternal: true,
  });
  await upsertConfiguration(d, { ...base, mount: "site" }, [], {
    ...site,
    email: null,
    isInternal: false,
  });
  const row = [...rows.values()][0] as PricingRow;
  expect(row.email).toBe("b@dembrane.com");
  expect(row.is_internal).toBe(true);
  expect(row.reference?.startsWith("WEB-")).toBe(true);
});

test("recordings go to object storage after the answers, and failures only warn", async () => {
  const { store, rows } = memStore();
  const storage = new FilesystemStorage(root, "http://t");
  const d = { store, storage, logger };
  const out = await upsertConfiguration(
    d,
    base,
    [
      {
        questionKey: "context",
        filename: "a b.webm",
        contentType: "audio/webm",
        durationMs: 1200,
        content: new Uint8Array([1, 2]),
      },
      {
        questionKey: "timing",
        filename: "t.webm",
        contentType: "audio/webm",
        durationMs: null,
        content: new Uint8Array(),
      },
    ],
    id,
  );
  expect(out.warnings).toEqual([
    "The recording for timing was empty or too large, so it was not stored.",
  ]);
  const audio = [...rows.values()][0]?.voice_audio as {
    question_key: string;
    stored: boolean;
    storage_key?: string;
  }[];
  expect(audio.map((a) => [a.question_key, a.stored])).toEqual([
    ["context", true],
    ["timing", false],
  ]);
  expect(await storage.exists(audio[0]?.storage_key as string)).toBe(true);
});

test("summary reads like the old one", () => {
  expect(
    buildAnswersSummary({
      use_case: "something_else",
      use_case_other: "a   town\nhall",
      volume: "under_50",
      concurrency: "more_than_40",
      concurrency_exact: "55",
      extras: ["event_help", "new_thing"],
      context: "x".repeat(200),
    }),
  ).toBe(
    `Use case: something else: a town hall | Volume: under 50 | At once: more than 40 (55) | Extras: event help, new_thing | Notes: ${"x".repeat(157)}...`,
  );
  expect(buildAnswersSummary([])).toBe("");
  expect(configWithBooking({ a: 1 }, { config: { booking: {} } }, null)).toEqual({ a: 1 });
});

test("a website plan reads as the plan it priced, not as the app's questions", () => {
  const link = "https://www.dembrane.com/pricing-calculator/plan?people=40&needs=org&step=4";
  expect(
    buildAnswersSummary(
      {
        use_case: ["year"],
        shape: "year",
        flow: "plan",
        people: 40,
        needs: ["org", "new_need"],
        suggested: "steward",
        plan: "steward",
        yearly: 12400,
      },
      { shape: "year", flow: "plan", total: 3100, title: "Pro: Steward", link },
    ),
  ).toBe(
    `Pro: Steward | People: 40 | Due now: €3,100 | Per year: €12,400 | Needs: single sign-on, own contract or DPIA, new_need | Plan: ${link}`,
  );
  expect(
    buildAnswersSummary(
      { use_case: ["event"], shape: "event", flow: "event", events: 2, total: 4250.5, pending: 1 },
      { flow: "event", total: 4250.5, title: "2 events · Workshop", link: "javascript:alert(1)" },
    ),
  ).toBe("2 events · Workshop | Total: €4,250.50 | Still to confirm: 1");
  // A website row whose offer is not there yet still never falls back to "Use case: year".
  expect(buildAnswersSummary({ use_case: ["year"], shape: "year", flow: "plan" })).toBe("");
});

test("the app route says whether the website can find the row it saved", async () => {
  const save = (a: Hono<Env>, s: string) =>
    a.request("/api/v2/pricing-configurations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...base, config_session_id: s }),
    });
  const member = { appUserId: null, directusUserId: "u1", isStaff: false };
  const withSite = await save(siteApp("tok", member).a, "h1");
  expect(withSite.status).toBe(200);
  expect(await withSite.json()).toMatchObject({ handover: true });
  // EU production has no site token: the website writes elsewhere and would not find it.
  const noSite = await save(siteApp(null, member).a, "h2");
  expect(noSite.status).toBe(200);
  expect(await noSite.json()).toMatchObject({ handover: false });
});

function siteApp(token: string | null, principal: Signed | null = null) {
  const { store, rows } = memStore();
  const staffAudit = new MemoryStaffAudit();
  const a = new Hono<Env>();
  a.use(async (c, next) => {
    c.set("principal", principal);
    c.set("requestId", "r1");
    await next();
  });
  a.route(
    "/",
    pricingRoutes({
      db: {} as Db,
      storage: new FilesystemStorage(root, "http://t"),
      logger,
      siteToken: token,
      limiter: new RateLimiter(new MemoryRateCounter()),
      staffAudit,
      store,
    }),
  );
  a.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ detail: err.details ?? err.message }, err.status as 400)
      : c.json({}, 500),
  );
  return { a, rows, staffAudit };
}

test("the site route: closed without a token, 401 on a wrong one, a WEB- row on the right one", async () => {
  const post = (a: Hono<Env>, headers: Record<string, string>, body: unknown) =>
    a.request("/api/v2/pricing-configurations/site", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  expect((await post(siteApp(null).a, {}, base)).status).toBe(503);
  const { a, rows } = siteApp("tok");
  const wrong = await post(a, { "x-site-token": "nope" }, base);
  expect(wrong.status).toBe(401);
  expect(await wrong.json()).toEqual({ detail: "Invalid site token" });
  const ok = await post(
    a,
    { "x-site-token": "tok" },
    { ...base, mount: "app", email: " Lead@Example.COM " },
  );
  expect(ok.status).toBe(200);
  const row = [...rows.values()][0] as PricingRow;
  expect(row.mount).toBe("site");
  expect(row.email).toBe("lead@example.com");
  expect(row.user_id).toBeNull();
  expect(row.reference?.startsWith("WEB-")).toBe(true);
  const invalid = await post(a, { "x-site-token": "tok" }, { email: 5 });
  expect(invalid.status).toBe(422);
  expect(await invalid.json()).toEqual({
    detail: [
      { type: "missing", loc: ["config_session_id"], msg: "Field required", input: { email: 5 } },
      { type: "string_type", loc: ["email"], msg: "Input should be a valid string", input: 5 },
    ],
  });
});

test("a handover from the app links the website row to the account that saved it", async () => {
  const post = (a: Hono<Env>, body: unknown) =>
    a.request("/api/v2/pricing-configurations/site", {
      method: "POST",
      headers: { "content-type": "application/json", "x-site-token": "tok" },
      body: JSON.stringify(body),
    });
  const { a, rows } = siteApp("tok");
  const appRow = (id: string, over: Partial<PricingRow>) =>
    rows.set(id, {
      id,
      reference: `DEM-${id}`,
      config_session_id: `h-${id}`,
      mount: "app",
      user_id: "u1",
      email: "member@example.org",
      wall_key: "report_cap",
      workspace_id: "w1",
      org_id: "o1",
      project_id: null,
      status: "in_progress",
      config: {},
      created_at: new Date(Date.now() - 60_000).toISOString(),
      ...over,
    } as PricingRow);
  appRow("A", {});
  appRow("OLD", { created_at: new Date(Date.now() - 8 * 86_400_000).toISOString() });
  appRow("SITE", { mount: "site" });
  const site = (s: string) =>
    [...rows.values()].find((r) => r.config_session_id === s) as PricingRow;

  expect((await post(a, { ...base, config_session_id: "w1", handover: "h-A" })).status).toBe(200);
  let row = site("w1");
  expect(row.reference?.startsWith("WEB-")).toBe(true);
  expect([row.email, row.user_id, row.wall_key, row.workspace_id, row.org_id]).toEqual([
    "member@example.org",
    null,
    "report_cap",
    "w1",
    "o1",
  ]);
  expect(row.config).toEqual({ from_app: { reference: "DEM-A" } });

  // A typed address wins; the link survives a write that no longer carries the handover.
  await post(a, { ...base, config_session_id: "w1", handover: "h-A", email: "Me@Example.org" });
  expect(site("w1").email).toBe("me@example.org");
  await post(a, { ...base, config_session_id: "w1", config: { total: 1 } });
  row = site("w1");
  expect(row.email).toBe("me@example.org");
  expect(row.config).toEqual({ total: 1, from_app: { reference: "DEM-A" } });

  // Expired, unknown, or not an app row: the write goes through, unlinked.
  for (const [s, h] of [
    ["w2", "h-OLD"],
    ["w3", "nope"],
    ["w4", "h-SITE"],
  ]) {
    expect((await post(a, { ...base, config_session_id: s, handover: h })).status).toBe(200);
    expect([site(s as string).email, site(s as string).config]).toEqual([null, {}]);
  }
  // The handover id is the app row's own session: the site cannot write to it.
  expect((await post(a, { ...base, config_session_id: "h-A" })).status).toBe(403);
});

test("the staff enquiry list: staff only, audited, external rows that moved in the window", async () => {
  const get = (a: Hono<Env>, q = "") => a.request(`/api/v2/admin/pricing-configurations${q}`);
  expect((await get(siteApp("tok").a)).status).toBe(401);
  const host = { appUserId: null, directusUserId: "u1", isStaff: false };
  expect((await get(siteApp("tok", host).a)).status).toBe(403);

  const { a, rows, staffAudit } = siteApp("tok", {
    ...host,
    directusUserId: "s1",
    isStaff: true,
    staffPolicies: STAFF_POLICIES,
  });
  const now = Date.now();
  const row = (id: string, over: Partial<PricingRow>) =>
    rows.set(id, {
      id,
      reference: `WEB-${id}`,
      email: `${id}@example.com`,
      status: "submitted",
      booking_uid: null,
      booking_status: "none",
      config: { booking: {} },
      answers_raw: { volume: "under_50" },
      is_internal: false,
      created_at: new Date(now - 3_600_000).toISOString(),
      updated_at: new Date(now - 3_600_000).toISOString(),
      ...over,
    } as PricingRow);
  row("fresh", {});
  row("internal", { is_internal: true });
  row("old", { updated_at: new Date(now - 10 * 86_400_000).toISOString() });
  row("noemail", { email: null });

  const res = await get(a);
  expect(res.status).toBe(200);
  const body = (await res.json()) as Record<string, unknown>[];
  expect(body.map((r) => r.reference)).toEqual(["WEB-fresh"]);
  expect(Object.keys(body[0] as object)).toEqual([
    "reference",
    "email",
    "status",
    "booking_uid",
    "booking_status",
    "config",
    "answers_raw",
    "created_at",
    "updated_at",
  ]);
  expect(((await (await get(a, "?days=14")).json()) as unknown[]).length).toBe(2);
  expect((await get(a, "?days=0")).status).toBe(422);
  expect(staffAudit.entries.map((e) => [e.permission, e.action, e.staffUserId])).toEqual([
    ["staff:accounts", "admin.pricing_configurations.read", "s1"],
    ["staff:accounts", "admin.pricing_configurations.read", "s1"],
  ]);
});
