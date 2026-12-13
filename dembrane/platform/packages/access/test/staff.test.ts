import { expect, test } from "bun:test";
import { ForbiddenError } from "@dembrane/core";
import {
  grantedStaffPolicies,
  hasHumanStaffWrite,
  hasStaffPolicy,
  keyStaffPolicies,
  MemoryStaffAudit,
  matchStaffRoleBundle,
  requireStaff,
  STAFF_POLICIES,
  STAFF_ROLE_BUNDLES,
  type StaffPolicy,
  staffForRequest,
  staffPoliciesOf,
} from "../src";

const staff = { directusUserId: "d1", isStaff: true, staffPolicies: STAFF_POLICIES };
const user = { directusUserId: "d2", isStaff: false };

test("being an Administrator grants nothing: a caller holds exactly the list it carries", () => {
  expect(staffPoliciesOf({ directusUserId: "d1", isStaff: true }).size).toBe(0);
  expect([...staffPoliciesOf(staff)]).toEqual([...STAFF_POLICIES]);
  expect(staffPoliciesOf(user).size).toBe(0);
  expect(staffPoliciesOf(null).size).toBe(0);
  expect(hasStaffPolicy({ directusUserId: "d1", isStaff: true }, "staff:grant")).toBe(false);
});

test("a workspace exception needs a human write grant even on a read request", () => {
  const operator = { ...staff, appUserId: "a1" };
  expect(hasHumanStaffWrite(operator, "staff:workspaces")).toBe(true);
  for (const person of [
    { ...operator, authKind: "staff_api_key" as const },
    { ...operator, isStaff: false },
    { ...operator, staffPolicies: ["staff:gtm_signals"] as const },
    staffForRequest(
      { ...operator, staffPolicies: [], staffReadOnly: ["staff:workspaces"] as const },
      "GET",
    ),
  ])
    expect(hasHumanStaffWrite(person, "staff:workspaces")).toBe(false);
});

test("staff answer support tickets, other users do not", () => {
  expect(hasStaffPolicy(staff, "staff:support")).toBe(true);
  expect(hasStaffPolicy(user, "staff:support")).toBe(false);
  expect(hasStaffPolicy(staff, "staff:audit")).toBe(true);
  expect(hasStaffPolicy(user, "staff:audit")).toBe(false);
});

test("stored grants: exactly the live ones at their level, and no rows means nothing", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const row = (
    policy: string,
    revokedAt: string | null = null,
    expiresAt: string | null = null,
    access: "read" | "write" = "write",
  ) => ({
    policy,
    access,
    revokedAt: revokedAt ? new Date(revokedAt) : null,
    expiresAt: expiresAt ? new Date(expiresAt) : null,
  });
  expect(grantedStaffPolicies([], now)).toEqual({ staffPolicies: [], staffReadOnly: [] });

  const held = grantedStaffPolicies(
    [
      row("staff:support"),
      row("staff:billing", "2026-12-01T00:00:00Z"),
      row("staff:privacy", null, "2026-12-09T11:59:59Z"),
      row("staff:audit", null, "2026-12-09T12:00:01Z"),
      row("staff:accounts", null, "2026-12-09T12:00:00Z"),
      row("staff:partners", null, null, "read"),
      row("staff:no_longer_a_policy"),
    ],
    now,
  );
  // In the order of STAFF_POLICIES; revoked, expired and unknown ones grant nothing.
  expect(held).toEqual({
    staffPolicies: ["staff:support", "staff:audit"],
    staffReadOnly: ["staff:partners"],
  });
});

test("a read-only policy counts on a request that changes nothing, never on a change", () => {
  const reader = {
    directusUserId: "d3",
    isStaff: true,
    staffPolicies: ["staff:support"] as StaffPolicy[],
    staffReadOnly: ["staff:billing"] as StaffPolicy[],
  };
  for (const method of ["GET", "head", "OPTIONS"])
    expect(hasStaffPolicy(staffForRequest(reader, method), "staff:billing")).toBe(true);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"])
    expect(hasStaffPolicy(staffForRequest(reader, method), "staff:billing")).toBe(false);
  expect(hasStaffPolicy(reader, "staff:billing")).toBe(false);
  expect(hasStaffPolicy(staffForRequest(reader, "POST"), "staff:support")).toBe(true);
});

test("a mixed GTM key is unusable even when revocation leaves just one effective grant", () => {
  const holder = { ...staff, staffPolicies: ["staff:gtm_ingest"] as const };
  expect(keyStaffPolicies(["staff:gtm_ingest", "staff:accounts"], holder)).toEqual({
    staffPolicies: [],
    staffReadOnly: [],
  });
  expect(keyStaffPolicies(["staff:gtm_ingest"], holder).staffPolicies).toEqual([
    "staff:gtm_ingest",
  ]);
});

