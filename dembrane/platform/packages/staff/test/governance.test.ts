import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES, type StaffPolicy } from "@dembrane/access";
import { newId, PlatformError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { Hono } from "hono";
import {
  createStaffGovernanceRoutes,
  escapeCsvCell,
  formatAuditEventsCsv,
  parseAuditDateBound,
} from "../src/governance-routes";
import {
  type ActiveSupportSessionItem,
  type AuditEventsFilter,
  type AuditEventsResult,
  parseStaffKeyAgent,
  type RevokeSupportSessionResult,
  type StaffAuditEventItem,
  type StaffGovernanceStorage,
  type StaffRosterSnapshot,
  staffGovernanceStorage,
} from "../src/governance-storage";
import { EMAIL_SCRUB_COLUMNS, scrubEmailInOptionalTables } from "../src/privacy-storage";

const STAFF_ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const STAFF_AUDITOR_ID = "22222222-2222-4222-8222-222222222222";
const STAFF_SUPPORT_ID = "33333333-3333-4333-8333-333333333333";
const LIMITED_KEY_USER_ID = "44444444-4444-4444-8444-444444444444";
const NON_STAFF_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_SUPPORT_ID = "66666666-6666-4666-8666-666666666666";

const SESSION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const EMAIL_BY_USER_ID: Record<string, string> = {
  [STAFF_ADMIN_ID]: "jorim@example.test",
  [STAFF_AUDITOR_ID]: "auditor@example.test",
  [STAFF_SUPPORT_ID]: "support@example.test",
  [LIMITED_KEY_USER_ID]: "sam@example.test",
  [NON_STAFF_ID]: "customer@gemeente.nl",
};

const USERS: Record<string, Signed | null> = {
  admin: {
    directusUserId: STAFF_ADMIN_ID,
    appUserId: "a1111111-1111-4111-8111-111111111111",
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: STAFF_POLICIES,
  },
  auditorOnly: {
    directusUserId: STAFF_AUDITOR_ID,
    appUserId: "a2222222-2222-4222-8222-222222222222",
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: ["staff:audit"],
  },
  supportJoinOnly: {
    directusUserId: STAFF_SUPPORT_ID,
    appUserId: "a3333333-3333-4333-8333-333333333333",
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: ["staff:support_join"],
  },
  // Another support colleague: may visit workspaces, but the seeded visit is not theirs.
  otherSupportJoin: {
    directusUserId: OTHER_SUPPORT_ID,
    appUserId: "a6666666-6666-4666-8666-666666666666",
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: ["staff:support_join", "staff:support"],
  },
  accountsKeyOnly: {
    directusUserId: LIMITED_KEY_USER_ID,
    appUserId: null,
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: ["staff:accounts"],
  },
  customer: {
    directusUserId: NON_STAFF_ID,
    appUserId: "a5555555-5555-4555-8555-555555555555",
    isStaff: false,
  },
  anon: null,
};

function createMemoryGovernanceStorage(audit: MemoryStaffAudit): {
  storage: StaffGovernanceStorage;
  sessions: Map<string, ActiveSupportSessionItem>;
  seededAuditEvents: StaffAuditEventItem[];
} {
  const sessions = new Map<string, ActiveSupportSessionItem>([
    [
      SESSION_ID,
      {
        id: SESSION_ID,
        workspace_id: WORKSPACE_ID,
        workspace_name: "Gemeente Utrecht Participatie",
        org_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        org_name: "Gemeente Utrecht",
        staff_user_id: STAFF_SUPPORT_ID,
        staff_app_user_id: "a3333333-3333-4333-8333-333333333333",
        staff_email: "support@example.test",
        staff_name: "Sanne Support",
        mode: "read_only",
        expires_at: "2026-12-09T10:00:00.000Z",
        created_at: "2026-12-08T10:00:00.000Z",
      },
    ],
  ]);

  // Visits that ended, so a second revoke answers that nothing changed.
  const ended = new Map<string, { session: ActiveSupportSessionItem; at: string }>();

  const seededAuditEvents: StaffAuditEventItem[] = [
    {
      id: newId(),
      created_at: "2026-12-08T11:30:00.000Z",
      staff_user_id: STAFF_ADMIN_ID,
      staff_email: "jorim@example.test",
      staff_name: "Jorim",
      permission: "staff:billing",
      action: "billing_account.discount.update",
      target_type: "billing_account",
      target_id: "ba-utrecht",
      detail: { discount_pct: 15 },
      request_id: "req-101",
    },
    {
      id: newId(),
      created_at: "2026-12-07T09:15:00.000Z",
      staff_user_id: STAFF_SUPPORT_ID,
      staff_email: "support@example.test",
      staff_name: "Sanne Support",
      permission: "staff:support_join",
      action: "workspace.support.join",
      target_type: "workspace",
      target_id: WORKSPACE_ID,
      detail: { mode: "read_only" },
      request_id: "req-100",
    },
  ];

  const storage: StaffGovernanceStorage = {
    async getStaffRoster(): Promise<StaffRosterSnapshot> {
      return {
        staff_principals: [
          {
            id: STAFF_ADMIN_ID,
            email: "jorim@example.test",
            name: "Jorim",
            role: "Administrator",
            status: "active",
            is_staff: true,
            policies: [...STAFF_POLICIES],
            last_audit_at: "2026-12-08T11:30:00.000Z",
            audit_count_30d: 14,
          },
          {
            id: "99999999-9999-4999-8999-999999999999",
            email: "former@example.test",
            name: "Former Colleague",
            role: "Basic User",
            status: "active",
            is_staff: false,
            policies: [],
            last_audit_at: "2026-11-20T08:00:00.000Z",
            audit_count_30d: 2,
          },
        ],
        staff_keys: [
          {
            id: KEY_ID,
            label: "sam-crm-sync",
            name: "sam-crm-sync",
            staff_user_id: LIMITED_KEY_USER_ID,
            staff_email: "sam@example.test",
            scopes: ["staff:accounts", "staff:privacy"],
            policies: ["staff:accounts", "staff:privacy"],
            created_at: "2026-11-01T00:00:00.000Z",
            last_used_at: "2026-12-08T11:00:00.000Z",
            expires_at: "2027-11-01T00:00:00.000Z",
            revoked_at: null,
          },
        ],
        active_support_sessions: [...sessions.values()],
        available_policies: [...STAFF_POLICIES],
      };
    },

    async revokeSupportSession(
      sessionId: string,
      actorDirectusUserId: string,
      now: Date,
      ownOnly = false,
    ): Promise<RevokeSupportSessionResult | "not_own" | null> {
      const found = sessions.get(sessionId) ?? ended.get(sessionId)?.session;
      if (!found) return null;
      if (ownOnly && found.staff_user_id !== actorDirectusUserId) return "not_own";
      const before = ended.get(sessionId);
      const endedAt = before?.at ?? now.toISOString();
      sessions.delete(sessionId);
      ended.set(sessionId, { session: found, at: endedAt });
      return {
        id: sessionId,
        workspace_id: found.workspace_id,
        staff_user_id: found.staff_user_id,
        staff_app_user_id: found.staff_app_user_id,
        status: "revoked",
        expires_at: endedAt,
        ended_at: endedAt,
        already_ended: before !== undefined,
      };
    },

    async listAuditEvents(filter: AuditEventsFilter): Promise<AuditEventsResult> {
      const liveRecorded: StaffAuditEventItem[] = audit.entries.map((e, idx) => ({
        id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
        created_at: "2026-12-08T12:00:00.000Z",
        staff_user_id: e.staffUserId,
        staff_email: EMAIL_BY_USER_ID[e.staffUserId] ?? null,
        staff_name: null,
        permission: e.permission,
        action: e.action,
        target_type: e.targetType ?? null,
        target_id: e.targetId ?? null,
        detail: e.detail ?? null,
        request_id: e.requestId ?? null,
      }));

      const all = [...liveRecorded.reverse(), ...seededAuditEvents];
      const filtered = all.filter((ev) => {
        if (filter.staffUserId && ev.staff_user_id !== filter.staffUserId) return false;
        if (filter.permission && ev.permission !== filter.permission) return false;
        if (filter.targetType && ev.target_type !== filter.targetType) return false;
        if (filter.action && !ev.action.toLowerCase().includes(filter.action.toLowerCase())) {
          return false;
        }
        if (filter.actor) {
          const needle = filter.actor.toLowerCase();
          const actorHay = [ev.staff_user_id, ev.staff_email ?? "", ev.staff_name ?? ""]
            .join(" ")
            .toLowerCase();
          if (!actorHay.includes(needle)) return false;
        }
        if (filter.from && new Date(ev.created_at).getTime() < filter.from.getTime()) {
          return false;
        }
        if (filter.to && new Date(ev.created_at).getTime() > filter.to.getTime()) {
          return false;
        }
        if (filter.q) {
          const needle = filter.q.toLowerCase();
          const hay = [
            ev.action,
            ev.permission,
            ev.target_type ?? "",
            ev.target_id ?? "",
            ev.staff_email ?? "",
            ev.staff_name ?? "",
            JSON.stringify(ev.detail ?? {}),
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });

      const counts = new Map<string, number>();
      for (const ev of all) {
        counts.set(ev.permission, (counts.get(ev.permission) ?? 0) + 1);
      }
      const permissionsFacet = [...counts.entries()]
        .map(([permission, count]) => ({ permission, count }))
        .sort((a, b) => b.count - a.count || a.permission.localeCompare(b.permission));

      return {
        items: filtered.slice(0, filter.limit ?? 100),
        permissions_facet: permissionsFacet,
        count_30d: all.length,
      };
    },
  };

  return { storage, sessions, seededAuditEvents };
}

function harness(opts: { lastVisit?: boolean } = {}) {
  const staffAudit = new MemoryStaffAudit();
  const mem = createMemoryGovernanceStorage(staffAudit);
  const fixedNow = new Date("2026-12-08T12:00:00.000Z");
  // What the customer side is asked to do when a visit ends, in order.
  const customer: string[] = [];
  const support = {
    maybeAutoDisable: async (workspaceId: string) => {
      customer.push(`auto_disable:${workspaceId}`);
      return opts.lastVisit === true;
    },
    notice: async (workspaceId: string, eventCode: string, _actor: unknown, staff: unknown) => {
      customer.push(`notice:${workspaceId}:${eventCode}:${String(staff)}`);
    },
  };

  const app = new Hono<Env>();
  app.use("*", async (c, next) => {
    const whoKey = c.req.header("x-test-user") ?? "anon";
    c.set("principal", USERS[whoKey] ?? null);
    c.set("requestId", "req-gov-test");
    await next();
  });
  app.onError((err, c) => {
    if (err instanceof PlatformError) {
      return c.json(
        { code: err.code, message: err.message },
        err.status as 400 | 401 | 403 | 404 | 409,
      );
    }
    throw err;
  });
  app.route(
    "/",
    createStaffGovernanceRoutes({
      storage: mem.storage,
      staffAudit,
      support,
      clock: () => fixedNow,
    }),
  );

  async function call(who: keyof typeof USERS, method: string, path: string) {
    return app.request(path, {
      method,
      headers: { "x-test-user": who },
    });
  }

  return { call, staffAudit, mem, fixedNow, customer };
}

describe("parseStaffKeyAgent", () => {
  test("parses scoped staff-api-key userAgent metadata without exposing tokens", () => {
    const created = new Date("2026-12-01T00:00:00.000Z");
    const untilEpoch = Math.floor(new Date("2027-06-01T00:00:00.000Z").getTime() / 1000);
    const parsed = parseStaffKeyAgent(
      `staff-api-key:sam-agent|until=${untilEpoch}|scope=staff:accounts,staff:support_open,unknown:policy`,
      created,
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.label).toBe("sam-agent");
    expect(parsed?.until.toISOString()).toBe("2027-06-01T00:00:00.000Z");
    expect(parsed?.scopes).toEqual(["staff:accounts", "staff:support_open"]);
  });

  test("returns null for regular browser user agents and falls back to default scopes for legacy keys", () => {
    const created = new Date("2026-01-01T00:00:00.000Z");
    expect(parseStaffKeyAgent("Mozilla/5.0 Macintosh", created)).toBeNull();

    const legacy = parseStaffKeyAgent("staff-api-key:legacy-sync", created);
    expect(legacy?.label).toBe("legacy-sync");
    expect(legacy?.scopes).toEqual([
      "staff:accounts",
      "staff:workspaces",
      "staff:announcements",
    ] satisfies StaffPolicy[]);
  });
});

describe("parseStaffKeyAgent and the policies no key may hold", () => {
  test("a scope no key may hold is never listed, whatever the session says", () => {
    const created = new Date("2026-12-01T00:00:00.000Z");
    expect(
      parseStaffKeyAgent(
        "staff-api-key:cli|scope=staff:accounts,staff:support_join,staff:grant,staff:privacy,staff:communications_send,staff:audit",
        created,
      )?.scopes,
    ).toEqual(["staff:accounts", "staff:audit"]);
    expect(
      parseStaffKeyAgent("staff-api-key:cli|scope=staff:grant,staff:support_join", created)?.scopes,
    ).toEqual([]);
  });
});

describe("createStaffGovernanceRoutes", () => {
  test("enforces staff:audit on roster & audit-events, and rejects non-staff or unscoped keys", async () => {
    const { call } = harness();

    expect((await call("anon", "GET", "/api/v2/admin/governance/staff-roster")).status).toBe(401);
    expect((await call("customer", "GET", "/api/v2/admin/governance/staff-roster")).status).toBe(
      403,
    );
    expect(
      (await call("accountsKeyOnly", "GET", "/api/v2/admin/governance/staff-roster")).status,
    ).toBe(403);
    expect(
      (await call("accountsKeyOnly", "GET", "/api/v2/admin/governance/audit-events")).status,
    ).toBe(403);
  });

  test("GET /staff-roster returns principals, key metadata (no secrets/tokens/hashes), and active support sessions", async () => {
    const { call, staffAudit } = harness();

    const res = await call("auditorOnly", "GET", "/api/v2/admin/governance/staff-roster");
    expect(res.status).toBe(200);
    const body = (await res.json()) as StaffRosterSnapshot;

    expect(body.staff_principals).toHaveLength(2);
    expect(body.staff_principals[0]?.email).toBe("jorim@example.test");
    expect(body.staff_principals[0]?.policies).toContain("staff:audit");
    expect(body.staff_principals[1]?.is_staff).toBe(false);
    expect(body.staff_principals[1]?.policies).toEqual([]);

    expect(body.staff_keys).toHaveLength(1);
    const keyMeta = body.staff_keys[0] as unknown as Record<string, unknown>;
    expect(keyMeta.label).toBe("sam-crm-sync");
    expect(keyMeta.scopes).toEqual(["staff:accounts", "staff:privacy"]);
    // Security invariant: raw token, hash, and secret columns are strictly absent.
    expect("token" in keyMeta).toBe(false);
    expect("secret" in keyMeta).toBe(false);
    expect("hash" in keyMeta).toBe(false);
    expect("key_hash" in keyMeta).toBe(false);

    expect(body.active_support_sessions).toHaveLength(1);
    expect(body.active_support_sessions[0]?.workspace_name).toBe("Gemeente Utrecht Participatie");
    expect(body.active_support_sessions[0]?.mode).toBe("read_only");

    expect(staffAudit.entries.at(-1)?.action).toBe("governance.staff_roster.read");
  });

  const REVOKE = `/api/v2/admin/governance/support-sessions/${SESSION_ID}/revoke`;
  const STAFF_APP_ID = "a3333333-3333-4333-8333-333333333333";

  test("revoke: whoever reads the roster (staff:audit) ends any visit, and the customer hears", async () => {
    const { call, mem, fixedNow, staffAudit, customer } = harness();

    const notUuid = await call(
      "auditorOnly",
      "POST",
      "/api/v2/admin/governance/support-sessions/not-a-uuid/revoke",
    );
    expect(notUuid.status).toBe(404);
    for (const outsider of ["accountsKeyOnly", "customer"] as const)
      expect((await call(outsider, "POST", REVOKE)).status).toBe(403);
    expect((await call("anon", "POST", REVOKE)).status).toBe(401);
    expect(mem.sessions.size).toBe(1);
    expect(customer).toEqual([]);

    // The compliance officer who sees the visit on the Governance page can end it.
    const ok = await call("auditorOnly", "POST", REVOKE);
    expect(ok.status).toBe(200);
    const payload = (await ok.json()) as RevokeSupportSessionResult;
    expect(payload).toMatchObject({
      status: "revoked",
      ended_at: fixedNow.toISOString(),
      already_ended: false,
      staff_user_id: STAFF_SUPPORT_ID,
    });
    expect(mem.sessions.size).toBe(0);
    expect(staffAudit.entries.at(-1)).toMatchObject({
      permission: "staff:audit",
      action: "governance.support_session.revoke",
      targetId: SESSION_ID,
    });
    // Other visits are still on: the toggle stays, and the workspace's admins are told.
    expect(customer).toEqual([
      `auto_disable:${WORKSPACE_ID}`,
      `notice:${WORKSPACE_ID}:staff_auto_revoked:${STAFF_APP_ID}`,
    ]);

    // Ending it again changes nothing and tells nobody twice.
    const again = await call("admin", "POST", REVOKE);
    expect(again.status).toBe(200);
    expect(((await again.json()) as RevokeSupportSessionResult).already_ended).toBe(true);
    expect(customer).toHaveLength(2);
    expect(staffAudit.entries.at(-1)?.permission).toBe("staff:audit");
  });

  test("revoke: the last visit takes the workspace's standing support access with it", async () => {
    const { call, customer } = harness({ lastVisit: true });
    expect((await call("admin", "POST", REVOKE)).status).toBe(200);
    // Switched off, which sends its own notice: no second one that staff left.
    expect(customer).toEqual([`auto_disable:${WORKSPACE_ID}`]);
  });

  test("revoke: staff:support_join ends one's own visit, never a colleague's", async () => {
    const { call, mem, staffAudit, customer } = harness();

    // A support colleague, even one who answers every ticket, cannot end someone else's visit.
    const denied = await call("otherSupportJoin", "POST", REVOKE);
    expect(denied.status).toBe(403);
    expect(mem.sessions.size).toBe(1);
    expect(customer).toEqual([]);
    // The attempt is on the trail all the same.
    expect(staffAudit.entries.at(-1)).toMatchObject({
      staffUserId: OTHER_SUPPORT_ID,
      permission: "staff:support_join",
      action: "governance.support_session.revoke",
    });

    const own = await call("supportJoinOnly", "POST", REVOKE);
    expect(own.status).toBe(200);
    expect(mem.sessions.size).toBe(0);
    expect(staffAudit.entries.at(-1)).toMatchObject({
      staffUserId: STAFF_SUPPORT_ID,
      permission: "staff:support_join",
    });
    expect(customer).toHaveLength(2);
  });

  test("GET /audit-events filters by staff_user_id, permission, target_type, q, and returns permissions_facet", async () => {
    const { call } = harness();

    const res = await call(
      "admin",
      "GET",
      `/api/v2/admin/governance/audit-events?permission=staff:billing&q=discount&limit=50`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as AuditEventsResult;

    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.action).toBe("billing_account.discount.update");
    expect(body.items[0]?.staff_email).toBe("jorim@example.test");
    expect(body.permissions_facet.some((f) => f.permission === "staff:billing")).toBe(true);
  });

  test("GET /audit-events filters by action, actor, from, to, permission, and validates bounds", async () => {
    const { call } = harness();

    const byAction = await call(
      "admin",
      "GET",
      "/api/v2/admin/governance/audit-events?action=support.join&actor=Sanne&from=2026-12-07&to=2026-12-07",
    );
    expect(byAction.status).toBe(200);
    const body = (await byAction.json()) as AuditEventsResult;
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.action).toBe("workspace.support.join");
    expect(body.items[0]?.staff_name).toBe("Sanne Support");

    const badDate = await call(
      "admin",
      "GET",
      "/api/v2/admin/governance/audit-events?from=2026-02-31",
    );
    expect(badDate.status).toBe(422);

    const overLimit = await call("admin", "GET", "/api/v2/admin/governance/audit-events?limit=501");
    expect(overLimit.status).toBe(422);
  });

  test("GET /audit-events/export.csv enforces staff:audit, applies filters, sets headers, and neutralizes formulas", async () => {
    const { call, mem, staffAudit } = harness();

    expect(
      (await call("anon", "GET", "/api/v2/admin/governance/audit-events/export.csv")).status,
    ).toBe(401);
    expect(
      (await call("accountsKeyOnly", "GET", "/api/v2/admin/governance/audit-events/export.csv"))
        .status,
    ).toBe(403);

    mem.seededAuditEvents.unshift({
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      created_at: "2026-12-08T11:45:00.000Z",
      staff_user_id: STAFF_ADMIN_ID,
      staff_email: "jorim@example.test",
      staff_name: '=HYPERLINK("https://evil.test","click")',
      permission: "staff:accounts",
      action: "+deal.stage_changed",
      target_type: "deal",
      target_id: "-123,quoted",
      detail: { note: "@SUM(1,2)" },
      request_id: "req-csv-1",
    });

    const res = await call(
      "auditorOnly",
      "GET",
      "/api/v2/admin/governance/audit-events/export.csv?action=stage_changed&permission=staff:accounts",
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="staff-audit-log.csv"',
    );

    const csv = await res.text();
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(
      "id,created_at,staff_user_id,staff_name,staff_email,permission,action,target_type,target_id,request_id,detail",
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"\'=HYPERLINK(""https://evil.test"",""click"")"');
    expect(lines[1]).toContain("'+deal.stage_changed");
    expect(lines[1]).toContain('"\'-123,quoted"');
    expect(staffAudit.entries.at(-1)?.action).toBe("governance.audit_events.export");
  });

  test("audit log endpoints are strictly append-only (no update or delete routes)", async () => {
    const { call } = harness();

    expect((await call("admin", "DELETE", "/api/v2/admin/governance/audit-events")).status).toBe(
      404,
    );
    expect((await call("admin", "PATCH", "/api/v2/admin/governance/audit-events")).status).toBe(
      404,
    );
    expect((await call("admin", "PUT", "/api/v2/admin/governance/audit-events")).status).toBe(404);
  });

  test("escapeCsvCell, formatAuditEventsCsv, and parseAuditDateBound handle edge cases", () => {
    expect(escapeCsvCell("=1+1")).toBe("'=1+1");
    expect(escapeCsvCell("+CMD()")).toBe("'+CMD()");
    expect(escapeCsvCell("-2+3")).toBe("'-2+3");
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell("  =1+1")).toBe("'  =1+1");
    expect(escapeCsvCell('hello, "world"\nline2')).toBe('"hello, ""world""\nline2"');

    const emptyCsv = formatAuditEventsCsv([]);
    expect(emptyCsv).toBe(
      "id,created_at,staff_user_id,staff_name,staff_email,permission,action,target_type,target_id,request_id,detail",
    );

    expect(parseAuditDateBound("2026-12-08", "from")?.toISOString()).toBe(
      "2026-12-08T00:00:00.000Z",
    );
    expect(parseAuditDateBound("2026-12-08", "to")?.toISOString()).toBe("2026-12-08T23:59:59.999Z");
    expect(parseAuditDateBound("2026-12-08T09:30:00.000Z", "to")?.toISOString()).toBe(
      "2026-12-08T09:30:00.000Z",
    );
    expect(parseAuditDateBound("not-a-date", "from")).toBeNull();
    expect(parseAuditDateBound("2026-02-30", "to")).toBeNull();
  });

  test("staffGovernanceStorage escapes %, _, and ! with ESCAPE '!' and builds dynamic actor/date filters", async () => {
    const capturedWhere: SQL[] = [];

    const fakeDb = {
      select: () => {
        const makeChain = (): unknown =>
          Object.assign(Promise.resolve([]), {
            from: () => makeChain(),
            leftJoin: () => makeChain(),
            where: (cond: SQL) => {
              capturedWhere.push(cond);
              return makeChain();
            },
            orderBy: () => makeChain(),
            limit: async () => [],
            groupBy: () => ({
              orderBy: async () => [],
            }),
          });
        return makeChain();
      },
    } as unknown as Db;

    const storage = staffGovernanceStorage(fakeDb);
    await storage.listAuditEvents(
      {
        action: "deal.stage",
        actor: "jorim",
        from: new Date("2026-12-01T00:00:00.000Z"),
        to: new Date("2026-12-08T23:59:59.999Z"),
        q: "100%_!test",
        limit: 25,
      },
      new Date("2026-12-08T12:00:00.000Z"),
    );

    expect(capturedWhere.length).toBeGreaterThan(0);
    const compiled = new PgDialect().sqlToQuery(capturedWhere[0] as SQL);
    expect(compiled.sql).toContain("ILIKE");
    expect(compiled.sql).toContain("ESCAPE '!'");
    expect(compiled.sql).toContain("directus_users");
    expect(compiled.sql).toContain("app_user");
    expect(compiled.sql).toContain(">=");
    expect(compiled.sql).toContain("<=");
    expect(compiled.params).toContain("%100!%!_!!test%");
    expect(compiled.params).toContain("%deal.stage%");
    expect(compiled.params).toContain("%jorim%");
  });

  test("scrubEmailInOptionalTables scrubs email PII across all 5 tables and survives 42P01 via savepoint", async () => {
    expect(EMAIL_SCRUB_COLUMNS).toEqual([
      ["account_room_view_event", "viewer_email"],
      ["account_room_item", "last_viewed_by_email"],
      ["staff_proposal", "person_email"],
      ["account_compliance_record", "owner_email"],
      ["account_resource_share_link", "recipient_hint_email"],
      ["account_resource_share_link", "created_by_email"],
    ]);

    const statements: string[] = [];
    function renderSql(q: unknown): string {
      const chunks = (q as { queryChunks?: unknown[] })?.queryChunks ?? [];
      return chunks
        .map((ch) => {
          if (typeof ch === "string") return ch;
          if (ch && typeof ch === "object" && "value" in ch) {
            const v = (ch as { value: unknown }).value;
            return Array.isArray(v) ? v.join("") : String(v ?? "");
          }
          return ch && typeof ch === "object" && "queryChunks" in ch ? renderSql(ch) : "";
        })
        .join(" ");
    }

    const tx = {
      execute: async (q: unknown) => {
        const s = renderSql(q);
        statements.push(s);
        if (s.includes("staff_proposal")) {
          throw Object.assign(new Error("relation does not exist"), { code: "42P01" });
        }
        return [];
      },
    };

    await scrubEmailInOptionalTables(tx as never, "  Alice@Example.test ");

    const joined = statements.join("\n");
    expect(joined).toContain("account_room_view_event");
    expect(joined).toContain("viewer_email");
    expect(joined).toContain("account_room_item");
    expect(joined).toContain("last_viewed_by_email");
    expect(joined).toContain("staff_proposal");
    expect(joined).toContain("account_compliance_record");
    expect(joined).toContain("owner_email");
    expect(joined).toContain("account_resource_share_link");
    expect(joined).toContain("recipient_hint_email");
    expect(joined).toContain("created_by_email");
    expect(joined).toContain("alice@example.test");
    expect(joined).toContain("rollback to savepoint sp_privacy_email_scrub");
  });
});
