import { beforeEach, describe, expect, test } from "bun:test";
import { ForbiddenError, NotFoundError } from "@dembrane/core";
import {
  Access,
  MemoryAccessStore,
  mayChangeMember,
  mayGrantCustomRole,
  mayGrantRole,
  membershipPolicies,
  missingPrerequisites,
  POLICIES,
  POLICY_REQUIRES,
  type Policy,
  type Principal,
  ROLE_POLICIES,
  resolveProject,
  resolveWorkspace,
  roleUnderCustom,
  SUPPORT_APPROVED,
  SUPPORT_READ_ONLY,
  WORKSPACE_ROLES,
  type WorkspaceRole,
} from "../src";

const now = new Date("2026-09-27T12:00:00Z");
const ada = { appUserId: "u-ada", directusUserId: "d-ada" } satisfies Principal;

let store: MemoryAccessStore;
let access: Access;

function workspace(tier = "changemaker") {
  store.workspaces.set("w", {
    id: "w",
    orgId: "org",
    visibility: "open_to_organisation",
    deleted: false,
    stickyRemoved: [],
    inheritOrgMembers: false,
    tier,
  });
  store.projects.set("p", {
    id: "p",
    workspaceId: "w",
    visibility: "workspace",
    deleted: false,
    legacyOwnerDirectusUserId: null,
  });
  store.projects.set("private", {
    id: "private",
    workspaceId: "w",
    visibility: "private",
    deleted: false,
    legacyOwnerDirectusUserId: null,
  });
}

/** Ada holds a custom role with these policies, stored under `role`. */
function holds(policies: unknown, over: Record<string, unknown> = {}) {
  store.memberships = [
    {
      workspaceId: "w",
      appUserId: ada.appUserId,
      role: "member",
      customPolicies: [],
      customRole: { id: "r", name: "Reader", policies },
      source: "direct",
      ...over,
    },
  ];
}

const may = (policy: Policy, projectId = "p") =>
  access.project(ada, projectId, policy, now).then(
    () => true,
    (err) => {
      if (err instanceof ForbiddenError || err instanceof NotFoundError) return false;
      throw err;
    },
  );

beforeEach(() => {
  store = new MemoryAccessStore();
  access = new Access(store);
  workspace();
});

describe("a custom role replaces the built-in set", () => {
  test("narrower than member: only what it lists, on projects and the workspace", async () => {
    holds(["project:read", "report:view"]);
    expect(await may("report:view")).toBe(true);
    expect(await may("conversation:read")).toBe(false);
    for (const p of ROLE_POLICIES.member)
      expect(await may(p)).toBe(p === "project:read" || p === "report:view");
    await expect(access.workspace(ada, "w", "project:create", now)).rejects.toThrow(ForbiddenError);
  });

  test("wider than member: management policies the stored role does not have", async () => {
    holds(["project:read", "member:manage", "workspace:webhooks", "conversation:read"]);
    expect((await access.workspace(ada, "w", "member:manage", now)).role).toBe("member");
    expect(await may("workspace:webhooks")).toBe(true);
  });

  test("extra policies on the membership no longer count", async () => {
    holds(["project:read"], { customPolicies: ["project:delete"] });
    expect(await may("project:delete")).toBe(false);
  });

  test("editing the role changes the next decision, both ways", async () => {
    holds(["project:read"]);
    expect(await may("conversation:read")).toBe(false);
    holds(["project:read", "conversation:read"]);
    expect(await may("conversation:read")).toBe(true);
    holds(["project:read"]);
    expect(await may("conversation:read")).toBe(false);
  });

  test("unknown strings and a stray '*' grant nothing", async () => {
    holds(["project:read", "*", "conversation:everything", 7, null]);
    const got = await resolveWorkspace(store, "w", ada, now);
    expect([...(got?.policies ?? [])]).toEqual(["project:read"]);
    holds("*");
    expect(await resolveProject(store, "p", ada, now)).toBeNull();
  });

  test("a role that is gone grants nothing, never the stored role's set", async () => {
    holds([]);
    expect(await resolveProject(store, "p", ada, now)).toBeNull();
    await expect(access.workspace(ada, "w", "project:read", now)).rejects.toThrow(ForbiddenError);
    // Nor does the organisation role stand in: the direct row still wins.
    store.orgRoles.set("org:u-ada", "owner");
    expect(await resolveProject(store, "p", ada, now)).toBeNull();
  });

  test("a role without project:read reaches no project", async () => {
    holds(["member:invite"]);
    await expect(access.project(ada, "p", "project:read", now)).rejects.toThrow(NotFoundError);
  });

  test("private projects need a share, whatever the role lists", async () => {
    holds([...POLICIES]);
    expect(await resolveProject(store, "private", ada, now)).toBeNull();
    store.shares.add("private:u-ada");
    expect((await resolveProject(store, "private", ada, now))?.source).toBe("project_share");
  });

  test("the custom role's name travels with the access", async () => {
    holds(["project:read"]);
    expect((await resolveProject(store, "p", ada, now))?.customRole).toEqual({
      id: "r",
      name: "Reader",
    });
  });
});

