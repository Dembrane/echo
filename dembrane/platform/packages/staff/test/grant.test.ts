import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit } from "@dembrane/access";
import { type Db, schema } from "@dembrane/db";
import { STAFF_ROLE, staffGrants } from "../src/grant";

interface FakeUser {
  id: string;
  email: string;
  status: string;
  roleId: string | null;
}

/**
 * Minimal in-memory Drizzle-shaped mock covering the exact queries executed by `staffGrants.revoke`
 * so we can unit-test shared-workspace and host-org membership cleanup without Postgres.
 */
function createFakeGrantDb() {
  const adminRoleId = "role-admin";
  const basicRoleId = "role-basic";
  const staffActorId = "directus-actor";
  const revokedDirectusId = "directus-revoked";
  const revokedAppUserId = "app-revoked";
  const otherAppUserId = "app-other";
  const staffHostOrgId = "org-staff-shared";
  const unrelatedOrgId = "org-unrelated";
  const sharedWs1 = "ws-shared-1";
  const sharedWs2 = "ws-shared-2";
  const unrelatedWs = "ws-unrelated";

  const roles = new Map<string, string>([
    [adminRoleId, STAFF_ROLE],
    [basicRoleId, "Basic"],
  ]);
  const users = new Map<string, FakeUser>([
    [
      staffActorId,
      { id: staffActorId, email: "actor@example.test", status: "active", roleId: adminRoleId },
    ],
    [
      revokedDirectusId,
      {
        id: revokedDirectusId,
        email: "former-staff@example.test",
        status: "active",
        roleId: adminRoleId,
      },
    ],
  ]);
  const appUsers = [
    { id: revokedAppUserId, directus_user_id: revokedDirectusId },
    { id: otherAppUserId, directus_user_id: staffActorId },
  ];
  const sharedWorkspaces = [
    { orgId: "org-client-1", workspaceId: sharedWs1, hostOrgId: staffHostOrgId },
    { orgId: "org-client-2", workspaceId: sharedWs2, hostOrgId: staffHostOrgId },
  ];

  const workspaceMemberships = [
    { id: "wm-1", user_id: revokedAppUserId, workspace_id: sharedWs1, role: "admin" },
    { id: "wm-2", user_id: revokedAppUserId, workspace_id: sharedWs2, role: "admin" },
    { id: "wm-3", user_id: revokedAppUserId, workspace_id: unrelatedWs, role: "member" },
    { id: "wm-4", user_id: otherAppUserId, workspace_id: sharedWs1, role: "admin" },
  ];
  const orgMemberships = [
    { id: "om-1", user_id: revokedAppUserId, org_id: staffHostOrgId, role: "admin" },
    { id: "om-2", user_id: revokedAppUserId, org_id: unrelatedOrgId, role: "member" },
    { id: "om-3", user_id: otherAppUserId, org_id: staffHostOrgId, role: "admin" },
  ];

  const deletedTables: Array<{ table: unknown; where: unknown }> = [];

  function extractStrings(expr: unknown): string[] {
    const found: string[] = [];
    const seen = new Set<unknown>();
    function walk(node: unknown) {
      if (typeof node === "string") {
        found.push(node);
        return;
      }
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      if (!node || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      const rec = node as Record<string, unknown>;
      const ctorName = (node as { constructor?: { name?: string } }).constructor?.name;
      if (ctorName === "StringChunk") return;
      if ("value" in rec) {
        if (typeof rec.value === "string") found.push(rec.value);
        else if (Array.isArray(rec.value)) {
          for (const item of rec.value) {
            if (typeof item === "string") found.push(item);
          }
        }
      }
      if (Array.isArray(rec.queryChunks)) {
        for (const chunk of rec.queryChunks) walk(chunk);
      }
    }
    walk(expr);
    return found;
  }

  function makeConn() {
    return {
      select(_shape?: unknown) {
        let fromTable: unknown = null;
        let whereExpr: unknown = null;
        const resolve = (): unknown[] => {
          if (fromTable === schema.directus_users) {
            const vals = extractStrings(whereExpr);
            const email = vals[0]?.toLowerCase();
            const match = [...users.values()].find((u) => u.email.toLowerCase() === email);
            if (!match) return [];
            return [
              {
                id: match.id,
                email: match.email,
                status: match.status,
                role: match.roleId ? (roles.get(match.roleId) ?? null) : null,
              },
            ];
          }
          if (fromTable === schema.directus_settings) {
            return [{ role: basicRoleId }];
          }
          if (fromTable === schema.directus_access) {
            return [];
          }
          if (fromTable === schema.app_user) {
            const vals = extractStrings(whereExpr);
            const directusId = vals[0];
            return appUsers
              .filter((u) => u.directus_user_id === directusId)
              .map((u) => ({ id: u.id }));
          }
          if (fromTable === schema.account_shared_workspace) {
            return sharedWorkspaces.map((s) => ({
              workspaceId: s.workspaceId,
              hostOrgId: s.hostOrgId,
            }));
          }
          return [];
        };
        const builder = {
          from(t: unknown) {
            fromTable = t;
            return builder;
          },
          leftJoin() {
            return builder;
          },
          innerJoin() {
            return builder;
          },
          where(w: unknown) {
            whereExpr = w;
            return builder;
          },
          limit() {
            return Promise.resolve(resolve());
          },
          // biome-ignore lint/suspicious/noThenProperty: Drizzle queries are thenables
          then(onFulfilled: (v: unknown[]) => unknown, onRejected?: (e: unknown) => unknown) {
            return Promise.resolve(resolve()).then(onFulfilled, onRejected);
          },
        };
        return builder;
      },
      update(table: unknown) {
        return {
          set(values: Record<string, unknown>) {
            return {
              where(w: unknown) {
                if (table === schema.directus_users) {
                  const id = extractStrings(w)[0];
                  const user = id ? users.get(id) : undefined;
                  if (user && "role" in values) {
                    user.roleId = (values.role as string | null) ?? null;
                  }
                }
                return Promise.resolve();
              },
            };
          },
        };
      },
      delete(table: unknown) {
        return {
          where(w: unknown) {
            deletedTables.push({ table, where: w });
            const vals = new Set(extractStrings(w));
            if (table === schema.workspace_membership) {
              for (let i = workspaceMemberships.length - 1; i >= 0; i--) {
                const row = workspaceMemberships[i]!;
                if (vals.has(row.user_id) && vals.has(row.workspace_id)) {
                  workspaceMemberships.splice(i, 1);
                }
              }
            }
            if (table === schema.org_membership) {
              for (let i = orgMemberships.length - 1; i >= 0; i--) {
                const row = orgMemberships[i]!;
                if (vals.has(row.user_id) && vals.has(row.org_id)) {
                  orgMemberships.splice(i, 1);
                }
              }
            }
            return Promise.resolve();
          },
        };
      },
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        return fn(makeConn());
      },
    };
  }

  return {
    db: makeConn() as unknown as Db,
    users,
    workspaceMemberships,
    orgMemberships,
    deletedTables,
    ids: {
      revokedDirectusId,
      revokedAppUserId,
      otherAppUserId,
      staffHostOrgId,
      unrelatedOrgId,
      sharedWs1,
      sharedWs2,
      unrelatedWs,
      basicRoleId,
    },
  };
}

