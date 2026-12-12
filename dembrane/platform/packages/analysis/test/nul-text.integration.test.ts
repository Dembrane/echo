import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { connect, createDb, migrate } from "@dembrane/db";
import type postgres from "postgres";
import { clientOf } from "../src/db";
import { AnalysisStore } from "../src/store";

// A NUL character in a run's text made the minute sweep fail on that run for good: the guard
// trigger casts input_manifest to jsonb on every update, and Postgres refuses \u0000 there.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `analysis_nul_text_${process.pid}`;

run("a run whose text holds a NUL character", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let store: AnalysisStore;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    sql = connect(url, { max: 2, onnotice: () => {} });
    const made = createDb({ url, poolMax: 4 });
    store = new AnalysisStore(clientOf(made.db));
    close = made.close;
  });

  afterAll(async () => {
    await sql?.end();
    await close?.();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("is stored without it, so the sweep can still pick the run up", async () => {
    const [orgId, accountId, ws, pid] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await sql`insert into org (id, name) values (${orgId}, 'o')`;
    await sql`insert into billing_account (id, tier, org_id) values (${accountId}, 'free', ${orgId})`;
    await sql`insert into workspace (id, name, org_id, billing_account_id)
      values (${ws}, 'w', ${orgId}, ${accountId})`;
    await sql`insert into project (id, is_conversation_allowed, workspace_id)
      values (${pid}, true, ${ws})`;
    const scope = await store.ensureScope({
      projectId: pid,
      kind: "producer",
      ownerId: "popcorn.tensions",
      scopeKey: "project",
    });
    const [created] = await store.createRun({
      projectId: pid,
      scopeId: scope.id,
      recipeId: "popcorn.tensions",
      recipeVersion: "1",
      definition: {},
      mode: "refresh",
      idempotencyKey: randomUUID(),
      requestFingerprint: "f",
      status: "queued",
      epoch: 0,
      parameters: { title: "a\u0000b" },
      context: {},
      inputManifest: { tensions: [{ knot: "safety and priv\u0000acy" }] },
      inputFingerprint: "x",
      dependsOn: [],
      requestedBy: null,
    });

    const stranded = await store.redispatchQueuedRuns(0, 10);
    expect(stranded.map((r) => r.id)).toEqual([created.id]);
    const [row] = await sql`select input_manifest::jsonb #>> '{tensions,0,knot}' as knot,
        parameters::jsonb ->> 'title' as title
      from analysis_run where id = ${created.id}`;
    expect(row).toEqual({ knot: "safety and privacy", title: "ab" });
  });
});
