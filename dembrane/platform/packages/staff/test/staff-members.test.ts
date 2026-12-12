import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { DrizzleStaffAudit, STAFF_POLICIES, type StaffPolicy } from "@dembrane/access";
import { newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createStaffMembersRoutes, safeHttpsUrl, sanitizePhoneNumber } from "../src";

describe("staff member helpers (no database)", () => {
  test("sanitizePhoneNumber strips control characters and collapses whitespace", () => {
    expect(sanitizePhoneNumber("+31 6 4120 8891")).toBe("+31 6 4120 8891");
    expect(sanitizePhoneNumber("  +31\u0000 (0)6-\u000d\u000a4120  8891\u0007  ")).toBe(
      "+31 (0)6-4120 8891",
    );
    expect(sanitizePhoneNumber("   \u0000\u000a  ")).toBeNull();
    expect(sanitizePhoneNumber(null)).toBeNull();
    expect(sanitizePhoneNumber(undefined)).toBeNull();
  });

  test("safeHttpsUrl accepts only valid https:// URLs and rejects unsafe schemes", () => {
    expect(safeHttpsUrl("https://cal.com/jorim-dembrane/30min")).toBe(
      "https://cal.com/jorim-dembrane/30min",
    );
    expect(safeHttpsUrl("http://cal.com/jorim-dembrane/30min")).toBeNull();
    expect(safeHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpsUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHttpsUrl("https://cal.com/bad url")).toBeNull();
    expect(safeHttpsUrl("not-a-url")).toBeNull();
    expect(safeHttpsUrl("")).toBeNull();
    expect(safeHttpsUrl(null)).toBeNull();
  });
});

// Integration tests against a freshly migrated scratch database:
// TEST_DATABASE_ADMIN_URL=postgres://echo:echo@localhost:5433/postgres
const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const run = adminUrl ? describe : describe.skip;
const dbName = `staff_members_${process.pid}`;

type Json = Record<string, unknown>;

