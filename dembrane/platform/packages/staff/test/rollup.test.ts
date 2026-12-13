import { expect, test } from "bun:test";
import {
  accountMonthlyBase,
  accountMonthlyForecast,
  atRisk,
  billingRollup,
  isTrialAccount,
  monthWindow,
} from "../src";
import type { StaffStorage } from "../src/storage";

test("month windows walk across year boundaries", () => {
  const now = new Date("2026-01-15T12:00:00Z");
  expect(monthWindow(now, 0)).toEqual(["2026-01-01T00:00:00+00:00", "2026-02-01T00:00:00+00:00"]);
  expect(monthWindow(now, -1)).toEqual(["2025-12-01T00:00:00+00:00", "2026-01-01T00:00:00+00:00"]);
  expect(monthWindow(now, -12)).toEqual(["2025-01-01T00:00:00+00:00", "2025-02-01T00:00:00+00:00"]);
  expect(monthWindow(new Date("2026-12-31T23:00:00Z"))).toEqual([
    "2026-12-01T00:00:00+00:00",
    "2027-01-01T00:00:00+00:00",
  ]);
});

test("trials: flagged, or a comped paid tier with a future expiry", () => {
  const now = new Date("2026-09-27T00:00:00Z");
  const base = { typeDiscount: null, paymentMode: "none", tier: "changemaker", now };
  expect(isTrialAccount({ ...base, typeDiscount: "trial", tierExpiresAt: null })).toBe(true);
  expect(isTrialAccount({ ...base, tierExpiresAt: "2026-10-01 00:00:00+00" })).toBe(true);
  expect(isTrialAccount({ ...base, tierExpiresAt: "2026-09-01 00:00:00+00" })).toBe(false);
  expect(
    isTrialAccount({ ...base, paymentMode: "mollie", tierExpiresAt: "2026-10-01T00:00:00Z" }),
  ).toBe(false);
  expect(isTrialAccount({ ...base, tier: "free", tierExpiresAt: "2026-10-01T00:00:00Z" })).toBe(
    false,
  );
});

test("the staff forecast is the monthly share of what Mollie charges, discounted", () => {
  expect(accountMonthlyForecast("changemaker", 4, "annual", null)).toBe(300);
  expect(accountMonthlyForecast("changemaker", 4, "monthly", 10)).toBe(309.6);
  expect(accountMonthlyForecast("guardian", 0, null, 100)).toBe(0);
  expect(accountMonthlyForecast("free", 10, "annual", null)).toBe(0);
  expect(accountMonthlyForecast("pilot", 10, "annual", null)).toBe(0);
});

// Two workspaces with two hours each this month: one free, one paid.
function fakeStorage(override: Record<string, unknown> = {}): StaffStorage {
  const ws = (id: string, tier: string) => ({
    id,
    name: id,
    org_id: null,
    visibility: null,
    settings: {},
    billed_to_team_id: null,
    account_id: `acc-${id}`,
    account_org_id: null,
    account_workspace_id: id,
    payment_mode: null,
    label: null,
    tier,
    tier_expires_at: null,
    downgraded_at: null,
    downgraded_from_tier: null,
    percent_discount: null,
    type_discount: null,
    billing_period: null,
    ai_budget_micro_eur: null,
    ai_budget_unlimited: false,
    ai_budget_until: null,
    ...(id === "free-ws" ? override : {}),
  });
  const fake = {
    rollupWorkspaces: async () => [ws("free-ws", "free"), ws("paid-ws", "changemaker")],
    orgs: async () => [],
    liveProjects: async () => [
      { id: "p-free", workspace_id: "free-ws" },
      { id: "p-paid", workspace_id: "paid-ws" },
    ],
    memberships: async () => [],
    orgMembershipsIn: async () => [],
    secondsByProject: async (ids: string[]) =>
      ids.map((project_id) => ({ project_id, seconds: 7200 })),
    appUsers: async () => [],
    recentLoginCount: async () => 0,
  };
  return fake as unknown as StaffStorage;
}

test("the staff rollup shows no free hours cap: the monthly meter lives on the ledger", async () => {
  const now = new Date("2026-10-25T00:00:00Z");
  const rollup = await billingRollup(fakeStorage(), now, 0);
  const free = rollup.rows.find((r) => r.workspace_id === "free-ws");
  expect(free).toMatchObject({
    audio_hours: 2,
    audio_hours_included: null,
    hours_pct: null,
    over_hours: 0,
    at_cap: false,
    approaching_cap: false,
  });
  expect(rollup.rows.find((r) => r.workspace_id === "paid-ws")).toMatchObject({
    audio_hours_included: null,
    at_cap: false,
  });
  expect(await atRisk(fakeStorage(), now)).toEqual([]);
});

test("each rollup account carries its AI budget override for the staff editor", async () => {
  const now = new Date("2026-10-25T00:00:00Z");
  const rollup = await billingRollup(
    fakeStorage({ ai_budget_micro_eur: 20_000_000, ai_budget_until: "2026-12-31 00:00:00+00" }),
    now,
    0,
  );
  const account = (id: string) => rollup.accounts.find((a) => a.billing_account_id === id);
  expect(account("acc-free-ws")?.ai_budget).toEqual({
    amount_micro_eur: 20_000_000,
    unlimited: false,
    until: "2026-12-31T00:00:00.000Z",
  });
  expect(account("acc-paid-ws")?.ai_budget).toEqual({
    amount_micro_eur: null,
    unlimited: false,
    until: null,
  });
});

