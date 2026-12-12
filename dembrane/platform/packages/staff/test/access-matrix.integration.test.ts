import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DrizzleStaffAudit,
  grantedStaffPolicies,
  hasStaffPolicy,
  STAFF_POLICIES,
  STAFF_ROLE_BUNDLES,
  type StaffPolicy,
  staffForRequest,
  staffPoliciesOf,
} from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import type postgres from "postgres";
import {
  CARRIED_OVER_REASON,
  createStaffAccessMatrixRoutes,
  hashStaffKey,
  STAFF_POLICY_META,
  snapshotSha256,
} from "../src";

// The authorisation matrix on a fresh database, through its routes:
// TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_access_matrix_${process.pid}`;

const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const ROLE = n("f0", 1);
/** The staff of this test. `tess` loses everything; `sam` never finished onboarding. */
const STAFF = { ciso: 1, noor: 2, tess: 3, sam: 4 } as const;
type Name = keyof typeof STAFF | "customer";
const directusId = (who: Name) => n("d0", who === "customer" ? 9 : STAFF[who]);
const appId = (who: Name) => n("a0", who === "customer" ? 9 : STAFF[who]);
const A = "/api/v2/admin/access";
const REASON = "Quarterly review, approved by the CISO";
/** Migration 0084's carry-over of Administrators who held every policy, run as written. */
const HISTORICAL = STAFF_POLICIES.filter(
  (p) => p !== "staff:gtm_signals" && p !== "staff:gtm_match",
);
const CARRY_OVER = (() => {
  const file = readFileSync(
    join(import.meta.dir, "..", "..", "db", "migrations", "0084_expand_staff_security.sql"),
    "utf8",
  );
  const start = file.indexOf('INSERT INTO "staff_policy_grant"');
  return file.slice(start, file.indexOf("--> statement-breakpoint", start));
})();