run("staff members routes against Postgres", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;
  let activeCaller: Signed | null = null;

  const ADMIN_ROLE_ID = "10000000-0000-4000-8000-000000000001";
  const JORIM_DIRECTUS_ID = "20000000-0000-4000-8000-000000000001";
  const JORIM_APP_ID = "30000000-0000-4000-8000-000000000001";
  const NOOR_DIRECTUS_ID = "20000000-0000-4000-8000-000000000002";
  const NOOR_APP_ID = "30000000-0000-4000-8000-000000000002";
  const PROFILE_ONLY_APP_ID = "30000000-0000-4000-8000-000000000003";
  const CUSTOMER_DIRECTUS_ID = "20000000-0000-4000-8000-000000000004";
  const CUSTOMER_APP_ID = "30000000-0000-4000-8000-000000000004";

  const ORG_BILLING_ID = "40000000-0000-4000-8000-000000000001";
  const ORG_ROOM_ID = "40000000-0000-4000-8000-000000000002";
  const ORG_DELETED_ID = "40000000-0000-4000-8000-000000000003";

  const caller = (opts: {
    appUserId: string | null;
    directusUserId: string;
    isStaff: boolean;
    staffPolicies?: readonly StaffPolicy[];
  }): Signed => opts;

  async function req(
    method: string,
    path: string,
    who: Signed | null,
    payload?: unknown,
  ): Promise<{ status: number; json: Json }> {
    activeCaller = who;
    const res = await app.request(path, {
      method,
      ...(payload !== undefined && {
        body: JSON.stringify(payload),
        headers: { "content-type": "application/json" },
      }),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Json };
  }

  beforeAll(async () => {
    const a = connect(adminUrl as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();

    const url = `${(adminUrl as string).slice(0, (adminUrl as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });

    const { db } = database;
    await db.insert(schema.directus_roles).values({
      id: ADMIN_ROLE_ID,
      name: "Administrator",
      icon: "verified",
    });
    await db.insert(schema.directus_users).values([
      {
        id: JORIM_DIRECTUS_ID,
        first_name: "Jorim",
        last_name: "Theuns",
        email: "jorim@dembrane.test",
        status: "active",
        role: ADMIN_ROLE_ID,
      },
      {
        id: NOOR_DIRECTUS_ID,
        first_name: "Noor",
        last_name: "van Dijk",
        email: "noor@dembrane.test",
        status: "active",
        role: ADMIN_ROLE_ID,
      },
      {
        id: CUSTOMER_DIRECTUS_ID,
        first_name: "Regular",
        last_name: "Customer",
        email: "customer@example.test",
        status: "active",
        role: null,
      },
    ]);
    await db.insert(schema.app_user).values([
      {
        id: JORIM_APP_ID,
        directus_user_id: JORIM_DIRECTUS_ID,
        display_name: "Jorim Theuns",
        email: "jorim@dembrane.test",
      },
      {
        id: NOOR_APP_ID,
        directus_user_id: NOOR_DIRECTUS_ID,
        display_name: "Noor van Dijk",
        email: "noor@dembrane.test",
      },
      {
        id: PROFILE_ONLY_APP_ID,
        directus_user_id: null,
        display_name: "Advisor Profile",
        email: "advisor@dembrane.test",
      },
      {
        id: CUSTOMER_APP_ID,
        directus_user_id: CUSTOMER_DIRECTUS_ID,
        display_name: "Regular Customer",
        email: "customer@example.test",
      },
    ]);
    await db.insert(schema.staff_policy_grant).values({
      id: JORIM_APP_ID,
      appUserId: JORIM_APP_ID,
      policy: "staff:accounts",
      reason: "Test staff directory",
    });
    await db.insert(schema.staff_member_profile).values({
      appUserId: PROFILE_ONLY_APP_ID,
      jobTitle: "External Advisor",
      phoneNumber: "+31 6 1111 2222",
      calBookingUrl: "https://cal.com/advisor-dembrane/30min",
      bio: "Supports procurement workshops.",
      activeAccountManager: false,
      updatedBy: JORIM_APP_ID,
    });

    await db.insert(schema.org).values([
      { id: ORG_BILLING_ID, name: "Provincie Zuid-Holland", account_stage: "customer" },
      { id: ORG_ROOM_ID, name: "Gemeente Utrecht", account_stage: "prospect" },
      {
        id: ORG_DELETED_ID,
        name: "Deleted Org",
        account_stage: "churned",
        deleted_at: new Date().toISOString(),
      },
    ]);
    await db.insert(schema.billing_account).values([
      {
        id: newId(),
        org_id: ORG_BILLING_ID,
        account_manager_id: JORIM_APP_ID,
        tier: "enterprise",
        payment_mode: "invoice",
      },
      {
        id: newId(),
        org_id: ORG_DELETED_ID,
        account_manager_id: JORIM_APP_ID,
        tier: "enterprise",
        payment_mode: "invoice",
      },
    ]);
    await db.insert(schema.account_room_config).values([
      {
        orgId: ORG_BILLING_ID,
        headline: "PZH",
        accountLeadUserId: JORIM_APP_ID,
      },
      {
        orgId: ORG_ROOM_ID,
        headline: "Utrecht",
        accountLeadUserId: JORIM_APP_ID,
      },
    ]);

    const staffAudit = new DrizzleStaffAudit(db);
    app = new Hono<Env>();
    app.onError((err, c) => {
      if (err instanceof PlatformError) {
        return c.json(
          { code: err.code, message: err.message, details: err.details },
          err.status as 400,
        );
      }
      throw err;
    });
    app.use("*", async (c, next) => {
      if (activeCaller) c.set("principal", activeCaller);
      c.set("requestId", "req-staff-members-test");
      await next();
    });
    app.route("/", createStaffMembersRoutes({ db, staffAudit }));
  });

  afterAll(async () => {
    await database?.close();
    const a = connect(adminUrl as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("GET /api/v2/admin/staff-members lists administrators and profiled staff with deduplicated managed orgs and audits access", async () => {
    const jorim = caller({
      appUserId: JORIM_APP_ID,
      directusUserId: JORIM_DIRECTUS_ID,
      isStaff: true,
      staffPolicies: STAFF_POLICIES,
    });

    // Unauthenticated -> 401; non-staff -> 403; staff without allowed policy -> 403.
    expect((await req("GET", "/api/v2/admin/staff-members", null)).status).toBe(401);
    expect(
      (
        await req(
          "GET",
          "/api/v2/admin/staff-members",
          caller({
            appUserId: CUSTOMER_APP_ID,
            directusUserId: CUSTOMER_DIRECTUS_ID,
            isStaff: false,
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await req(
          "GET",
          "/api/v2/admin/staff-members",
          caller({
            appUserId: NOOR_APP_ID,
            directusUserId: NOOR_DIRECTUS_ID,
            isStaff: false,
            staffPolicies: ["staff:billing"],
          }),
        )
      ).status,
    ).toBe(403);

    // Allowed policies: staff:accounts, staff:audit, staff:grant, staff:support.
    for (const policy of [
      "staff:accounts",
      "staff:audit",
      "staff:grant",
      "staff:support",
    ] as const) {
      const okRes = await req(
        "GET",
        "/api/v2/admin/staff-members",
        caller({
          appUserId: NOOR_APP_ID,
          directusUserId: NOOR_DIRECTUS_ID,
          isStaff: false,
          staffPolicies: [policy],
        }),
      );
      expect(okRes.status).toBe(200);
      const entry = (okRes.json.staff_members as Array<Record<string, unknown>>).find(
        (row) => row.app_user_id === JORIM_APP_ID,
      );
      expect(entry?.policies).toEqual(
        policy === "staff:grant" || policy === "staff:audit" ? ["staff:accounts"] : [],
      );
      expect(entry?.managed_orgs).toHaveLength(policy === "staff:accounts" ? 2 : 0);
    }

    const res = await req("GET", "/api/v2/admin/staff-members", jorim);
    expect(res.status).toBe(200);
    const members = res.json.staff_members as Array<Record<string, unknown>>;
    expect(members.map((m) => m.email)).toEqual([
      "advisor@dembrane.test",
      "jorim@dembrane.test",
      "noor@dembrane.test",
    ]);

    const jorimRow = members.find((m) => m.app_user_id === JORIM_APP_ID);
    expect(jorimRow).toMatchObject({
      app_user_id: JORIM_APP_ID,
      directus_user_id: JORIM_DIRECTUS_ID,
      display_name: "Jorim Theuns",
      email: "jorim@dembrane.test",
      job_title: null,
      phone_number: null,
      cal_booking_url: null,
      bio: null,
      active_account_manager: true,
      updated_at: null,
    });
    expect(jorimRow?.policies).toEqual(["staff:accounts"]);
    expect(members.find((m) => m.app_user_id === NOOR_APP_ID)?.policies).toEqual([]);
    // Deduplicated across billing_account and account_room_config, excluding deleted orgs.
    expect(jorimRow?.managed_orgs).toEqual([
      { id: ORG_ROOM_ID, name: "Gemeente Utrecht", stage: "prospect" },
      { id: ORG_BILLING_ID, name: "Provincie Zuid-Holland", stage: "customer" },
    ]);

    const advisorRow = members.find((m) => m.app_user_id === PROFILE_ONLY_APP_ID);
    expect(advisorRow).toMatchObject({
      app_user_id: PROFILE_ONLY_APP_ID,
      directus_user_id: null,
      job_title: "External Advisor",
      phone_number: "+31 6 1111 2222",
      cal_booking_url: "https://cal.com/advisor-dembrane/30min",
      active_account_manager: false,
      policies: [],
      managed_orgs: [],
    });
    expect(typeof advisorRow?.updated_at).toBe("string");

    const auditRows = await database.db
      .select()
      .from(schema.staff_audit_event)
      .where(eq(schema.staff_audit_event.action, "staff_members.list"));
    expect(auditRows.length).toBeGreaterThanOrEqual(5);
  });

  test("PATCH /api/v2/admin/staff-members/:app_user_id validates https:// URLs, sanitizes phones, enforces auth, and audits", async () => {
    const jorim = caller({
      appUserId: JORIM_APP_ID,
      directusUserId: JORIM_DIRECTUS_ID,
      isStaff: true,
      staffPolicies: STAFF_POLICIES,
    });
    const supportOnlyNoor = caller({
      appUserId: NOOR_APP_ID,
      directusUserId: NOOR_DIRECTUS_ID,
      isStaff: false,
      staffPolicies: ["staff:support"],
    });
    const customer = caller({
      appUserId: CUSTOMER_APP_ID,
      directusUserId: CUSTOMER_DIRECTUS_ID,
      isStaff: false,
    });

    // Strictly reject unsafe or non-https booking URLs with 422.
    for (const badUrl of [
      "http://cal.com/jorim-dembrane/30min",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "not-a-url",
    ]) {
      const bad = await req("PATCH", `/api/v2/admin/staff-members/${JORIM_APP_ID}`, jorim, {
        cal_booking_url: badUrl,
      });
      expect([badUrl, bad.status]).toEqual([badUrl, 422]);
    }

    // Reject invalid phone characters and >40 chars with 422.
    expect(
      (
        await req("PATCH", `/api/v2/admin/staff-members/${JORIM_APP_ID}`, jorim, {
          phone_number: "<script>alert(1)</script>",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await req("PATCH", `/api/v2/admin/staff-members/${JORIM_APP_ID}`, jorim, {
          phone_number: "1".repeat(41),
        })
      ).status,
    ).toBe(422);

    // Nonexistent user or malformed UUID returns 404.
    expect(
      (
        await req("PATCH", `/api/v2/admin/staff-members/${newId()}`, jorim, {
          job_title: "Ghost",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req("PATCH", "/api/v2/admin/staff-members/not-a-uuid", jorim, {
          job_title: "Ghost",
        })
      ).status,
    ).toBe(404);

    // Valid upsert with phone control-char sanitization and valid https:// Cal.com link.
    const upserted = await req("PATCH", `/api/v2/admin/staff-members/${JORIM_APP_ID}`, jorim, {
      job_title: "Co-founder & Account Lead",
      phone_number: " +31\u0000 6\u000d\u000a 4120 8891\u0007 ",
      cal_booking_url: "https://cal.com/jorim-dembrane/30min",
      bio: "Helps European public-sector teams run inclusive deliberations with dembrane.",
      active_account_manager: true,
    });
    expect(upserted.status).toBe(200);
    expect(upserted.json.staff_member).toMatchObject({
      app_user_id: JORIM_APP_ID,
      job_title: "Co-founder & Account Lead",
      phone_number: "+31 6 4120 8891",
      cal_booking_url: "https://cal.com/jorim-dembrane/30min",
      bio: "Helps European public-sector teams run inclusive deliberations with dembrane.",
      active_account_manager: true,
    });
    expect(typeof (upserted.json.staff_member as Json).updated_at).toBe("string");

    // Partial PATCH preserves untouched fields; empty string clears nullable fields.
    const partial = await req("PATCH", `/api/v2/admin/staff-members/${JORIM_APP_ID}`, jorim, {
      bio: "",
    });
    expect(partial.status).toBe(200);
    expect(partial.json.staff_member).toMatchObject({
      job_title: "Co-founder & Account Lead",
      phone_number: "+31 6 4120 8891",
      cal_booking_url: "https://cal.com/jorim-dembrane/30min",
      bio: null,
    });

    // Staff user with only staff:support can update their OWN profile, but NOT someone else's.
    const selfUpdate = await req(
      "PATCH",
      `/api/v2/admin/staff-members/${NOOR_APP_ID}`,
      supportOnlyNoor,
      {
        job_title: "Customer Success & Procurement Lead",
        phone_number: "+31 6 5239 4410",
        cal_booking_url: "https://cal.com/noor-dembrane/30min",
      },
    );
    expect(selfUpdate.status).toBe(200);
    expect(selfUpdate.json.staff_member).toMatchObject({ policies: [], managed_orgs: [] });
    expect(selfUpdate.json.staff_member).toMatchObject({
      app_user_id: NOOR_APP_ID,
      job_title: "Customer Success & Procurement Lead",
      phone_number: "+31 6 5239 4410",
      cal_booking_url: "https://cal.com/noor-dembrane/30min",
    });

    const otherUpdate = await req(
      "PATCH",
      `/api/v2/admin/staff-members/${JORIM_APP_ID}`,
      supportOnlyNoor,
      { job_title: "Hijacked" },
    );
    expect(otherUpdate.status).toBe(403);

    // Non-staff cannot update even their own app_user_id.
    expect(
      (
        await req("PATCH", `/api/v2/admin/staff-members/${CUSTOMER_APP_ID}`, customer, {
          job_title: "Not staff",
        })
      ).status,
    ).toBe(403);

    // Audit events recorded for the profile updates.
    const audits = await database.db
      .select()
      .from(schema.staff_audit_event)
      .where(eq(schema.staff_audit_event.action, "staff_members.profile.update"));
    expect(
      audits.some((a) => a.targetId === JORIM_APP_ID && a.permission === "staff:accounts"),
    ).toBe(true);
    expect(audits.some((a) => a.targetId === NOOR_APP_ID && a.permission === "staff:support")).toBe(
      true,
    );
  });
});
