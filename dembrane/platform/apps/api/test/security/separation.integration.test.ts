import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mintStaffKey } from "@dembrane/accounts";
import { newId } from "@dembrane/core";
import { connect, createTestDatabase } from "@dembrane/db";
import { ACCOUNT, type Harness, ORG, openHarness, U, WS } from "./harness";

// The cutover must run in ordinary CI without a second Directus installation.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
run("a link to staff gives no customer authority", () => {
  setDefaultTimeout(30_000);
  let h: Harness;
  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, `staff_cutover_${process.pid}`);
    const sql = connect(url, { max: 1 });
    try {
      const role = newId();
      await sql`insert into directus_roles(id,name) values (${role}, 'Administrator')`;
      for (const person of Object.values(U)) {
        const designation = person === U.admin ? role : null;
        await sql`insert into directus_users(id,email,role,status)
          values (${person.directus}, ${person.email}, ${designation}, 'active')`;
        await sql`insert into auth_user(id,name,email,email_verified)
          values (${person.directus}, 'Test', ${person.email}, true)`;
        if (person.app)
          await sql`insert into app_user(id,directus_user_id,email)
          values (${person.app}, ${person.directus}, ${person.email})`;
      }
      for (const [org, account, workspace, owner] of [
        [ORG.a, ACCOUNT.a, WS.aDefault, U.alice.app],
        [ORG.b, ACCOUNT.b, WS.bDefault, U.bob.app],
      ] as const) {
        await sql`insert into org(id,name) values (${org}, 'Example')`;
        await sql`insert into billing_account(id,org_id,tier) values (${account},${org},'free')`;
        await sql`insert into workspace(id,org_id,billing_account_id,name)
          values (${workspace}, ${org}, ${account}, 'Default')`;
        await sql`insert into org_membership(id,org_id,user_id,role)
          values (gen_random_uuid(),${org},${owner},'owner')`;
        await sql`insert into workspace_membership(id,workspace_id,user_id,role)
          values (gen_random_uuid(),${workspace},${owner},'owner')`;
      }
      await sql`insert into org_membership(id,org_id,user_id,role)
        values (gen_random_uuid(),${ORG.a},${U.admin.app},'member')`;
    } finally {
      await sql.end();
    }
    h = await openHarness(url, { STAFF_ACCESS_MODE: "external" });
  });
  afterAll(async () => h?.close());

  test("a staff member keeps only their own customer memberships", async () => {
    const me = await h.req("admin", "GET", "/api/v2/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({
      is_staff: false,
      can_open_staff: true,
      orgs: [{ id: ORG.a, role: "member" }],
    });
    const usage = `/api/v2/workspaces/${WS.bDefault}/usage`;
    expect((await h.req("bob", "GET", usage)).status).toBe(200);
    expect((await h.req("admin", "GET", usage)).status).toBeOneOf([403, 404]);
    const customer = await h.req("alice", "GET", "/api/v2/me");
    expect(customer.status).toBe(200);
    expect(await customer.json()).not.toHaveProperty("can_open_staff");
  });

  test("local administration is unavailable to every identity", async () => {
    for (const actor of ["anonymous", "admin", "alice"] as const) {
      const members = `/api/v2/admin/workspaces/${WS.bDefault}/members`;
      expect((await h.req(actor, "GET", members)).status).toBe(404);
      const visit = `/api/v2/admin/workspaces/${WS.bDefault}/join-support`;
      expect((await h.req(actor, "POST", visit, {})).status).toBe(404);
    }
    expect(
      await h.sql`select id from workspace_membership where user_id=${U.admin.app}`,
    ).toHaveLength(0);
  });

  test("a legacy key cannot stand in for its owner", async () => {
    const { key } = await mintStaffKey(h.deps.db, U.admin.email, "staff-cutover");
    const me = await h.app.request("/api/v2/me", { headers: { authorization: `Bearer ${key}` } });
    expect(me.status).toBe(401);
  });

  test("losing the Administrator role removes the link on the next request", async () => {
    const id = U.admin.directus;
    const [person] = await h.sql<
      { role: string }[]
    >`select role from directus_users where id=${id}`;
    if (!person) throw new Error("Missing test user");
    try {
      await h.sql`update directus_users set role=null where id=${id}`;
      const me = await h.req("admin", "GET", "/api/v2/me");
      expect(me.status).toBe(200);
      expect(await me.json()).not.toHaveProperty("can_open_staff");
    } finally {
      await h.sql`update directus_users set role=${person.role} where id=${id}`;
    }
  });
});
