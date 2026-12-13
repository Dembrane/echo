import { expect, test } from "bun:test";
import { accountProof } from "../src";

const user = { id: "customer", email: "customer@example.test", emailVerified: true };
const start = Date.UTC(2026, 8, 28);
const session = {
  id: "browser",
  createdAt: new Date(start),
  expiresAt: new Date(start + 3_600_000),
};
const ten = 600_000;

test("activity and rotation do not move the ten-minute deadline, and confirmation cannot extend sign-in", () => {
  const active = {
    ...session,
    lastSeenAt: new Date(start + ten),
    updatedAt: new Date(start + ten),
  };
  expect(accountProof(user, active, start + ten - 1).accountConfirmedUntil).toBe(start + ten);
  expect(accountProof(user, active, start + ten).accountConfirmedUntil).toBe(start + ten);
  const recent = { ...active, accountConfirmedAt: new Date(start + ten) };
  expect(accountProof(user, recent, start + ten + 1).accountConfirmedUntil).toBe(start + 2 * ten);
  const end = start + ten + 20;
  const expiring = { ...recent, expiresAt: new Date(end) };
  expect(accountProof(user, expiring, end - 1).accountConfirmedUntil).toBe(end);
  expect(accountProof(user, expiring, end)).toEqual({});
  expect(accountProof(user, { ...session, createdAt: "invalid" }, start)).toEqual({});
  expect(accountProof(user, session, start - 1)).toEqual({});
  expect(accountProof(user, recent, start)).toEqual(accountProof(user, session, start));
  expect(accountProof({ ...user, emailVerified: false }, session, start)).toEqual({});
});

test("a sign-in missing its second factor still needs the authenticator, even after an email sign-in", () => {
  const enrolled = { ...user, twoFactorEnabled: true };
  const need = accountProof(enrolled, session, start);
  expect(need.accountChallenge?.method).toBe("totp");
  expect(need.accountConfirmedUntil).toBeLessThanOrEqual(start);
  expect(
    accountProof(enrolled, { ...session, secondFactor: true }, start).accountConfirmedUntil,
  ).toBe(start + ten);
  const original = accountProof(user, session, start).accountChallenge;
  expect(original?.method).toBe("email");
  for (const other of [
    need,
    accountProof({ ...user, email: "other@example.test" }, session, start),
    accountProof(user, { ...session, id: "other browser" }, start),
  ])
    expect(other.accountChallenge?.session).not.toBe(original?.session);
});
