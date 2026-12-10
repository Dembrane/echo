import { expect, test } from "bun:test";
import { ForbiddenError } from "@dembrane/core";
import {
  grantedStaffPolicies,
  hasStaffPolicy,
  keyStaffPolicies,
  MemoryStaffAudit,
  matchStaffRoleBundle,
  requireStaff,
  STAFF_POLICIES,
  STAFF_ROLE_BUNDLES,
  type StaffPolicy,
  staffPoliciesOf,
} from "../src";

const staff = { directusUserId: "d1", isStaff: true };
const user = { directusUserId: "d2", isStaff: false };

test("a Directus administrator holds every named staff permission, nobody else holds any", () => {
  expect([...staffPoliciesOf(staff)]).toEqual([...STAFF_POLICIES]);
  expect(staffPoliciesOf(user).size).toBe(0);
  expect(staffPoliciesOf(null).size).toBe(0);
});

test("staff answer support tickets, other users do not", () => {
  expect(hasStaffPolicy(staff, "staff:support")).toBe(true);
  expect(hasStaffPolicy(user, "staff:support")).toBe(false);
  expect(hasStaffPolicy(staff, "staff:partners")).toBe(true);
  expect(hasStaffPolicy(user, "staff:partners")).toBe(false);
  expect(hasStaffPolicy(staff, "staff:audit")).toBe(true);
  expect(hasStaffPolicy(user, "staff:audit")).toBe(false);
});

test("a stored policy set replaces the derivation", () => {
  const narrow = { ...staff, staffPolicies: ["staff:training"] as const };
  expect([...staffPoliciesOf(narrow)]).toEqual(["staff:training"]);
});

test("stored grants: none at all means every policy, any at all means exactly the live ones", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const row = (
    policy: string,
    revokedAt: string | null = null,
    expiresAt: string | null = null,
  ) => ({
    policy,
    revokedAt: revokedAt ? new Date(revokedAt) : null,
    expiresAt: expiresAt ? new Date(expiresAt) : null,
  });
  // Never given named policies: undefined, so an Administrator still holds all of them.
  expect(grantedStaffPolicies([], now)).toBeUndefined();
  expect([...staffPoliciesOf({ ...staff })]).toEqual([...STAFF_POLICIES]);

  const held = grantedStaffPolicies(
    [
      row("staff:support"),
      row("staff:billing", "2026-12-01T00:00:00Z"),
      row("staff:privacy", null, "2026-12-09T11:59:59Z"),
      row("staff:audit", null, "2026-12-09T12:00:01Z"),
      row("staff:accounts", null, "2026-12-09T12:00:00Z"),
      row("staff:no_longer_a_policy"),
    ],
    now,
  );
  // In the order of STAFF_POLICIES; revoked, expired and unknown ones grant nothing.
  expect(held).toEqual(["staff:support", "staff:audit"]);

  // Every grant revoked or expired is an empty list, which holds nothing: never "all".
  const none = grantedStaffPolicies(
    [
      row("staff:support", "2026-12-01T00:00:00Z"),
      row("staff:audit", null, "2026-01-01T00:00:00Z"),
    ],
    now,
  );
  expect(none).toEqual([]);
  expect(staffPoliciesOf({ ...staff, staffPolicies: none ?? [] }).size).toBe(0);
});

test("a key uses its scopes only within what its staff member holds, and never grants or joins", () => {
  // Someone who holds everything: the key keeps its scopes, minus the two no key may hold.
  expect(
    keyStaffPolicies(["staff:accounts", "staff:grant", "staff:support_join", "staff:audit"], staff),
  ).toEqual(["staff:accounts", "staff:audit"]);
  // Someone narrowed: the key is narrowed with them, from their next request.
  const narrowed = { ...staff, staffPolicies: ["staff:accounts", "staff:grant"] as const };
  expect(keyStaffPolicies(["staff:accounts", "staff:audit", "staff:grant"], narrowed)).toEqual([
    "staff:accounts",
  ]);
  expect(keyStaffPolicies(["staff:audit"], { ...staff, staffPolicies: [] })).toEqual([]);
  // Nobody who is not staff lends a key anything.
  expect(keyStaffPolicies(["staff:accounts"], user)).toEqual([]);
});

