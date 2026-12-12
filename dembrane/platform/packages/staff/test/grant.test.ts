import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { STAFF_POLICIES } from "@dembrane/access";
import { connect, createDb, createTestDatabase } from "@dembrane/db";
import type postgres from "postgres";
import { staffGovernanceStorage } from "../src/governance-storage";
import { staffGrants } from "../src/grant";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const dbName = `staff_role_${process.pid}`;
const person = (name: string) => ({
  email: `${name}@dembrane.com`,
  app: randomUUID(),
  id: randomUUID(),
});
const owner = person("owner");
const deputy = person("deputy");
const basic = person("basic");
const role = randomUUID();
const otherRole = randomUUID();

(admin ? describe : describe.skip)("Staff role and named grants", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let grants: ReturnType<typeof staffGrants>;
  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    database = createDb({ url, poolMax: 1 });
    sql = connect(url, { max: 1, onnotice: () => {} });
    grants = staffGrants(database.db);
    await sql`insert into directus_roles(id,name) values(${role}, 'Administrator'), (${otherRole}, 'Basic User')`;
    await sql`insert into directus_settings(public_registration_role) values(${otherRole})`;
    for (const u of [owner, deputy, basic]) {
      await sql`insert into directus_users(id,email,role) values(${u.id},${u.email},${u === basic ? otherRole : role})`;
      await sql`insert into auth_user(id,email,name) values(${u.id},${u.email},${u.email})`;
      await sql`insert into app_user(id,directus_user_id,email,display_name) values(${u.app},${u.id},${u.email},${u.email})`;
    }
  });
  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });
  test("the catalogue matches the code and the database refuses typos", async () => {
    expect((await sql`select name from staff_policy order by name`).map((r) => r.name)).toEqual(
      [...STAFF_POLICIES].sort(),
    );
    await expect(
      sql`insert into staff_policy_grant (id,app_user_id,policy,reason)
      values(gen_random_uuid(),${deputy.app},'staff:typo','test refusal')`.then((r) => r),
    ).rejects.toMatchObject({
      code: "23503",
    });
  });
  test("an empty installation can appoint one first granter, with no other powers", async () => {
    await expect(grants.grant(basic.email, deputy.email)).rejects.toThrow("not_a_granter");
    await expect(grants.bootstrap(basic.email)).rejects.toThrow("is not staff");
    expect((await grants.bootstrap(owner.email)).changed).toBe(true);
    await expect(grants.bootstrap(deputy.email)).rejects.toThrow("already_bootstrapped");
    expect([
      ...(await sql`select policy,access from staff_policy_grant where app_user_id=${owner.app}`),
    ]).toEqual([{ policy: "staff:grant", access: "write" }]);
    const roster = await staffGovernanceStorage(database.db).getStaffRoster(new Date());
    expect(roster.staff_principals.find((u) => u.email === deputy.email)).toMatchObject({
      is_staff: false,
      policies: [],
    });
  });
  test("a reader cannot change a role and a temporary granter cannot remove the last permanent one", async () => {
    await sql`insert into staff_policy_grant(id,app_user_id,policy,reason,access)
      values(gen_random_uuid(),${deputy.app},'staff:grant','Read only test','read')`;
    await expect(grants.revoke(owner.email, deputy.email)).rejects.toThrow("not_a_granter");
    await sql`update staff_policy_grant set revoked_at = now() where app_user_id=${deputy.app}`;
    await sql`insert into staff_policy_grant(id,app_user_id,policy,reason,expires_at)
      values(gen_random_uuid(),${deputy.app},'staff:grant','Temporary test', now()+interval '1 hour'),
      (gen_random_uuid(),${deputy.app},'staff:accounts','Expired test', now()-interval '1 hour')`;
    await expect(grants.revoke(owner.email, deputy.email)).rejects.toThrow("last_grant_holder");
    expect([...(await sql`select action from staff_audit_event`)]).toEqual([
      { action: "staff.bootstrap" },
    ]);
  });
  test("revocation removes support visits, sessions and grants but keeps genuine memberships, including on rehire", async () => {
    const org = randomUUID(),
      account = randomUUID(),
      shared = randomUUID(),
      visit = randomUUID();
    await sql`insert into org(id,name) values(${org},'Host')`;
    await sql`insert into billing_account(id,tier,org_id) values(${account},'free',${org})`;
    await sql`insert into workspace(id, name,org_id,billing_account_id) values
      (${shared},'Workspace',${org},${account}), (${visit},'Support',${org},${account})`;
    await sql`insert into workspace_membership(id,workspace_id,user_id,role,source) values
      (gen_random_uuid(),${shared},${deputy.app},'member','direct'),
      (gen_random_uuid(),${visit},${deputy.app},'admin','staff_support'),
      (gen_random_uuid(),${shared},${owner.app},'admin','direct')`;
    await sql`insert into org_membership(id,org_id,user_id,role) values(gen_random_uuid(),${org},${deputy.app},'member')`;
    await sql`insert into auth_session(id,user_id,token,user_agent,expires_at) values
      (gen_random_uuid(),${deputy.id},'browser','browser',now()+interval '1 hour'),
      (gen_random_uuid(),${deputy.id},'legacy','staff-api-key:old',now()+interval '1 hour')`;
    expect((await grants.revoke(deputy.email, owner.email)).changed).toBe(true);
    expect([...(await sql`select role from directus_users where id=${deputy.id}`)]).toEqual([
      { role: otherRole },
    ]);
    expect([...(await sql`select role from org_membership where user_id=${deputy.app}`)]).toEqual([
      { role: "member" },
    ]);
    expect([
      ...(await sql`select role from workspace_membership where user_id=${deputy.app}`),
    ]).toEqual([{ role: "member" }]);
    expect([
      ...(await sql`select role from workspace_membership where user_id=${owner.app}`),
    ]).toEqual([{ role: "admin" }]);
    expect(await sql`select id from auth_session where user_id=${deputy.id}`).toHaveLength(0);
    expect(
      await sql`select id from staff_policy_grant where app_user_id=${deputy.app} and revoked_by=${owner.app}`,
    ).toHaveLength(2);
    expect((await grants.grant(deputy.email, owner.email)).changed).toBe(true);
    expect(
      await sql`select id from staff_policy_grant where app_user_id=${deputy.app} and revoked_at is null`,
    ).toHaveLength(0);
  });
});