describe("what a custom role does not change", () => {
  test("tier gates still apply", async () => {
    workspace("free");
    holds(["project:read", "conversation:read", "workspace:webhooks"]);
    await expect(access.project(ada, "p", "workspace:webhooks", now)).rejects.toMatchObject({
      code: "billing.tier_required",
    });
  });

  test("a support visit ignores any custom role left on its row", async () => {
    for (const approved of [false, true]) {
      holds([...POLICIES], { role: "admin", source: "staff_support", supportApproved: approved });
      const limit = approved ? SUPPORT_APPROVED : SUPPORT_READ_ONLY;
      const got = await resolveWorkspace(store, "w", ada, now);
      expect(got?.customRole).toBeUndefined();
      expect(got?.limitedTo).toBe(limit);
      for (const p of POLICIES) expect(await may(p)).toBe(limit.has(p));
    }
  });

  test("a support visit with a narrow custom role on its row reads as before", async () => {
    holds([], { role: "admin", source: "staff_support" });
    expect(await may("conversation:read")).toBe(true);
  });

  test("built-in roles keep their extra policies", async () => {
    store.memberships = [
      {
        workspaceId: "w",
        appUserId: ada.appUserId,
        role: "observer",
        customPolicies: ["chat:use", "nonsense"],
        source: "direct",
      },
    ];
    expect(await may("chat:use")).toBe(true);
    expect(await may("project:update")).toBe(false);
  });

  test("an inherited role is always the built-in one", async () => {
    store.orgRoles.set("org:u-ada", "admin");
    const got = await resolveWorkspace(store, "w", ada, now);
    expect(got?.customRole).toBeUndefined();
    expect(got?.policies).toBe(ROLE_POLICIES.admin);
  });
});

describe("prerequisites", () => {
  test("every built-in role satisfies them", () => {
    for (const role of WORKSPACE_ROLES)
      expect(missingPrerequisites(ROLE_POLICIES[role])).toEqual([]);
  });

  test("they are followed all the way down", () => {
    expect(missingPrerequisites(["chat:use"])).toEqual(["project:read", "conversation:read"]);
  });

  test("anything that shows, edits or sends what was said needs conversation:read", () => {
    for (const p of [
      "project:update",
      "chat:use",
      "report:generate",
      "conversation:delete",
      "workspace:export",
      "workspace:webhooks",
    ] as const)
      expect(missingPrerequisites([p])).toContain("conversation:read");
  });

  test("deleting projects comes with deleting conversations, which go with them", () => {
    expect(missingPrerequisites(["project:read", "project:delete"])).toEqual([
      "conversation:read",
      "conversation:delete",
    ]);
  });

  test("they name only known policies", () => {
    for (const [p, needs] of Object.entries(POLICY_REQUIRES))
      expect([p, ...needs].every((x) => (POLICIES as readonly string[]).includes(x))).toBe(true);
  });
});