test("the default roles are six sets of known policies, and only one holds staff:grant", () => {
  expect(STAFF_ROLE_BUNDLES.map((b) => [b.key, b.label])).toEqual([
    ["support", "Support"],
    ["account_manager", "Account manager"],
    ["marketing", "Marketing & comms"],
    ["billing", "Billing & finance"],
    ["cto_security", "CTO / Security"],
    ["auditor", "Auditor"],
  ]);
  const policies = Object.fromEntries(STAFF_ROLE_BUNDLES.map((b) => [b.key, b.policies]));
  expect(policies).toEqual({
    support: [
      "staff:support",
      "staff:support_open",
      "staff:support_join",
      "staff:feedback",
      "staff:accounts",
    ],
    account_manager: [
      "staff:accounts",
      "staff:support_open",
      "staff:training",
      "staff:partners",
      "staff:resources_publish",
      "staff:announcements",
      "staff:automations",
    ],
    marketing: [
      "staff:announcements",
      "staff:communications_send",
      "staff:resources_publish",
      "staff:automations",
      "staff:accounts",
    ],
    billing: ["staff:billing", "staff:set_tier", "staff:accounts", "staff:partners", "staff:audit"],
    cto_security: [...STAFF_POLICIES],
    auditor: ["staff:audit"],
  });
  for (const b of STAFF_ROLE_BUNDLES) {
    expect(new Set(b.policies).size).toBe(b.policies.length);
    expect(b.policies.every((p) => STAFF_POLICIES.includes(p))).toBe(true);
    expect(b.description.length).toBeGreaterThan(20);
  }
  expect(
    STAFF_ROLE_BUNDLES.filter((b) => b.policies.includes("staff:grant")).map((b) => b.key),
  ).toEqual(["cto_security"]);
});

test("the closest role is the one with the fewest policies to add or take away", () => {
  const match = (...held: StaffPolicy[]) => matchStaffRoleBundle(new Set(held));
  // Exactly a role, whatever order the policies are held in.
  for (const b of STAFF_ROLE_BUNDLES)
    expect(matchStaffRoleBundle(new Set([...b.policies].reverse()))).toEqual({
      best_role_key: b.key,
      exact_match: true,
      extra_policies: [],
      missing_policies: [],
    });
  // A role and one more, a role less one: named in the order of STAFF_POLICIES.
  expect(match("staff:audit", "staff:privacy", "staff:billing")).toEqual({
    best_role_key: "auditor",
    exact_match: false,
    extra_policies: ["staff:billing", "staff:privacy"],
    missing_policies: [],
  });
  expect(
    match("staff:accounts", "staff:support_join", "staff:support_open", "staff:support"),
  ).toEqual({
    best_role_key: "support",
    exact_match: false,
    extra_policies: [],
    missing_policies: ["staff:feedback"],
  });
  // Equally far from two roles: the first listed of those they hold as much of.
  expect(match("staff:accounts").best_role_key).toBe("support");
  // Nothing held: no role.
  expect(match()).toEqual({
    best_role_key: null,
    exact_match: false,
    extra_policies: [],
    missing_policies: [],
  });
  // Every policy is in a role, so anyone holding one is nearest to some role.
  for (const p of STAFF_POLICIES) expect(match(p).best_role_key).not.toBeNull();
});

test("each use is recorded before the action; a refusal records nothing", async () => {
  const audit = new MemoryStaffAudit();
  await requireStaff(audit, staff, {
    permission: "staff:billing",
    action: "billing_account.discount.update",
    targetType: "billing_account",
    targetId: "b1",
    detail: { percent_discount: 10 },
  });
  expect(audit.entries).toEqual([
    {
      permission: "staff:billing",
      action: "billing_account.discount.update",
      targetType: "billing_account",
      targetId: "b1",
      detail: { percent_discount: 10 },
      staffUserId: "d1",
    },
  ]);
  await expect(
    requireStaff(audit, user, { permission: "staff:billing", action: "x" }),
  ).rejects.toBeInstanceOf(ForbiddenError);
  await expect(
    requireStaff(
      { ...audit, record: audit.record.bind(audit) },
      { ...staff, staffPolicies: [] },
      {
        permission: "staff:billing",
        action: "x",
      },
    ),
  ).rejects.toThrow("Staff-only");
  expect(audit.entries).toHaveLength(1);
});