test("at-risk lists a free workspace at its monthly audio limit from the ledger", async () => {
  const now = new Date("2026-10-25T00:00:00Z");
  const atCap = new Map([["free-ws", { used: 18000, limit: 18000 }]]);
  expect(await atRisk(fakeStorage(), now, atCap)).toEqual([
    {
      workspace_id: "free-ws",
      workspace_name: "free-ws",
      org_id: "",
      org_name: "",
      tier: "free",
      reason: "at_cap",
      detail: "5.0h / 5h free monthly limit",
    },
  ]);
});

test("the base is the forecast before discounts, in the same unit: seats per month", () => {
  expect(accountMonthlyBase("changemaker", 4, "annual")).toBe(300);
  // Monthly billing carries its premium in the base too, so base and forecast compare.
  expect(accountMonthlyBase("changemaker", 4, "monthly")).toBe(344);
  expect(accountMonthlyForecast("changemaker", 4, "monthly", 10)).toBe(309.6);
  expect(accountMonthlyBase("guardian", 0, null)).toBe(150);
  // No per-seat price: no base, where the old flat sticker prices used to stand.
  for (const tier of ["free", "pilot", "pioneer"])
    expect([tier, accountMonthlyBase(tier, 10, "annual")]).toEqual([tier, null]);
});

// One Changemaker account with three workspaces and four people, one of them in two
// workspaces; a comped Guardian account; an Innovator account billed monthly with a discount.
function seatStorage(): StaffStorage {
  const ws = (id: string, account: string, tier: string, extra: Record<string, unknown> = {}) => ({
    id,
    name: id,
    org_id: null,
    visibility: null,
    settings: {},
    billed_to_team_id: null,
    account_id: account,
    account_org_id: null,
    account_workspace_id: id,
    payment_mode: "mollie",
    label: null,
    tier,
    tier_expires_at: null,
    downgraded_at: null,
    downgraded_from_tier: null,
    percent_discount: null,
    type_discount: null,
    billing_period: "annual",
    ai_budget_micro_eur: null,
    ai_budget_unlimited: false,
    ai_budget_until: null,
    ...extra,
  });
  const seat = (workspace_id: string, user_id: string, role = "member") => ({
    id: `${workspace_id}-${user_id}`,
    workspace_id,
    user_id,
    role,
    source: "direct",
  });
  const fake = {
    rollupWorkspaces: async () => [
      ws("cm-1", "acc-cm", "changemaker"),
      ws("cm-2", "acc-cm", "changemaker"),
      ws("cm-3", "acc-cm", "changemaker"),
      ws("gd-1", "acc-gd", "guardian", { payment_mode: "none" }),
      ws("in-1", "acc-in", "innovator", { billing_period: "monthly", percent_discount: 50 }),
      ws("free-1", "acc-free", "free", { payment_mode: null }),
    ],
    orgs: async () => [],
    liveProjects: async () => [],
    memberships: async () => [
      seat("cm-1", "u1", "admin"),
      seat("cm-1", "u2"),
      seat("cm-2", "u2"),
      seat("cm-2", "u3"),
      seat("cm-3", "u4", "external"),
      seat("cm-3", "u9", "observer"),
      seat("gd-1", "u5", "admin"),
      seat("in-1", "u6", "admin"),
      seat("in-1", "u7"),
    ],
    orgMembershipsIn: async () => [],
    secondsByProject: async () => [],
    appUsers: async () => [],
    recentLoginCount: async () => 0,
  };
  return fake as unknown as StaffStorage;
}

test("base and forecast add up over the same accounts and seats, with no flat tier prices", async () => {
  const rollup = await billingRollup(seatStorage(), new Date("2026-10-25T00:00:00Z"), 0);
  const account = (id: string) => rollup.accounts.find((a) => a.billing_account_id === id);

  // Four people on Changemaker at EUR 75: 300 a month, however many workspaces hold them.
  expect(account("acc-cm")).toMatchObject({
    workspace_count: 3,
    base_price_eur: 300,
    total_forecast_eur: 300,
    is_comped: false,
  });
  // Comped: the base says what it would cost, the forecast that nothing comes in.
  expect(account("acc-gd")).toMatchObject({
    base_price_eur: 150,
    total_forecast_eur: 0,
    is_comped: true,
  });
  // Two seats, billed monthly (EUR 23 a seat), half off.
  expect(account("acc-in")).toMatchObject({ base_price_eur: 46, total_forecast_eur: 23 });
  expect(account("acc-free")).toMatchObject({ base_price_eur: null, total_forecast_eur: 0 });

  expect(rollup.total_base_eur).toBe(496);
  expect(rollup.total_forecast_eur).toBe(323);
  expect(rollup.mrr_eur).toBe(323);
  for (const a of rollup.accounts)
    expect(a.total_forecast_eur).toBeLessThanOrEqual(a.base_price_eur ?? 0);
  // The old rollup added EUR 1,500 for each Changemaker workspace and 5,000 for Guardian.
  expect(rollup.total_base_eur).toBeLessThan(1500);

  // A workspace row carries its own seats in the same unit.
  const row = (id: string) => rollup.rows.find((r) => r.workspace_id === id);
  expect(row("cm-1")).toMatchObject({ base_price_eur: 150, total_forecast_eur: 150 });
  expect(row("cm-3")).toMatchObject({ base_price_eur: 75, total_forecast_eur: 75 });
  expect(row("gd-1")).toMatchObject({ base_price_eur: 150, total_forecast_eur: 0 });
  expect(row("in-1")).toMatchObject({ base_price_eur: 46, total_forecast_eur: 23 });
  expect(row("free-1")).toMatchObject({ base_price_eur: null, total_forecast_eur: null });
});