run("the authorisation matrix", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let app: Hono<Env>;

  /**
   * A signed-in person as apps/api's principal lookup builds one: staff for the
   * Administrator role while not suspended, holding exactly their live stored grants (the
   * same helper), and nothing without one. `method` applies read-level grants as the
   * session middleware does.
   */
  const signedIn = async (who: Name, method = "POST"): Promise<Signed> => {
    const [user] = await sql`select u.status, r.name as role, a.id as app_user_id
      from directus_users u left join directus_roles r on r.id = u.role
      left join app_user a on a.directus_user_id = u.id where u.id = ${directusId(who)}`;
    const isStaff = user?.role === "Administrator" && user.status === "active";
    const rows = await sql`select policy, access, revoked_at, expires_at from staff_policy_grant
      where app_user_id = ${user?.app_user_id ?? null}`;
    const held = isStaff
      ? grantedStaffPolicies(
          rows.map((r) => ({
            policy: r.policy as string,
            access: r.access as "read" | "write",
            revokedAt: r.revoked_at as Date | null,
            expiresAt: r.expires_at as Date | null,
          })),
          new Date(),
        )
      : { staffPolicies: [], staffReadOnly: [] };
    return staffForRequest<Signed>(
      {
        appUserId: (user?.app_user_id as string | null) ?? null,
        directusUserId: directusId(who),
        isStaff,
        staffConfirmed: isStaff,
        authKind: "session" as const,
        ...held,
      },
      method,
    );
  };
  /** The CISO's API key, were one ever to carry staff:grant: a list of policies, no person. */
  const key = async (): Promise<Signed> => ({
    ...(await signedIn("ciso")),
    isStaff: false,
    authKind: "staff_api_key",
    staffPolicies: ["staff:grant", "staff:audit"],
    apiKey: { id: n("e0", 1), kind: "staff_api_key" },
  });

  const call = async (as: Name | "key" | null, method: string, path: string, body?: unknown) => {
    const res = await app.request(`${A}${path}`, {
      method,
      headers: {
        ...(as && { "x-as": as }),
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {}
    return {
      status: res.status,
      data: data as Record<string, unknown>,
      text,
      headers: res.headers,
    };
  };
  const grant = (as: Name | "key", who: Name, policy: string, extra: object = {}) =>
    call(as, "POST", "/grants", {
      app_user_id: appId(who),
      policy,
      reason: REASON,
      ...extra,
    });
  const revoke = (as: Name | "key", who: Name, policy: string, reason = REASON) =>
    call(as, "POST", "/grants/revoke", { app_user_id: appId(who), policy, reason });
  type Principal = {
    app_user_id: string;
    email: string;
    display_name: string;
    job_title: string | null;
    enforcement_mode: string;
    active_policy_count: number;
    role_match: {
      best_role_key: string | null;
      best_role_label: string | null;
      exact_match: boolean;
      extra_policies: string[];
      missing_policies: string[];
    };
    grants: Record<
      string,
      {
        granted: boolean;
        access: string | null;
        reason: string | null;
        granted_by_email: string | null;
        granted_at: string | null;
        expires_at: string | null;
      }
    >;
  };
  const matrix = async (as: Name = "ciso") =>
    (await call(as, "GET", "/matrix")).data as unknown as {
      policies: {
        policy: string;
        domain: string;
        description: string;
        endpoint_summary: string;
        can_grant_via_api_key: boolean;
      }[];
      role_bundles: { key: string; label: string; description: string; policies: string[] }[];
      principals: Principal[];
      last_review: Record<string, string> | null;
      summary: Record<string, number>;
    };
  const principal = async (who: Name) => {
    const found = (await matrix()).principals.find((p) => p.email === `${who}@dembrane.com`);
    if (!found) throw new Error(`${who} is not in the matrix`);
    return found;
  };
  const grantRows = (who: Name) =>
    sql`select policy, reason, revoked_at, revoked_reason, expires_at, granted_by_email
      from staff_policy_grant where app_user_id = ${appId(who)} order by created_at, policy`;
  /** The policies a person holds right now, as enforcement reads them. */
  const policiesOf = async (who: Name): Promise<StaffPolicy[]> => {
    const signed = await signedIn(who);
    return STAFF_POLICIES.filter((p) => hasStaffPolicy(signed, p));
  };

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 3 });
    sql = connect(url, { max: 2, onnotice: () => {} });

    await sql`insert into directus_roles (id, name) values (${ROLE}, 'Administrator')`;
    for (const who of Object.keys(STAFF) as (keyof typeof STAFF)[]) {
      const email = `${who}@dembrane.com`;
      await sql`insert into directus_users (id, email, first_name, role)
        values (${directusId(who)}, ${email}, ${who}, ${ROLE})`;
      await sql`insert into auth_user (id, name, email) values (${directusId(who)}, ${who}, ${email})`;
      // sam is staff, but has no app user to hang a grant on.
      if (who !== "sam")
        await sql`insert into app_user (id, directus_user_id, email, display_name)
          values (${appId(who)}, ${directusId(who)}, ${email}, ${who})`;
    }
    await sql`insert into staff_member_profile (app_user_id, job_title)
      values (${appId("ciso")}, 'CTO and interim CISO')`;
    await sql`insert into directus_users (id, email) values (${directusId("customer")}, 'pat@example.test')`;
    await sql`insert into app_user (id, directus_user_id, email, display_name)
      values (${appId("customer")}, ${directusId("customer")}, 'pat@example.test', 'Pat')`;
    // The staff above existed before named grants: migration 0084 writes their policies down.
    await sql.unsafe(CARRY_OVER);

    app = new Hono<Env>();
    app.use(async (c, next) => {
      const as = c.req.header("x-as") as Name | "key" | undefined;
      c.set("requestId", "req-access");
      c.set("principal", as === "key" ? await key() : as ? await signedIn(as, c.req.method) : null);
      await next();
    });
    app.route(
      "/",
      createStaffAccessMatrixRoutes({
        db: database.db,
        staffAudit: new DrizzleStaffAudit(database.db),
      }),
    );
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code, detail: err.message }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("every policy is described; carried-over staff hold all of them, staff without an app user none", async () => {
    expect((await call(null, "GET", "/matrix")).status).toBe(401);
    expect((await call("customer", "GET", "/matrix")).status).toBe(403);
    const m = await matrix();
    expect(m.policies.map((p) => p.policy)).toEqual([...STAFF_POLICIES]);
    for (const p of m.policies) {
      expect(p.domain.length).toBeGreaterThan(2);
      expect(p.description.length).toBeGreaterThan(20);
      expect(p.endpoint_summary.length).toBeGreaterThan(20);
    }
    expect(Object.keys(STAFF_POLICY_META).sort()).toEqual([...STAFF_POLICIES].sort());
    // These actions require a person.
    expect(m.policies.filter((p) => !p.can_grant_via_api_key).map((p) => p.policy)).toEqual([
      "staff:support_join",
      "staff:support",
      "staff:resources_publish",
      "staff:communications_send",
      "staff:privacy",
      "staff:webhooks",
      "staff:gtm_signals",
      "staff:gtm_match",
      "staff:grant",
    ]);
    expect(m.principals.map((p) => p.display_name)).toEqual(["ciso", "noor", "sam", "tess"]);
    for (const p of m.principals.filter((x) => x.display_name !== "sam")) {
      expect(p.enforcement_mode).toBe("explicit_grants");
      expect(p.active_policy_count).toBe(HISTORICAL.length);
      expect(p.grants["staff:gtm_signals"]?.granted).toBe(false);
      expect(p.grants["staff:gtm_match"]?.granted).toBe(false);
      expect(
        HISTORICAL.every((policy) => {
          const g = p.grants[policy];
          return g?.granted && g.access === "write" && g.reason === CARRIED_OVER_REASON;
        }),
      ).toBe(true);
    }
    expect((await principal("ciso")).job_title).toBe("CTO and interim CISO");
    // Someone without an app user is listed by their Directus user id, and holds nothing:
    // being an Administrator alone grants no policy.
    const sam = await principal("sam");
    expect([sam.app_user_id, sam.active_policy_count]).toEqual([directusId("sam"), 0]);
    expect((await signedIn("sam")).staffPolicies).toEqual([]);
    expect(m.last_review).toBeNull();
    expect(m.summary).toEqual({
      total_staff: 4,
      total_policies: STAFF_POLICIES.length,
      total_systems: 0,
      unowned_systems: 0,
      offboarding_alerts: 0,
      open_questions: 0,
    });
  });

  test("taking one policy leaves the other 19, and the trail keeps the one taken", async () => {
    expect(await policiesOf("noor")).toEqual(HISTORICAL);
    const res = await revoke("ciso", "noor", "staff:billing", "Noor does not work on billing");
    expect([res.status, res.data]).toEqual([200, { ok: true }]);

    const rows = await grantRows("noor");
    expect(rows).toHaveLength(20);
    expect(
      rows
        .filter((r) => r.revoked_at === null)
        .map((r) => r.policy)
        .sort(),
    ).toEqual(HISTORICAL.filter((p) => p !== "staff:billing").sort());
    expect(rows.find((r) => r.policy === "staff:billing")).toMatchObject({
      reason: CARRIED_OVER_REASON,
      revoked_reason: "Noor does not work on billing",
      granted_by_email: null,
    });

    // Enforcement reads the same rows: only the one policy is gone.
    expect(await policiesOf("noor")).toEqual(HISTORICAL.filter((p) => p !== "staff:billing"));
    const noor = await principal("noor");
    expect(noor.enforcement_mode).toBe("explicit_grants");
    expect(noor.active_policy_count).toBe(19);
    expect(noor.grants["staff:billing"]).toEqual({
      granted: false,
      access: null,
      granted_by_email: null,
      granted_at: null,
      reason: null,
      expires_at: null,
    });
    expect(noor.grants["staff:audit"]).toMatchObject({
      granted: true,
      access: "write",
      granted_by_email: null,
      reason: CARRIED_OVER_REASON,
      expires_at: null,
    });
    // Nobody else changed.
    expect((await principal("tess")).active_policy_count).toBe(20);
    // Taking it twice changes nothing.
    expect((await revoke("ciso", "noor", "staff:billing")).status).toBe(200);
    expect(await grantRows("noor")).toHaveLength(20);
  });

  test("a grant carries its reason and end date, and replaces the one before it", async () => {
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const res = await grant("ciso", "noor", "staff:billing", { expires_at: until });
    expect(res.status).toBe(201);
    expect(res.data).toMatchObject({
      ok: true,
      grant: {
        app_user_id: appId("noor"),
        policy: "staff:billing",
        reason: REASON,
        granted_by_email: "ciso@dembrane.com",
        expires_at: until,
      },
    });
    expect((await principal("noor")).grants["staff:billing"]).toMatchObject({
      granted: true,
      reason: REASON,
      expires_at: until,
    });
    expect(await policiesOf("noor")).toEqual(HISTORICAL);

    // Granted again without an end date: the earlier grant is closed, one stays in force.
    expect((await grant("ciso", "noor", "staff:billing", { reason: "Now permanent" })).status).toBe(
      201,
    );
    const billing = (await grantRows("noor")).filter((r) => r.policy === "staff:billing");
    expect(billing.map((r) => [r.reason, r.revoked_reason, r.expires_at === null])).toEqual([
      [CARRIED_OVER_REASON, "Noor does not work on billing", true],
      [REASON, "Replaced by a new grant", false],
      ["Now permanent", null, true],
    ]);

    // What a grant refuses: a short reason, an unknown policy, an end date already past.
    for (const bad of [
      { reason: "because" },
      { policy: "staff:everything" },
      { expires_at: new Date(Date.now() - 1000).toISOString() },
      { expires_at: "next week" },
    ])
      expect([bad, (await grant("ciso", "noor", "staff:billing", bad)).status]).toEqual([bad, 422]);
    expect((await revoke("ciso", "noor", "staff:billing", "short")).status).toBe(422);
    expect(await grantRows("noor")).toHaveLength(22);
  });

  test("a grant is a trail: Postgres refuses any change but a revoke, and any delete", async () => {
    const live = sql`app_user_id = ${appId("noor")} and policy = 'staff:billing' and revoked_at is null`;
    for (const change of [
      sql`update staff_policy_grant set expires_at = now() + interval '1 year' where ${live}`,
      sql`update staff_policy_grant set access = 'read' where ${live}`,
      sql`update staff_policy_grant set reason = 'Rewritten afterwards' where ${live}`,
      sql`update staff_policy_grant set revoked_at = null where app_user_id = ${appId("noor")}`,
      sql`delete from staff_policy_grant where app_user_id = ${appId("noor")}`,
      // Include dependent visits so PostgreSQL exercises the trail guard itself.
      sql`truncate staff_policy_grant cascade`,
    ])
      await expect((async () => change)()).rejects.toThrow("staff_policy_grant");
    expect(await grantRows("noor")).toHaveLength(22);
  });

  test("an expired grant grants nothing, and the policy can be granted again", async () => {
    const soon = new Date(Date.now() + 1500).toISOString();
    expect((await grant("ciso", "noor", "staff:billing", { expires_at: soon })).status).toBe(201);
    await Bun.sleep(1600);
    expect(await policiesOf("noor")).toEqual(HISTORICAL.filter((p) => p !== "staff:billing"));
    expect((await principal("noor")).grants["staff:billing"]?.granted).toBe(false);
    // The expired row still holds the one unrevoked place: a new grant closes it first.
    expect((await grant("ciso", "noor", "staff:billing")).status).toBe(201);
    expect(await policiesOf("noor")).toEqual(HISTORICAL);
  });

  test("with every grant revoked a staff member holds nothing, not everything", async () => {
    for (const policy of STAFF_POLICIES)
      expect([policy, (await revoke("ciso", "tess", policy)).status]).toEqual([policy, 200]);
    expect(await grantRows("tess")).toHaveLength(20);
    expect(await policiesOf("tess")).toEqual([]);
    expect((await signedIn("tess")).staffPolicies).toEqual([]);
    const tess = await principal("tess");
    expect([tess.enforcement_mode, tess.active_policy_count]).toEqual(["explicit_grants", 0]);
    // She is still a colleague, but no staff route is hers: not even reading this matrix.
    expect((await call("tess", "GET", "/matrix")).status).toBe(403);
    expect((await grant("tess", "tess", "staff:grant")).status).toBe(403);
  });

  test("grants hang on the app user: staff without one cannot be narrowed yet", async () => {
    const res = await call("ciso", "POST", "/grants/revoke", {
      app_user_id: directusId("sam"),
      policy: "staff:privacy",
      reason: REASON,
    });
    expect(res.status).toBe(400);
    expect(String(res.data.detail)).toContain("has not finished onboarding");
    // Nobody who is not staff is given a policy: no route makes someone staff.
    expect((await grant("ciso", "customer", "staff:audit")).status).toBe(404);
    expect(
      (
        await sql`select count(*)::int as n from staff_policy_grant
        where app_user_id = ${appId("customer")}`
      )[0]?.n,
    ).toBe(0);
  });

  test("staff:grant stays with someone who holds it for good", async () => {
    // noor gives hers up while the CISO and sam still hold it.
    expect((await revoke("ciso", "noor", "staff:grant")).status).toBe(200);
    // sam is suspended: no longer staff, so no longer in the matrix or a holder of anything.
    await sql`update directus_users set status = 'suspended' where id = ${directusId("sam")}`;
    expect((await matrix()).principals.map((p) => p.display_name)).toEqual([
      "ciso",
      "noor",
      "tess",
    ]);

    // The CISO is now the only one: they cannot drop it, and the refusal writes nothing.
    const last = await revoke("ciso", "ciso", "staff:grant");
    expect(last.status).toBe(409);
    expect(String(last.data.detail)).toContain("staff:grant must stay");
    expect(await grantRows("ciso")).toHaveLength(20);
    expect(await policiesOf("ciso")).toEqual(HISTORICAL);

    // Nor move it to read only, nor give the last one an end date.
    expect((await grant("ciso", "ciso", "staff:grant", { access: "read" })).status).toBe(409);
    expect((await revoke("ciso", "ciso", "staff:webhooks")).status).toBe(200);
    expect((await revoke("ciso", "ciso", "staff:grant")).status).toBe(409);
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    expect((await grant("ciso", "ciso", "staff:grant", { expires_at: soon })).status).toBe(409);
    // A colleague who holds it only until tomorrow does not make the CISO's spare.
    expect((await grant("ciso", "noor", "staff:grant", { expires_at: soon })).status).toBe(201);
    expect((await revoke("ciso", "ciso", "staff:grant")).status).toBe(409);
    expect(await policiesOf("ciso")).toContain("staff:grant");

    // With a second holder for good, the first may go; then they grant nothing any more.
    expect((await grant("ciso", "noor", "staff:grant")).status).toBe(201);
    expect((await revoke("ciso", "ciso", "staff:grant")).status).toBe(200);
    expect(await policiesOf("ciso")).not.toContain("staff:grant");
    expect((await grant("ciso", "ciso", "staff:grant")).status).toBe(403);
    expect((await revoke("noor", "noor", "staff:grant")).status).toBe(409);
    expect((await grant("noor", "ciso", "staff:grant")).status).toBe(201);
  });

  test("only a signed-in staff member grants, revokes or signs a review off", async () => {
    const before = (await sql`select count(*)::int as n from staff_policy_grant`)[0]?.n;
    for (const res of [
      await grant("key", "noor", "staff:privacy"),
      await revoke("key", "noor", "staff:privacy"),
      await call("key", "POST", "/reviews", { quarter_label: "2026-Q4" }),
    ]) {
      expect(res.status).toBe(403);
      expect(String(res.data.detail)).toContain("from a signed-in staff session, never with a key");
    }
    expect((await grant("customer", "noor", "staff:privacy")).status).toBe(403);
    expect((await call(null, "POST", "/grants", {})).status).toBe(401);
    expect((await sql`select count(*)::int as n from staff_policy_grant`)[0]?.n).toBe(before);
    // The key reads what its scopes allow, like anyone holding staff:audit.
    expect((await call("key", "GET", "/matrix")).status).toBe(200);
  });

  let system = "";
  let entry = "";
  test("the company stack: systems, who holds what, and what needs attention", async () => {
    const made = await call("noor", "POST", "/systems", {
      name: "Git Hub",
      category: "engineering",
      criticality: "critical",
      owner_email: "CISO@Dembrane.com",
      approver_email: "",
    });
    expect(made.status).toBe(201);
    const created = made.data.system as Record<string, unknown>;
    expect(created).toMatchObject({
      slug: "git-hub",
      name: "Git Hub",
      category: "engineering",
      criticality: "critical",
      owner_email: "ciso@dembrane.com",
      approver_email: null,
      read_levels: "Read",
      write_levels: "Admin / Write",
      status: "draft",
      last_reviewed_at: null,
      notes: null,
    });
    system = created.id as string;
    expect(
      (await call("noor", "POST", "/systems", { name: "git hub", category: "product" })).status,
    ).toBe(409);
    expect(
      (await call("noor", "POST", "/systems", { name: "X", category: "nonsense" })).status,
    ).toBe(422);
    expect(
      (await call("noor", "POST", "/systems", { name: "!!!", category: "product" })).status,
    ).toBe(422);
    const unowned = await call("noor", "POST", "/systems", {
      name: "Cloudflare",
      category: "infrastructure",
      notes: "Who owns Cloudflare, and are its levels none, member and admin?",
    });
    expect(unowned.status).toBe(201);

    const patched = await call("noor", "PATCH", `/systems/${system}`, {
      name: "GitHub",
      status: "verified",
      last_reviewed_at: "2026-12-01",
    });
    expect(patched.data.system).toMatchObject({
      name: "GitHub",
      slug: "git-hub",
      status: "verified",
      last_reviewed_at: "2026-12-01T00:00:00.000Z",
      owner_email: "ciso@dembrane.com",
    });
    expect((await call("noor", "PATCH", `/systems/${system}`, {})).status).toBe(400);
    expect((await call("noor", "PATCH", `/systems/${n("c0", 404)}`, { name: "Y" })).status).toBe(
      404,
    );
    expect((await call("noor", "PATCH", "/systems/not-an-id", { name: "Y" })).status).toBe(404);

    const access = await call("noor", "POST", "/system-access", {
      system_id: system,
      person_name: "Bas Smit",
      person_email: "Bas.Smit@Dembrane.test",
      employment_status: "offboarded",
      access_level: "Maintain",
      can_write: true,
      source: "live_sync",
      open_question: "The ISMS says privileged, GitHub shows maintain. Which holds?",
      needs_revocation: true,
    });
    expect(access.status).toBe(201);
    const made2 = access.data.entry as Record<string, unknown>;
    expect(made2).toMatchObject({
      system_id: system,
      system_name: "GitHub",
      system_category: "engineering",
      system_owner_email: "ciso@dembrane.com",
      system_approver_email: null,
      person_email: "bas.smit@dembrane.test",
      staff_app_user_id: null,
      employment_status: "offboarded",
      can_read: true,
      can_write: true,
      can_admin: false,
      source: "live_sync",
      approved_by_email: null,
      approved_at: null,
      needs_revocation: true,
    });
    entry = made2.id as string;
    // One row per person per system, whatever the case of the address.
    const again = { system_id: system, person_name: "Bas", person_email: "BAS.SMIT@dembrane.test" };
    expect(
      (await call("noor", "POST", "/system-access", { ...again, access_level: "Read" })).status,
    ).toBe(409);
    expect(
      (
        await call("noor", "POST", "/system-access", {
          ...again,
          system_id: n("c0", 404),
          access_level: "Read",
        })
      ).status,
    ).toBe(400);
    // Left the company and still holds access, without anyone having marked it: an alert too.
    const quiet = await call("noor", "POST", "/system-access", {
      system_id: system,
      person_name: "Anouk Visser",
      person_email: "anouk@dembrane.test",
      staff_app_user_id: appId("noor"),
      employment_status: "offboarded",
      access_level: "Read",
    });
    expect(quiet.status).toBe(201);
    expect((await matrix()).summary).toMatchObject({
      total_systems: 2,
      unowned_systems: 1,
      offboarding_alerts: 2,
      open_questions: 1,
    });

    const fixed = await call("noor", "PATCH", `/system-access/${entry}`, {
      access_level: "None",
      can_read: false,
      can_write: false,
      needs_revocation: false,
      open_question: "",
      approved_by_email: "ciso@dembrane.com",
      approved_at: "2026-12-09T10:00:00Z",
    });
    expect(fixed.data.entry).toMatchObject({
      access_level: "None",
      needs_revocation: false,
      open_question: null,
      approved_by_email: "ciso@dembrane.com",
      approved_at: "2026-12-09T10:00:00.000Z",
      person_name: "Bas Smit",
    });
    expect((await matrix()).summary).toMatchObject({ offboarding_alerts: 1, open_questions: 0 });

    const quietId = (quiet.data.entry as { id: string }).id;
    expect((await call("noor", "DELETE", `/system-access/${quietId}`)).data).toEqual({ ok: true });
    expect((await call("noor", "DELETE", `/system-access/${quietId}`)).status).toBe(404);
    const listed = (await call("ciso", "GET", "/system-access")).data.entries as { id: string }[];
    expect(listed.map((e) => e.id)).toEqual([entry]);
    expect(
      ((await call("ciso", "GET", "/systems")).data.systems as { name: string }[]).map(
        (s) => s.name,
      ),
    ).toEqual(["Cloudflare", "GitHub"]);

    // Only access reviewers can read or maintain the system register.
    expect((await call("tess", "GET", "/systems")).status).toBe(403);
    expect((await call("customer", "GET", "/system-access")).status).toBe(403);
    expect(
      (await call("tess", "POST", "/systems", { name: "Z", category: "product" })).status,
    ).toBe(403);
    expect((await call("tess", "DELETE", `/system-access/${entry}`)).status).toBe(403);
  });

  test("a review freezes the whole picture, and Postgres keeps it as it was signed", async () => {
    // One active key of noor's, minted with a scope she no longer holds.
    await revoke("noor", "noor", "staff:privacy");
    const token = `dmb_sk_${"7".repeat(64)}`;
    await sql`insert into staff_api_key (id, label, token_prefix, token_hash, principal_user_id,
        scopes, created_by, expires_at)
      values (${n("e0", 7)}, 'sam drafts', ${token.slice(0, 15)}, ${hashStaffKey(token)},
        ${directusId("noor")}, ${["staff:accounts", "staff:privacy"]}, ${directusId("ciso")},
        now() + interval '30 days')`;

    await sql`insert into staff_key_grant(key_id,grant_id) select ${n("e0", 7)},id from staff_policy_grant
      where app_user_id=${appId("noor")} and policy='staff:accounts' and revoked_at is null`;

    for (const bad of [{}, { quarter_label: "Q4 2026" }, { quarter_label: "2026-Q5" }])
      expect((await call("noor", "POST", "/reviews", bad)).status).toBe(422);
    expect((await call("tess", "POST", "/reviews", { quarter_label: "2026-Q4" })).status).toBe(403);

    const res = await call("noor", "POST", "/reviews", {
      quarter_label: "2026-Q4",
      notes: "Bas's GitHub access is revoked.",
    });
    expect(res.status).toBe(201);
    const review = res.data.review as Record<string, string>;
    expect(review).toMatchObject({
      quarter_label: "2026-Q4",
      reviewer_email: "noor@dembrane.com",
      notes: "Bas's GitHub access is revoked.",
    });
    expect(review.snapshot_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await matrix()).last_review).toEqual(review);

    // The digest is of the snapshot's canonical JSON, so it checks out from what Postgres
    // stored, whatever order jsonb keeps the keys in.
    const [row] = await sql`select snapshot_json, snapshot_sha256, reviewer_app_user_id
      from staff_access_review_cycle where id = ${review.id ?? ""}`;
    expect(row?.reviewer_app_user_id).toBe(appId("noor"));
    expect(snapshotSha256(row?.snapshot_json)).toBe(review.snapshot_sha256 ?? "");
    const snapshot = row?.snapshot_json as {
      version: number;
      quarter_label: string;
      staff: { email: string; enforcement_mode: string; policies: { policy: string }[] }[];
      api_keys: Record<string, unknown>[];
      systems: { name: string }[];
      system_access: { person_name: string; access_level: string }[];
      summary: Record<string, number>;
    };
    expect([snapshot.version, snapshot.quarter_label]).toEqual([1, "2026-Q4"]);
    expect(snapshot.staff.map((s) => [s.email, s.enforcement_mode, s.policies.length])).toEqual([
      ["ciso@dembrane.com", "explicit_grants", 19],
      ["noor@dembrane.com", "explicit_grants", 19],
      ["tess@dembrane.com", "explicit_grants", 0],
    ]);
    // The key is there by what names it, with what it can use today. Never the key or its hash.
    expect(snapshot.api_keys).toEqual([
      {
        id: n("e0", 7),
        label: "sam drafts",
        token_prefix: "dmb_sk_77777777",
        principal_email: "noor@dembrane.com",
        scopes: ["staff:accounts"],
        effective_scopes: ["staff:accounts"],
        expires_at: expect.any(String),
        legacy: false,
      },
    ]);
    expect(JSON.stringify(snapshot)).not.toContain(hashStaffKey(token));
    expect(snapshot.systems.map((s) => s.name)).toEqual(["Cloudflare", "GitHub"]);
    expect(snapshot.system_access).toMatchObject([
      { person_name: "Bas Smit", access_level: "None" },
    ]);
    expect(snapshot.summary).toMatchObject({
      total_staff: 3,
      total_systems: 2,
      unowned_systems: 1,
    });

    // Evidence: nobody changes or removes it, the database owner included.
    const id = review.id ?? "";
    for (const change of [
      sql`update staff_access_review_cycle set notes = 'edited' where id = ${id}`,
      sql`update staff_access_review_cycle set snapshot_json = '{}'::jsonb where id = ${id}`,
      sql`delete from staff_access_review_cycle where id = ${id}`,
      sql`truncate staff_access_review_cycle`,
    ])
      await expect(change.then(() => "changed")).rejects.toThrow(/insert-only/);
    expect(
      (await sql`select notes from staff_access_review_cycle where id = ${id}`)[0]?.notes,
    ).toBe("Bas's GitHub access is revoked.");
    // A later review is a new row beside it.
    expect((await call("noor", "POST", "/reviews", { quarter_label: "2026-Q4" })).status).toBe(201);
    expect((await sql`select count(*)::int as n from staff_access_review_cycle`)[0]?.n).toBe(2);
  });

  test("Markdown exports keep staff names in one column, including the header", async () => {
    const name = "ciso\\| team\r\n  reviewer";
    await sql`update app_user set display_name = ${name} where id = ${appId("ciso")}`;
    try {
      const md = await call("noor", "GET", "/matrix/export?format=md");
      expect(md.status).toBe(200);
      const escaped = String.raw`ciso\\\| team reviewer`;
      expect(md.text).toContain(`| Policy | Domain | ${escaped} | noor |`);
      expect(md.text).toContain(`| ${escaped} | ciso@dembrane.com |`);
    } finally {
      await sql`update app_user set display_name = 'ciso' where id = ${appId("ciso")}`;
    }
  });

  test("the export is dated, complete, and safe to open in a spreadsheet", async () => {
    // Text a person typed, as a spreadsheet would run it.
    const hostile = await call("noor", "POST", "/system-access", {
      system_id: system,
      person_name: '=HYPERLINK("http://evil.example","open me")',
      person_email: "eve@example.test",
      access_level: "@SUM(1+1)",
      open_question: "+cmd|' /C calc'!A0",
    });
    expect(hostile.status).toBe(201);
    await call("noor", "PATCH", `/systems/${system}`, { notes: "-2+3 | piped\nsecond line" });

    const csv = await call("noor", "GET", "/matrix/export?format=csv");
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("cache-control")).toBe("no-store");
    expect(csv.headers.get("content-disposition")).toBe(
      `attachment; filename="dembrane-access-matrix-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    const lines = csv.text.split("\r\n");
    expect(lines[0]).toBe(
      "record,system,principal_name,principal_email,employment_status,entitlement,held,can_read,can_write,can_admin,basis,approved_by,approved_at,expires_at,reason,open_question,needs_revocation,system_owner,system_approver,system_status,exported_at",
    );
    // Every staff member against every policy, held or not.
    expect(lines.filter((l) => l.startsWith("staff_policy,"))).toHaveLength(
      3 * STAFF_POLICIES.length,
    );
    expect(csv.text).toContain(
      "staff_policy,dembrane app (staff policies),tess,tess@dembrane.com,active,staff:billing,false,,,,explicit_grants",
    );
    expect(csv.text).not.toContain(
      "staff_api_key,dembrane app (staff policies),sam drafts (dmb_sk_77777777),noor@dembrane.com,,staff:privacy,false",
    );
    expect(lines.filter((l) => l.startsWith("system,"))).toHaveLength(2);
    // Each cell that would start a formula starts with a quote mark instead.
    expect(csv.text).toContain(`"'=HYPERLINK(""http://evil.example"",""open me"")"`);
    expect(csv.text).toContain("'@SUM(1+1)");
    expect(csv.text).toContain("'+cmd|' /C calc'!A0");
    expect(csv.text).toContain(`"'-2+3 | piped\nsecond line"`);
    expect(csv.text).not.toMatch(/(^|,|\r\n)"?[=+\-@\t]/);
    expect(csv.text).not.toContain(hashStaffKey(`dmb_sk_${"7".repeat(64)}`));

    const md = await call("noor", "GET", "/matrix/export?format=md");
    expect(md.status).toBe(200);
    expect(md.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(md.headers.get("content-disposition")).toContain(".md");
    expect(md.text).toContain("# dembrane access rights review");
    expect(md.text).toContain("by noor@dembrane.com. Evidence for ISO 27001 A.5.18");
    expect(md.text).toContain("Last completed review: 2026-Q4, signed off by noor@dembrane.com");
    expect(md.text).toContain("| Policy | Domain | ciso | noor | tess |");
    expect(md.text).toContain("| staff:privacy | Governance & trust | yes | no | no |");
    expect(md.text).toContain("| Cloudflare | infrastructure | standard | no owner |");
    // A pipe or a line break in a cell does not break its table.
    expect(md.text).toContain("-2+3 \\| piped second line");
    expect(md.text).toContain("### Systems without an owner\n\n- Cloudflare");

    expect((await call("noor", "GET", "/matrix/export")).headers.get("content-type")).toContain(
      "text/csv",
    );
    expect((await call("noor", "GET", "/matrix/export?format=pdf")).status).toBe(422);
    expect((await call("tess", "GET", "/matrix/export?format=csv")).status).toBe(403);
    expect((await call("customer", "GET", "/matrix/export?format=csv")).status).toBe(403);
  });

  test("every use is on the staff audit log, under the policy that allowed it", async () => {
    const rows = await sql`select action, permission, count(*)::int as n from staff_audit_event
      group by action, permission order by action, permission`;
    const seen = new Map(rows.map((r) => [`${r.action} ${r.permission}`, r.n as number]));
    for (const expected of [
      "access.matrix.read staff:audit",
      "access.matrix.export staff:grant",
      "access.policy.grant staff:grant",
      "access.policy.revoke staff:grant",
      "access.review.complete staff:grant",
      "access.system.create staff:grant",
      "access.system.update staff:grant",
      "access.system_access.create staff:grant",
      "access.system_access.update staff:grant",
      "access.system_access.delete staff:grant",
      "access.systems.read staff:audit",
      "access.system_access.read staff:audit",
    ])
      expect([expected, (seen.get(expected) ?? 0) > 0]).toEqual([expected, true]);
    // A grant's record names the person, the policy and the reason; a refusal leaves none.
    const [granted] = await sql`select staff_user_id, target_type, target_id, detail, request_id
      from staff_audit_event where action = 'access.policy.grant' order by created_at limit 1`;
    expect(granted).toMatchObject({
      staff_user_id: directusId("ciso"),
      target_type: "app_user",
      target_id: appId("noor"),
      detail: { policy: "staff:billing", reason: REASON },
      request_id: "req-access",
    });
    expect(
      (
        await sql`select count(*)::int as n from staff_audit_event
        where staff_user_id in (${directusId("customer")}, ${directusId("tess")})`
      )[0]?.n,
    ).toBe(0);
  });

  // ── default roles ───────────────────────────────────────────────────────────

  const applyRole = (as: Name | "key" | null, appUserId: string, role: string, extra = {}) =>
    call(as, "POST", "/apply-role", {
      app_user_id: appUserId,
      role_key: role,
      reason: REASON,
      ...extra,
    });
  const liveGrants = async (appUserId: string) =>
    (
      await sql`select policy, reason from staff_policy_grant
        where app_user_id = ${appUserId} and revoked_at is null order by policy`
    ).map((r) => `${r.policy}: ${r.reason}`);

  test("the matrix names the default roles, and for each person the closest one", async () => {
    const m = await matrix();
    expect(m.role_bundles).toEqual(JSON.parse(JSON.stringify(STAFF_ROLE_BUNDLES)));
    expect(m.role_bundles.map((b) => b.key)).toEqual([
      "support",
      "account_manager",
      "marketing",
      "billing",
      "cto_security",
      "auditor",
    ]);
    // The review permission was not part of the original carry-over.
    expect((await principal("ciso")).role_match).toEqual({
      best_role_key: "cto_security",
      best_role_label: "CTO / Security",
      exact_match: false,
      extra_policies: [],
      missing_policies: ["staff:webhooks", "staff:gtm_signals", "staff:gtm_match"],
    });
    expect((await principal("noor")).role_match).toMatchObject({
      best_role_key: "cto_security",
      missing_policies: ["staff:privacy", "staff:gtm_signals", "staff:gtm_match"],
    });
    expect((await principal("tess")).role_match).toEqual({
      best_role_key: null,
      best_role_label: null,
      exact_match: false,
      extra_policies: [],
      missing_policies: [],
    });
  });

  test("a role is applied whole: what is missing is granted, what is outside it is revoked", async () => {
    const tess = appId("tess");
    const before = (await grantRows("tess")).length;
    const first = await applyRole("noor", tess, "support");
    expect([first.status, first.data]).toEqual([
      200,
      {
        ok: true,
        role_key: "support",
        added: [
          "staff:support_join",
          "staff:feedback",
          "staff:support",
          "staff:support_open",
          "staff:accounts",
        ],
        removed: [],
      },
    ]);
    expect(await policiesOf("tess")).toEqual(first.data.added as StaffPolicy[]);
    expect((await principal("tess")).role_match).toEqual({
      best_role_key: "support",
      best_role_label: "Support",
      exact_match: true,
      extra_policies: [],
      missing_policies: [],
    });
    expect((await principal("tess")).grants["staff:support"]).toMatchObject({
      granted: true,
      granted_by_email: "noor@dembrane.com",
      reason: REASON,
      expires_at: null,
    });

    // Another role: only the difference is written. What both roles hold keeps its grant.
    const moved = await applyRole("noor", tess, "account_manager", {
      reason: "Tess moves to account management",
    });
    expect(moved.data).toEqual({
      ok: true,
      role_key: "account_manager",
      added: [
        "staff:training",
        "staff:resources_publish",
        "staff:announcements",
        "staff:partners",
        "staff:automations",
      ],
      removed: ["staff:support_join", "staff:feedback", "staff:support"],
    });
    expect((await policiesOf("tess")).sort()).toEqual(
      [...(STAFF_ROLE_BUNDLES.find((b) => b.key === "account_manager")?.policies ?? [])].sort(),
    );
    // Managing customer accounts does not reveal the company's grants or internal systems.
    for (const path of ["/matrix", "/systems", "/system-access", "/matrix/export"]) {
      expect((await call("tess", "GET", path)).status).toBe(403);
    }
    expect(await liveGrants(tess)).toEqual([
      `staff:accounts: ${REASON}`,
      "staff:announcements: Tess moves to account management",
      "staff:automations: Tess moves to account management",
      "staff:partners: Tess moves to account management",
      "staff:resources_publish: Tess moves to account management",
      `staff:support_open: ${REASON}`,
      "staff:training: Tess moves to account management",
    ]);
    expect(
      (
        await sql`select policy from staff_policy_grant where app_user_id = ${tess}
          and revoked_reason = 'Tess moves to account management' order by policy`
      ).map((r) => r.policy),
    ).toEqual(["staff:feedback", "staff:support", "staff:support_join"]);

    // The same role again changes nothing and writes nothing.
    const rows = (await grantRows("tess")).length;
    expect(rows).toBe(before + 10);
    expect((await applyRole("noor", tess, "account_manager")).data).toEqual({
      ok: true,
      role_key: "account_manager",
      added: [],
      removed: [],
    });
    expect((await grantRows("tess")).length).toBe(rows);
    // A grant of the role that ran out is missing again, and is replaced by a new one.
    const soon = new Date(Date.now() + 1500).toISOString();
    expect((await grant("noor", "tess", "staff:training", { expires_at: soon })).status).toBe(201);
    await Bun.sleep(1600);
    expect((await principal("tess")).role_match).toMatchObject({
      best_role_key: "account_manager",
      exact_match: false,
      missing_policies: ["staff:training"],
    });
    expect((await applyRole("noor", tess, "account_manager")).data).toMatchObject({
      added: ["staff:training"],
      removed: [],
    });
    expect(
      (await grantRows("tess")).filter((r) => r.policy === "staff:training").slice(-2),
    ).toMatchObject([
      { revoked_reason: "Replaced by a new grant" },
      { revoked_reason: null, expires_at: null, reason: REASON },
    ]);

    // On the audit log before it is done: who, which role, the policies it comes to, and why.
    const [logged] = await sql`select staff_user_id, permission, target_type, target_id, detail
      from staff_audit_event where action = 'access.role.apply' order by created_at limit 1`;
    expect(logged).toMatchObject({
      staff_user_id: directusId("noor"),
      permission: "staff:grant",
      target_type: "app_user",
      target_id: tess,
      detail: {
        role_key: "support",
        policies: STAFF_ROLE_BUNDLES[0]?.policies,
        reason: REASON,
      },
    });
  });

  test("a new Administrator holds nothing until granted, and a role gives exactly its policies", async () => {
    const [directus, app] = [n("d0", 5), n("a0", 5)];
    await sql`insert into directus_users (id, email, first_name, role)
      values (${directus}, 'lena@dembrane.com', 'lena', ${ROLE})`;
    await sql`insert into auth_user (id, name, email) values (${directus}, 'lena', 'lena@dembrane.com')`;
    await sql`insert into app_user (id, directus_user_id, email, display_name)
      values (${app}, ${directus}, 'lena@dembrane.com', 'lena')`;
    const lena = async () => {
      const found = (await matrix()).principals.find((p) => p.email === "lena@dembrane.com");
      if (!found) throw new Error("lena is not in the matrix");
      return found;
    };
    expect(await lena()).toMatchObject({
      enforcement_mode: "explicit_grants",
      active_policy_count: 0,
    });
    expect((await call("noor", "GET", "/matrix")).status).toBe(200);

    expect((await applyRole("ciso", app, "cto_security")).data).toEqual({
      ok: true,
      role_key: "cto_security",
      added: [...STAFF_POLICIES],
      removed: [],
    });
    const auditor = await applyRole("ciso", app, "auditor", { reason: "Lena audits only" });
    expect(auditor.data).toEqual({
      ok: true,
      role_key: "auditor",
      added: [],
      removed: STAFF_POLICIES.filter((p) => p !== "staff:audit"),
    });
    expect(await liveGrants(app)).toEqual([`staff:audit: ${REASON}`]);
    // The trail shows each policy she held until now, and why it was taken.
    const taken = await sql`select policy, reason, revoked_reason from staff_policy_grant
      where app_user_id = ${app} and revoked_at is not null`;
    expect(taken).toHaveLength(STAFF_POLICIES.length - 1);
    expect(taken.every((r) => r.reason === REASON && r.revoked_reason === "Lena audits only")).toBe(
      true,
    );
    expect(await lena()).toMatchObject({
      enforcement_mode: "explicit_grants",
      active_policy_count: 1,
      role_match: { best_role_key: "auditor", best_role_label: "Auditor", exact_match: true },
    });
  });

  test("only a signed-in holder of staff:grant applies a role, to staff, by a known role", async () => {
    const tess = appId("tess");
    const before = (await sql`select count(*)::int as n from staff_policy_grant`)[0]?.n;
    const byKey = await applyRole("key", tess, "support");
    expect(byKey.status).toBe(403);
    expect(String(byKey.data.detail)).toContain("from a signed-in staff session, never with a key");
    // tess holds an account manager's policies: staff:grant is not among them.
    expect((await applyRole("tess", tess, "cto_security")).status).toBe(403);
    expect((await applyRole("customer", tess, "support")).status).toBe(403);
    expect((await applyRole(null, tess, "support")).status).toBe(401);
    for (const bad of [
      { role_key: "superuser" },
      { role_key: "" },
      { reason: "because" },
      { app_user_id: "not-an-id" },
    ])
      expect([bad, (await applyRole("noor", tess, "support", bad)).status]).toEqual([bad, 422]);
    // Nobody who is not staff is given a role: no route makes someone staff.
    expect((await applyRole("noor", appId("customer"), "auditor")).status).toBe(404);
    expect((await sql`select count(*)::int as n from staff_policy_grant`)[0]?.n).toBe(before);
    expect(
      (
        await sql`select count(*)::int as n from staff_audit_event
        where staff_user_id in (${directusId("customer")}, ${directusId("tess")})`
      )[0]?.n,
    ).toBe(0);
  });

  test("a role without staff:grant is never applied to the last person who holds it for good", async () => {
    // The CISO and noor both hold it for good: noor can become an auditor.
    const noor = await applyRole("ciso", appId("noor"), "auditor");
    expect(noor.status).toBe(200);
    expect(noor.data.removed).toContain("staff:grant");
    expect(await policiesOf("noor")).toEqual(["staff:audit"]);

    // Now the CISO is the last one. Any role without staff:grant is refused whole: not one
    // of its grants or revokes is written.
    const rows = await grantRows("ciso");
    const held = await policiesOf("ciso");
    for (const role of ["support", "account_manager", "marketing", "billing", "auditor"]) {
      const res = await applyRole("ciso", appId("ciso"), role);
      expect([role, res.status]).toEqual([role, 409]);
      expect(String(res.data.detail)).toContain("staff:grant must stay");
    }
    expect(await grantRows("ciso")).toEqual(rows);
    expect(await policiesOf("ciso")).toEqual(held);
    // The role that keeps it is applied, and gives the CISO back the policy they lacked.
    expect((await applyRole("ciso", appId("ciso"), "cto_security")).data).toEqual({
      ok: true,
      role_key: "cto_security",
      added: ["staff:webhooks", "staff:gtm_signals", "staff:gtm_match"],
      removed: [],
    });
    expect(await policiesOf("ciso")).toEqual([...STAFF_POLICIES]);
    // With a second holder for good the first may take a narrower role.
    expect((await grant("ciso", "noor", "staff:grant")).status).toBe(201);
    expect((await applyRole("noor", appId("ciso"), "billing")).status).toBe(200);
    expect(await policiesOf("ciso")).not.toContain("staff:grant");
  });
  test("a read-only grant opens the reads of a policy and none of its changes", async () => {
    const tessReads = async () => staffPoliciesOf(await signedIn("tess", "GET"));
    const tessWrites = async () => staffPoliciesOf(await signedIn("tess", "POST"));
    expect(
      (await grant("noor", "tess", "staff:billing", { access: "read", reason: "Reads invoices" }))
        .status,
    ).toBe(201);
    expect((await tessReads()).has("staff:billing")).toBe(true);
    expect((await tessWrites()).has("staff:billing")).toBe(false);
    expect((await principal("tess")).grants["staff:billing"]).toMatchObject({
      granted: true,
      access: "read",
    });
    // A staff:grant held to read lets her see the matrix, never change it.
    expect(
      (await grant("noor", "tess", "staff:grant", { access: "read", reason: "Reads the matrix" }))
        .status,
    ).toBe(201);
    expect((await call("tess", "GET", "/matrix")).status).toBe(200);
    expect((await grant("tess", "tess", "staff:billing")).status).toBe(403);
  });

  test("erasing a person still works: their grants go, and grants they gave keep the approver's email", async () => {
    const given = await sql`select count(*)::int as n from staff_policy_grant
      where granted_by = ${appId("noor")}`;
    expect(given[0]?.n).toBeGreaterThan(0);
    await sql`delete from app_user where id = ${appId("noor")}`;
    expect(await grantRows("noor")).toHaveLength(0);
    const kept = await sql`select granted_by, granted_by_email from staff_policy_grant
      where granted_by_email = 'noor@dembrane.com'`;
    expect(kept.length).toBe(given[0]?.n);
    expect(kept.every((r) => r.granted_by === null)).toBe(true);
  });
});