describe("who may hand out and take away", () => {
  const builtIn = (role: WorkspaceRole) => ({ role, policies: ROLE_POLICIES[role] });
  const custom = (policies: Policy[]) => ({
    role: "member" as const,
    policies: membershipPolicies("member", [], { policies }),
    customRole: {},
  });

  test("built-in granters keep the ladder", () => {
    expect(mayGrantRole(builtIn("admin"), "admin")).toBe(true);
    expect(mayGrantRole(builtIn("admin"), "owner")).toBe(false);
    expect(mayGrantRole(builtIn("member"), "billing")).toBe(false);
  });

  test("a custom granter hands out only built-in roles inside its own set", () => {
    const small = custom(["member:invite", "project:read", "conversation:read", "report:view"]);
    expect(mayGrantRole(small, "observer")).toBe(true);
    // The stored role is member, but member holds more than this role does.
    expect(mayGrantRole(small, "member")).toBe(false);
    expect(mayGrantRole(custom([...ROLE_POLICIES.member]), "member")).toBe(true);
  });

  test("a custom granter never makes an admin or owner, even holding every policy", () => {
    const all = custom([...POLICIES]);
    expect(mayGrantRole(all, "admin")).toBe(false);
    expect(mayGrantRole(all, "owner")).toBe(false);
  });

  test("custom roles are granted by policy set, whatever the granter's rank", () => {
    expect(mayGrantCustomRole(builtIn("member"), ["project:read", "chat:use"])).toBe(true);
    expect(mayGrantCustomRole(builtIn("member"), ["member:manage"])).toBe(false);
    expect(mayGrantCustomRole(custom(["project:read"]), ["project:read"])).toBe(true);
    expect(mayGrantCustomRole(custom(["project:read"]), ["report:view"])).toBe(false);
  });

  test("a custom actor changes only members inside its own set, never admins or owners", () => {
    const manager = custom(["member:manage", "project:read"]);
    expect(mayChangeMember(manager, custom(["project:read"]))).toBe(true);
    expect(mayChangeMember(manager, builtIn("member"))).toBe(false);
    expect(mayChangeMember(custom([...POLICIES]), builtIn("admin"))).toBe(false);
  });

  test("a built-in actor cannot change a custom role holder with more than they hold", () => {
    const member = { role: "member" as const, policies: ROLE_POLICIES.member };
    expect(mayChangeMember(member, custom(["member:manage"]))).toBe(false);
    expect(mayChangeMember(member, custom(["project:read"]))).toBe(true);
    // Between built-in roles nothing changes.
    expect(mayChangeMember(member, builtIn("admin"))).toBe(true);
  });
});

describe("the role stored under a custom role", () => {
  const seen: Policy[] = ["project:read", "conversation:read", "report:view"];

  test("is observer once everything an observer may do is within it", () => {
    for (const standing of ["member", "external"] as const) {
      expect(roleUnderCustom(standing, seen)).toBe("observer");
      expect(roleUnderCustom(standing, [...seen, "chat:use"])).toBe("observer");
    }
  });

  test("is billing for a set that covers billing and no reading", () => {
    expect(roleUnderCustom("member", [...ROLE_POLICIES.billing])).toBe("billing");
  });

  test("is the holder's standing when no built-in role fits within it", () => {
    expect(roleUnderCustom("member", ["project:read", "report:view"])).toBe("member");
    expect(roleUnderCustom("external", ["project:read"])).toBe("external");
  });

  test("never allows more than the set when it narrows", () => {
    for (const policy of POLICIES) {
      const set = new Set<Policy>([...seen, policy]);
      const under = roleUnderCustom("member", set);
      expect([...ROLE_POLICIES[under]].every((p) => set.has(p))).toBe(true);
    }
  });
});