test("a key uses its scopes only within what its staff member holds, at their level, never grants or joins", () => {
  expect(
    keyStaffPolicies(["staff:accounts", "staff:grant", "staff:support_join", "staff:audit"], staff),
  ).toEqual({ staffPolicies: ["staff:accounts", "staff:audit"], staffReadOnly: [] });
  const narrowed = {
    ...staff,
    staffPolicies: ["staff:accounts", "staff:grant"] as StaffPolicy[],
    staffReadOnly: ["staff:audit"] as StaffPolicy[],
  };
  expect(keyStaffPolicies(["staff:accounts", "staff:audit", "staff:grant"], narrowed)).toEqual({
    staffPolicies: ["staff:accounts"],
    staffReadOnly: ["staff:audit"],
  });
  expect(keyStaffPolicies(["staff:accounts"], user)).toEqual({
    staffPolicies: [],
    staffReadOnly: [],
  });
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

test("billing, changing a live audience and enabling automation require recent confirmation", async () => {
  const audit = new MemoryStaffAudit();
  const sensitive: [StaffPolicy, string, Record<string, unknown>?][] = [
    ["staff:accounts", "accounts.enable"],
    ["staff:accounts", "accounts.offer_template.change"],
    ["staff:accounts", "accounts.offer_template.reset"],
    ["staff:accounts", "accounts.document.accept_outside"],
    ["staff:accounts", "accounts.document.countersign"],
    ["staff:accounts", "accounts.document.void"],
    ["staff:accounts", "accounts.document.evidence"],
    ["staff:accounts", "staff.data_room.override"],
    ["staff:accounts", "staff.data_room.config"],
    ["staff:billing", "billing_account.invoice.mark_paid"],
    ["staff:billing", "billing_account.manager.assign"],
    ["staff:billing", "billing_account.details.update"],
    ["staff:billing", "admin.billing.invoice.remind"],
    ["staff:workspaces", "org.ai_providers.set"],
    ["staff:workspaces", "workspace.usage.reset"],
    ["staff:set_tier", "workspace.tier.update"],
    ["staff:set_tier", "free_limit.update"],
    ["staff:partners", "staff.partners.workspace_handoff.complete"],
    ["staff:partners", "staff.partners.commissions.bulk_payout"],
    ["staff:announcements", "announcement.publish"],
    ["staff:announcements", "announcement.expiry.update", { expires_at: "2099-12-01T12:00:00Z" }],
    ["staff:communications_send", "communications.suppressions.import"],
    ["staff:automations_run", "automation.update", { enabled: true }],
    ["staff:automations_run", "automation.run"],
    ["staff:automations_run", "automation_run.retry"],
  ];
  for (const [permission, action, detail] of sensitive) {
    const entry = { permission, action, ...(detail && { detail }) };
    await expect(requireStaff(audit, staff, entry)).rejects.toMatchObject({
      code: "staff.confirmation_required",
    });
    const key = {
      ...staff,
      authKind: "staff_api_key" as const,
      isStaff: false,
      staffConfirmed: true,
    };
    if (permission === "staff:automations_run") await requireStaff(audit, key, entry);
    else
      await expect(requireStaff(audit, key, entry)).rejects.toMatchObject({
        code: "access.staff_only",
      });
    await requireStaff(audit, { ...staff, staffConfirmed: true }, entry);
  }
  expect(audit.entries).toHaveLength(sensitive.length + 3);
});

test("customer document delivery and invoice changes need fresh confirmation on a laptop", async () => {
  const audit = new MemoryStaffAudit();
  for (const action of [
    "accounts.invoice.upsert",
    "accounts.document.signer.set",
    "accounts.demo.publish",
    "accounts.document.send",
  ]) {
    const entry = { permission: "staff:accounts" as const, action };
    await expect(requireStaff(audit, staff, entry)).rejects.toMatchObject({
      code: "staff.confirmation_required",
    });
    await requireStaff(audit, { ...staff, staffConfirmed: true }, entry);
  }
  expect(audit.entries).toHaveLength(4);
});

test("an older session can read billing, stop automations and take a notice down", async () => {
  const audit = new MemoryStaffAudit();
  await requireStaff(audit, staff, {
    permission: "staff:billing",
    action: "billing_account.overview.read",
  });
  await requireStaff(audit, staff, {
    permission: "staff:announcements",
    action: "announcement.expiry.update",
    detail: { expires_at: "2000-01-01T00:00:00Z" },
  });
  await requireStaff(audit, staff, {
    permission: "staff:automations",
    action: "automation.update",
    detail: { enabled: false },
  });
  await requireStaff(audit, staff, {
    permission: "staff:communications_send",
    action: "communications.campaign.pause",
  });
  expect(audit.entries).toHaveLength(4);
});

test("each use is recorded before the action; a refusal records nothing", async () => {
  const audit = new MemoryStaffAudit();
  await requireStaff(
    audit,
    { ...staff, staffConfirmed: true },
    {
      permission: "staff:billing",
      action: "billing_account.discount.update",
      targetType: "billing_account",
      targetId: "b1",
      detail: { percent_discount: 10 },
    },
  );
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