describe("staffGrants.revoke shared-workspace cleanup", () => {
  test("revoking staff strips org_membership in shared-workspace host orgs and direct workspace_membership on shared workspaces", async () => {
    const env = createFakeGrantDb();
    const audit = new MemoryStaffAudit();
    const grants = staffGrants(env.db, audit);

    const result = await grants.revoke("former-staff@example.test", "actor@example.test");
    expect(result).toEqual({ changed: true, userId: env.ids.revokedDirectusId });

    // Directus role reverted to default signup role
    expect(env.users.get(env.ids.revokedDirectusId)?.roleId).toBe(env.ids.basicRoleId);

    // Revoked user's direct memberships on shared workspaces are removed; unrelated & other users kept
    expect(env.workspaceMemberships).toEqual([
      {
        id: "wm-3",
        user_id: env.ids.revokedAppUserId,
        workspace_id: env.ids.unrelatedWs,
        role: "member",
      },
      {
        id: "wm-4",
        user_id: env.ids.otherAppUserId,
        workspace_id: env.ids.sharedWs1,
        role: "admin",
      },
    ]);

    // Revoked user's org_membership in the shared-workspace host org is removed; unrelated & other users kept
    expect(env.orgMemberships).toEqual([
      {
        id: "om-2",
        user_id: env.ids.revokedAppUserId,
        org_id: env.ids.unrelatedOrgId,
        role: "member",
      },
      {
        id: "om-3",
        user_id: env.ids.otherAppUserId,
        org_id: env.ids.staffHostOrgId,
        role: "admin",
      },
    ]);

    expect(audit.entries.at(-1)?.action).toBe("staff.revoke");
  });
});
