import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import { type OAuthDeps, token } from "../src/oauth";
import { type AgentStorage, agentStorage } from "../src/storage";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `agent_refresh_${process.pid}`;

run("a refresh token is exchanged once", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: ReturnType<typeof connect>;
  let store: AgentStorage;
  const person = { app: newId(), directus: newId() };
  const clientId = newId();

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    sql = connect(url, { max: 2, onnotice: () => {} });
    await sql`insert into directus_users (id, email) values (${person.directus}, 'a@example.com')`;
    await sql`insert into app_user (id, directus_user_id) values (${person.app}, ${person.directus})`;
    store = agentStorage(database.db);
    await store.createClient({
      id: clientId,
      clientName: "Agent",
      authMethod: "none",
      secretEncrypted: null,
      redirectUris: ["http://localhost/cb"],
      metadata: {
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      },
      now: new Date(),
    });
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  async function signedIn() {
    const grantId = await store.createGrant({
      appUserId: person.app,
      directusUserId: person.directus,
      clientId,
      clientName: "Agent",
      orgIds: [newId()],
      scopes: ["read"],
      expiresAt: new Date(Date.now() + 86_400_000),
      consentVersion: "1",
      now: new Date(),
    });
    return { grantId, ...(await store.mintTokenPair(grantId, new Date())) };
  }

  const refresh = (raw: string, via: AgentStorage = store) =>
    token(
      {
        store: via,
        now: () => new Date(),
        logger: { warn: () => {} },
      } as unknown as OAuthDeps,
      { grant_type: "refresh_token", refresh_token: raw, client_id: clientId },
      null,
    );

  const liveTokens = async (grantId: string) =>
    (await sql`select 1 from agent_token where grant_id = ${grantId} and revoked_at is null`)
      .length;
  const revoked = async (grantId: string) =>
    Boolean((await sql`select revoked_at from agent_grant where id = ${grantId}`)[0]?.revoked_at);

  test("one exchange rotates the pair", async () => {
    const first = await signedIn();
    const res = await refresh(first.refresh);
    expect(res.status).toBe(200);
    expect(await liveTokens(first.grantId)).toBe(2);
    expect(await revoked(first.grantId)).toBe(false);
  });

  test("two exchanges at once give one new pair and count as reuse", async () => {
    const first = await signedIn();
    // Both requests read the token as live before either of them writes.
    let arrived = 0;
    let open: () => void = () => {};
    const both = new Promise<void>((resolve) => {
      open = resolve;
    });
    const held: AgentStorage = {
      ...store,
      liveToken: async (...args) => {
        const row = await store.liveToken(...args);
        if (++arrived === 2) open();
        await both;
        return row;
      },
    };
    const replies = await Promise.all([refresh(first.refresh, held), refresh(first.refresh, held)]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(replies.find((r) => r.status === 400)?.body).toMatchObject({ error: "invalid_grant" });
    expect(await revoked(first.grantId)).toBe(true);
    expect(await liveTokens(first.grantId)).toBe(0);
  });
});
