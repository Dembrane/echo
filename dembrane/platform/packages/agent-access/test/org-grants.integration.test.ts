import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import type { AgentDeps } from "../src/context";
import { manageRoutes } from "../src/manage";
import { agentStorage } from "../src/storage";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `agent_org_grants_${process.pid}`;

const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000001";
const ADMIN = { app: "a1000000-0000-4000-8000-000000000001", directus: newId() };
const BOTH = { app: "a1000000-0000-4000-8000-000000000002", directus: newId() };

run("an organisation admin's list of agent grants", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: ReturnType<typeof connect>;
  let app: Hono<Env>;

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 3 });
    sql = connect(url, { max: 2, onnotice: () => {} });

    await sql`insert into org (id, name) values (${ORG_A}, 'Org A'), (${ORG_B}, 'Org B')`;
    for (const p of [ADMIN, BOTH]) {
      await sql`insert into directus_users (id, email) values (${p.directus}, ${`${p.app}@example.com`})`;
      await sql`insert into app_user (id, directus_user_id, email, display_name)
        values (${p.app}, ${p.directus}, ${`${p.app}@example.com`}, 'A person')`;
    }
    await sql`insert into org_membership (id, org_id, user_id, role) values
      (${newId()}, ${ORG_A}, ${ADMIN.app}, 'admin'), (${newId()}, ${ORG_A}, ${BOTH.app}, 'member'),
      (${newId()}, ${ORG_B}, ${BOTH.app}, 'member')`;
    const store = agentStorage(database.db);
    const clientId = newId();
    await store.createClient({
      id: clientId,
      clientName: "Agent",
      authMethod: "none",
      secretEncrypted: null,
      redirectUris: ["http://localhost/cb"],
      metadata: {},
      now: new Date(),
    });
    await store.createGrant({
      appUserId: BOTH.app,
      directusUserId: BOTH.directus,
      clientId,
      clientName: "Agent",
      orgIds: [ORG_A, ORG_B],
      scopes: ["read"],
      expiresAt: new Date(Date.now() + 86_400_000),
      consentVersion: "1",
      now: new Date(),
    });

    app = new Hono<Env>();
    app.use(async (c, next) => {
      const p = c.req.header("x-as") === "both" ? BOTH : ADMIN;
      c.set("principal", {
        appUserId: p.app,
        directusUserId: p.directus,
        isStaff: false,
      } satisfies Signed);
      await next();
    });
    app.route(
      "/",
      manageRoutes({ store, now: () => new Date() } as unknown as AgentDeps, async () => {}),
    );
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const list = async (path: string, as = "admin") => {
    const res = await app.request(`/api/v2/agent-access${path}`, { headers: { "x-as": as } });
    expect(res.status).toBe(200);
    return (await res.json()) as { org_ids: string[]; org_names: string[] }[];
  };

  test("names only that organisation", async () => {
    const grants = await list(`/organisations/${ORG_A}/grants`);
    expect(grants.map((g) => [g.org_ids, g.org_names])).toEqual([[[ORG_A], ["Org A"]]]);
  });

  test("the person who made the grant still sees everything it covers", async () => {
    const grants = await list("/grants", "both");
    expect(grants.map((g) => [g.org_ids, g.org_names])).toEqual([
      [
        [ORG_A, ORG_B],
        ["Org A", "Org B"],
      ],
    ]);
  });
});
