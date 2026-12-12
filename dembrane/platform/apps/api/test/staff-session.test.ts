import { expect, test } from "bun:test";
import { STAFF_POLICIES } from "@dembrane/access";
import { SECOND_FACTOR_PATHS } from "@dembrane/auth";
import { STAFF_CONFIRM_MS, STAFF_SESSION_MS, staffSession } from "../src/middleware/session";

const now = new Date("2026-12-11T12:00:00Z");
const admin = {
  appUserId: "a1",
  directusUserId: "d1",
  isStaff: true,
  authKind: "session" as const,
  staffPolicies: STAFF_POLICIES,
};
const ago = (ms: number) => new Date(now.getTime() - ms);

test("a staff sign-in with the second factor, under a day old, keeps its policies", () => {
  expect(
    staffSession(admin, { createdAt: ago(STAFF_SESSION_MS - 1000), secondFactor: true }, now),
  ).toEqual({ ...admin, staffConfirmed: false });
});

test("sensitive actions require this session's second factor within ten minutes", () => {
  const confirm = (age: number, staffConfirmedAt?: Date | string) =>
    staffSession(admin, { createdAt: ago(age), secondFactor: true, staffConfirmedAt }, now)
      ?.staffConfirmed;
  expect(confirm(STAFF_CONFIRM_MS - 1)).toBe(true);
  expect(confirm(STAFF_CONFIRM_MS)).toBe(false);
  expect(confirm(STAFF_SESSION_MS - 1, ago(1))).toBe(true);
  expect(confirm(STAFF_SESSION_MS, ago(1))).toBeUndefined();
  for (const invalid of [ago(STAFF_CONFIRM_MS), ago(-1), "invalid", ago(2000)])
    expect(confirm(1000, invalid)).toBe(false);
});

test("a staff sign-in over a day old is nobody, however recently it was used", () => {
  expect(
    staffSession(admin, { createdAt: ago(STAFF_SESSION_MS + 1000), secondFactor: true }, now),
  ).toBeNull();
});

test("a staff session ends exactly at the one-day boundary and invalid timestamps fail closed", () => {
  for (const createdAt of [ago(STAFF_SESSION_MS), ago(-1), "invalid"])
    expect(staffSession(admin, { createdAt, secondFactor: true }, now)).toBeNull();
});

test("a staff sign-in without the second factor is the person without staff standing", () => {
  for (const secondFactor of [false, undefined, null])
    expect(staffSession(admin, { createdAt: ago(60_000), secondFactor }, now)).toEqual({
      ...admin,
      isStaff: false,
      staffPolicies: [],
      staffReadOnly: [],
      staffNeedsSecondFactor: true,
    });
});

test("anyone who is not staff passes unchanged, whatever the session's age", () => {
  const customer = { ...admin, isStaff: false, staffPolicies: [] };
  expect(
    staffSession(customer, { createdAt: ago(7 * STAFF_SESSION_MS), secondFactor: false }, now),
  ).toBe(customer);
});

test("only the two-factor code steps count as the second factor", () => {
  expect([...SECOND_FACTOR_PATHS].sort()).toEqual([
    "/two-factor/verify-backup-code",
    "/two-factor/verify-totp",
  ]);
});
