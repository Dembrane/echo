import { expect, test } from "bun:test";
import type { AccountRow } from "../src/store";
import { ACC, world } from "./helpers";

// The world's account covers four seats; changemaker lists 75 EUR a seat a month on annual billing.
const price = (account: Partial<AccountRow>) =>
  world({ payment_mode: "offline", status: "active", ...account }).service.monthlyPriceEur(ACC);

test("a paying account's monthly price is its list price for its seats", async () => {
  expect(await price({})).toBe(300);
  expect(await price({ billing_period: "monthly" })).toBe(344);
  expect(await price({ payment_mode: "mollie", status: "past_due" })).toBe(300);
  expect(await price({ percent_discount: 40 })).toBe(180);
});

test("there is no monthly price when nothing says the account pays", async () => {
  for (const account of [
    { status: "none" },
    { status: "canceled" },
    { payment_mode: "none" },
    { tier: "free" },
    { type_discount: "trial" },
    { percent_discount: 100 },
  ])
    expect(await price(account)).toBeNull();
});
