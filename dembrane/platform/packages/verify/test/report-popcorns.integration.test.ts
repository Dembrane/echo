import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import postgres from "postgres";
import { verifyStorage } from "../src/storage";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `verify_report_popcorns_${process.pid}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";

function makeReceipt(
  items: {
    id: string;
    block: string;
    status: string;
    phrase?: string;
    kind?: string;
    quote?: string | null;
    importance_rank?: number | null;
    rev?: number;
  }[],
) {
  return { v: 2, seq: 1, items };
}

run("verifyStorage.reportPopcorns", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  const projectId = newId();

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    database = createDb({ url, poolMax: 2 });

    await sql`insert into project (id, name, language, is_conversation_allowed, created_at, updated_at)
      values (${projectId}, 'Verify Report Popcorns', 'en', true, now(), now())`;
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("enforces inRoomSql, approved or pending items, never dropped, rev column, ordering and limit", async () => {
    const cUngated = newId();
    const cAccepted = newId();
    const cPending = newId();
    const cRejected = newId();
    const cDeleted = newId();
    const cUnapprovedReceipt = newId();

    const t1 = "2026-12-01T10:00:00.000Z";
    const t2 = "2026-12-01T11:00:00.000Z";

    // Ungated (landscape_status IS NULL): eligible.
    await sql`insert into conversation (id, project_id, landscape_status, landscape_entered_at, created_at, updated_at)
      values (${cUngated}, ${projectId}, null, null, ${t1}, ${t1})`;
    await sql`insert into conversation_artifact (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
      values (${newId()}, ${cUngated}, 'receipt', 'ok', ${t1}, ${sql.json(
        makeReceipt([
          {
            id: "pop-b",
            block: "popcorn",
            status: "approved",
            phrase: "Rank 2 phrase",
            kind: "idea",
            quote: "Quote B",
            importance_rank: 2,
            rev: 3,
          },
          {
            id: "pop-a",
            block: "popcorn",
            status: "approved",
            phrase: "Rank 1 phrase",
            kind: "need",
            quote: "Quote A",
            importance_rank: 1,
            rev: 2,
          },
          {
            id: "pop-pending",
            block: "popcorn",
            status: "pending",
            phrase: "Not approved yet",
            kind: "need",
            importance_rank: 1,
            rev: 1,
          },
          {
            id: "pop-dropped",
            block: "popcorn",
            status: "dropped",
            phrase: "Dropped item",
            kind: "need",
            importance_rank: 1,
            rev: 1,
          },
          {
            id: "title",
            block: "title",
            status: "approved",
            rev: 1,
          },
        ]),
      )}, ${t1})`;

    // Gated and entered (landscape_entered_at IS NOT NULL): eligible.
    await sql`insert into conversation (id, project_id, landscape_status, landscape_review, landscape_entered_at, landscape_text, created_at, updated_at)
      values (${cAccepted}, ${projectId}, 'accepted', 'auto_approved', ${t2}, 'Accepted landscape text', ${t2}, ${t2})`;
    await sql`insert into conversation_artifact (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
      values (${newId()}, ${cAccepted}, 'receipt', 'ok', ${t2}, ${sql.json(
        makeReceipt([
          {
            id: "pop-c",
            block: "popcorn",
            status: "approved",
            phrase: "Accepted phrase",
            kind: "observation",
            quote: null,
            importance_rank: null,
            rev: 4,
          },
        ]),
      )}, ${t2})`;

    // Pending (landscape_status = 'pending', landscape_entered_at IS NULL): excluded!
    await sql`insert into conversation (id, project_id, landscape_status, landscape_entered_at, created_at, updated_at)
      values (${cPending}, ${projectId}, 'pending', null, ${t2}, ${t2})`;
    await sql`insert into conversation_artifact (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
      values (${newId()}, ${cPending}, 'receipt', 'ok', ${t2}, ${sql.json(
        makeReceipt([
          {
            id: "pop-pend-conv",
            block: "popcorn",
            status: "approved",
            phrase: "Pending conv",
            kind: "need",
            importance_rank: 1,
            rev: 1,
          },
        ]),
      )}, ${t2})`;

    // Rejected (landscape_status = 'rejected', landscape_entered_at IS NULL): excluded!
    await sql`insert into conversation (id, project_id, landscape_status, landscape_entered_at, created_at, updated_at)
      values (${cRejected}, ${projectId}, 'rejected', null, ${t2}, ${t2})`;
    await sql`insert into conversation_artifact (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
      values (${newId()}, ${cRejected}, 'receipt', 'ok', ${t2}, ${sql.json(
        makeReceipt([
          {
            id: "pop-rej-conv",
            block: "popcorn",
            status: "approved",
            phrase: "Rejected conv",
            kind: "need",
            importance_rank: 1,
            rev: 1,
          },
        ]),
      )}, ${t2})`;

    // Deleted conversation: excluded!
    await sql`insert into conversation (id, project_id, landscape_status, landscape_entered_at, deleted_at, created_at, updated_at)
      values (${cDeleted}, ${projectId}, null, null, ${t2}, ${t2}, ${t2})`;
    await sql`insert into conversation_artifact (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
      values (${newId()}, ${cDeleted}, 'receipt', 'ok', ${t2}, ${sql.json(
        makeReceipt([
          {
            id: "pop-del-conv",
            block: "popcorn",
            status: "approved",
            phrase: "Deleted conv",
            kind: "need",
            importance_rank: 1,
            rev: 1,
          },
        ]),
      )}, ${t2})`;

    // Unapproved receipt (approved_at IS NULL): its approved item is excluded, its pending one is not.
    await sql`insert into conversation (id, project_id, landscape_status, landscape_entered_at, created_at, updated_at)
      values (${cUnapprovedReceipt}, ${projectId}, null, null, ${t2}, ${t2})`;
    await sql`insert into conversation_artifact (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
      values (${newId()}, ${cUnapprovedReceipt}, 'receipt', 'ok', null, ${sql.json(
        makeReceipt([
          {
            id: "pop-unapp",
            block: "popcorn",
            status: "approved",
            phrase: "Unapproved receipt",
            kind: "need",
            importance_rank: 1,
            rev: 1,
          },
          {
            id: "pop-unapp-pending",
            block: "popcorn",
            status: "pending",
            phrase: "Waiting for the participant",
            kind: "idea",
            importance_rank: 2,
            rev: 1,
          },
        ]),
      )}, ${t2})`;

    const store = verifyStorage(database.db);
    const all = await store.reportPopcorns(projectId);
    const shape = (r: (typeof all)[number]) => ({
      id: r.popcorn_id,
      rev: r.rev,
      rank: r.importance_rank,
      status: r.status,
      landscape: r.landscape_status,
    });
    // Dropped items never come back; pending ones do, with their status.
    expect(all.slice(0, 3).map(shape)).toEqual([
      { id: "pop-a", rev: 2, rank: 1, status: "approved", landscape: null },
      { id: "pop-pending", rev: 1, rank: 1, status: "pending", landscape: null },
      { id: "pop-b", rev: 3, rank: 2, status: "approved", landscape: null },
    ]);
    // Both later conversations share a created_at, so their order follows the random ids.
    expect(
      all
        .slice(3)
        .map(shape)
        .sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([
      { id: "pop-c", rev: 4, rank: null, status: "approved", landscape: "accepted" },
      { id: "pop-unapp-pending", rev: 1, rank: 2, status: "pending", landscape: null },
    ]);

    const limited = await store.reportPopcorns(projectId, 2);
    expect(limited.map((r) => r.popcorn_id)).toEqual(["pop-a", "pop-pending"]);
  });
});
