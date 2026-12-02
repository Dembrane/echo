import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { DrizzleAccessStore } from "@dembrane/access";
import {
  AnalysisStore,
  countConversationsWithTranscripts,
  loadTranscripts,
} from "@dembrane/analysis";
import { canvasStore, executeGatherSpec } from "@dembrane/canvas";
import { chatReads } from "@dembrane/chats";
import { adjacentConversations, searchStorage, v1Store } from "@dembrane/conversations";
import { newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import { gatherTranscripts, popcornStore } from "@dembrane/popcorn";
import { reportsStorage } from "@dembrane/reports";
import postgres from "postgres";

/**
 * Landscape gate canary test (Slice B).
 *
 * Seeds one project with a legacy conversation plus six gated conversations covering every
 * lifecycle state (`pending`, `accepted` with null review, `held`, `host_rejected`, `rejected`
 * with `deleted_at` set, and `entered` with `landscape_entered_at` set). Every conversation has
 * distinct raw transcript, summary, participant name, and `landscape_text` canaries.
 *
 * Asserts that all six room producer sites (Map/analysis, Popcorn, Explore, and Canvas) emit only
 * the legacy conversation's transcript/summary and the entered conversation's `landscape_text`,
 * never the entered row's raw transcript, summary, replies, or participant name, and that private
 * reads never surface the rejected row.
 *
 * Needs a scratch Postgres with pgvector: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
 */
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `landscape_canary_${process.pid}`;

const CANARY = {
  legacy: {
    id: "b0000000-0000-4000-8000-000000000001",
    name: "CANARY_LEGACY_NAME",
    transcript: "CANARY_LEGACY_TRANSCRIPT_9f1a",
    summary: "CANARY_LEGACY_SUMMARY_9f1a",
  },
  pending: {
    id: "b0000000-0000-4000-8000-000000000002",
    name: "CANARY_PENDING_NAME",
    transcript: "CANARY_PENDING_TRANSCRIPT_2b3c",
    summary: "CANARY_PENDING_SUMMARY_2b3c",
    landscape: "CANARY_PENDING_LANDSCAPE_2b3c",
  },
  acceptedUnreviewed: {
    id: "b0000000-0000-4000-8000-000000000003",
    name: "CANARY_ACCEPTED_UNREVIEWED_NAME",
    transcript: "CANARY_ACCEPTED_UNREVIEWED_TRANSCRIPT_4d5e",
    summary: "CANARY_ACCEPTED_UNREVIEWED_SUMMARY_4d5e",
    landscape: "CANARY_ACCEPTED_UNREVIEWED_LANDSCAPE_4d5e",
  },
  held: {
    id: "b0000000-0000-4000-8000-000000000004",
    name: "CANARY_HELD_NAME",
    transcript: "CANARY_HELD_TRANSCRIPT_6f70",
    summary: "CANARY_HELD_SUMMARY_6f70",
    landscape: "CANARY_HELD_LANDSCAPE_6f70",
  },
  hostRejected: {
    id: "b0000000-0000-4000-8000-000000000005",
    name: "CANARY_HOST_REJECTED_NAME",
    transcript: "CANARY_HOST_REJECTED_TRANSCRIPT_8192",
    summary: "CANARY_HOST_REJECTED_SUMMARY_8192",
    landscape: "CANARY_HOST_REJECTED_LANDSCAPE_8192",
  },
  rejected: {
    id: "b0000000-0000-4000-8000-000000000006",
    name: "CANARY_REJECTED_NAME",
    transcript: "CANARY_REJECTED_TRANSCRIPT_a3b4",
    summary: "CANARY_REJECTED_SUMMARY_a3b4",
    landscape: "CANARY_REJECTED_LANDSCAPE_a3b4",
  },
  entered: {
    id: "b0000000-0000-4000-8000-000000000007",
    name: "CANARY_ENTERED_NAME",
    transcript: "CANARY_ENTERED_RAW_TRANSCRIPT_c5d6",
    summary: "CANARY_ENTERED_RAW_SUMMARY_c5d6",
    reply: "CANARY_ENTERED_REPLY_c5d6",
    landscape: "CANARY_ENTERED_LANDSCAPE_c5d6",
  },
} as const;

const FORBIDDEN_IN_ROOM = [
  CANARY.pending.name,
  CANARY.pending.transcript,
  CANARY.pending.summary,
  CANARY.pending.landscape,
  CANARY.acceptedUnreviewed.name,
  CANARY.acceptedUnreviewed.transcript,
  CANARY.acceptedUnreviewed.summary,
  CANARY.acceptedUnreviewed.landscape,
  CANARY.held.name,
  CANARY.held.transcript,
  CANARY.held.summary,
  CANARY.held.landscape,
  CANARY.hostRejected.name,
  CANARY.hostRejected.transcript,
  CANARY.hostRejected.summary,
  CANARY.hostRejected.landscape,
  CANARY.rejected.name,
  CANARY.rejected.transcript,
  CANARY.rejected.summary,
  CANARY.rejected.landscape,
  CANARY.entered.name,
  CANARY.entered.transcript,
  CANARY.entered.summary,
  CANARY.entered.reply,
] as const;

function assertNoForbiddenCanaries(payload: string) {
  for (const forbidden of FORBIDDEN_IN_ROOM) {
    expect(payload).not.toContain(forbidden);
  }
}

run("landscape gate canary across all five room producer sites", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let raw: postgres.Sql;

  const projectId = newId();
  const focalId = newId();
  const hostDirectusId = newId();
  const hostAppUserId = newId();

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();

    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 2 });
    raw = postgres(url, { max: 2, onnotice: () => {} });

    await raw`insert into directus_users (id, email) values (${hostDirectusId}, 'host@example.com')`;
    await raw`insert into app_user (id, directus_user_id) values (${hostAppUserId}, ${hostDirectusId})`;
    await raw`insert into project (id, name, language, directus_user_id, is_conversation_allowed,
      is_canvas_enabled, is_get_reply_enabled, is_get_reply_cross_pollination_enabled,
      anonymize_transcripts, visibility)
      values (${projectId}, 'Landscape Canary', 'en', ${hostDirectusId}, true, true, true, true,
        false, 'workspace')`;

    const seed = async (row: {
      id: string;
      createdAt: string;
      name: string;
      summary: string;
      transcript: string;
      isFinished: boolean;
      deletedAt: string | null;
      status: string | null;
      review: string | null;
      landscapeText: string | null;
      enteredAt: string | null;
    }) => {
      await raw`insert into conversation (
          id, project_id, participant_name, summary, created_at, updated_at,
          is_finished, deleted_at, landscape_status, landscape_review,
          landscape_text, landscape_entered_at
        ) values (
          ${row.id}, ${projectId}, ${row.name}, ${row.summary}, ${row.createdAt}, ${row.createdAt},
          ${row.isFinished}, ${row.deletedAt}, ${row.status}, ${row.review},
          ${row.landscapeText}, ${row.enteredAt}
        )`;
      await raw`insert into conversation_chunk (
          id, conversation_id, transcript, raw_transcript, timestamp, created_at
        ) values (
          ${newId()}, ${row.id}, ${row.transcript}, ${row.transcript}, ${row.createdAt}, ${row.createdAt}
        )`;
    };

    await seed({
      id: CANARY.legacy.id,
      createdAt: "2026-11-30T10:01:00Z",
      name: CANARY.legacy.name,
      summary: CANARY.legacy.summary,
      transcript: CANARY.legacy.transcript,
      isFinished: true,
      deletedAt: null,
      status: null,
      review: null,
      landscapeText: null,
      enteredAt: null,
    });
    await seed({
      id: CANARY.pending.id,
      createdAt: "2026-11-30T10:02:00Z",
      name: CANARY.pending.name,
      summary: CANARY.pending.summary,
      transcript: CANARY.pending.transcript,
      isFinished: false,
      deletedAt: null,
      status: "pending",
      review: null,
      landscapeText: CANARY.pending.landscape,
      enteredAt: null,
    });
    await seed({
      id: CANARY.acceptedUnreviewed.id,
      createdAt: "2026-11-30T10:03:00Z",
      name: CANARY.acceptedUnreviewed.name,
      summary: CANARY.acceptedUnreviewed.summary,
      transcript: CANARY.acceptedUnreviewed.transcript,
      isFinished: true,
      deletedAt: null,
      status: "accepted",
      review: null,
      landscapeText: CANARY.acceptedUnreviewed.landscape,
      enteredAt: null,
    });
    await seed({
      id: CANARY.held.id,
      createdAt: "2026-11-30T10:04:00Z",
      name: CANARY.held.name,
      summary: CANARY.held.summary,
      transcript: CANARY.held.transcript,
      isFinished: true,
      deletedAt: null,
      status: "accepted",
      review: "held",
      landscapeText: CANARY.held.landscape,
      enteredAt: null,
    });
    await seed({
      id: CANARY.hostRejected.id,
      createdAt: "2026-11-30T10:05:00Z",
      name: CANARY.hostRejected.name,
      summary: CANARY.hostRejected.summary,
      transcript: CANARY.hostRejected.transcript,
      isFinished: true,
      deletedAt: null,
      status: "accepted",
      review: "host_rejected",
      landscapeText: CANARY.hostRejected.landscape,
      enteredAt: null,
    });
    await seed({
      id: CANARY.rejected.id,
      createdAt: "2026-11-30T10:06:00Z",
      name: CANARY.rejected.name,
      summary: CANARY.rejected.summary,
      transcript: CANARY.rejected.transcript,
      isFinished: true,
      deletedAt: "2026-11-30T10:06:30Z",
      status: "rejected",
      review: null,
      landscapeText: CANARY.rejected.landscape,
      enteredAt: null,
    });
    await seed({
      id: CANARY.entered.id,
      createdAt: "2026-11-30T10:07:00Z",
      name: CANARY.entered.name,
      summary: CANARY.entered.summary,
      transcript: CANARY.entered.transcript,
      isFinished: true,
      deletedAt: null,
      status: "accepted",
      review: "auto_approved",
      landscapeText: CANARY.entered.landscape,
      enteredAt: "2026-11-30T10:07:30Z",
    });

    await raw`insert into conversation_reply (
        id, conversation_id, reply, content_text, type, date_created
      ) values (
        ${newId()}, ${CANARY.entered.id}, ${CANARY.entered.id},
        ${CANARY.entered.reply}, 'assistant_reply', '2026-11-30T10:07:10Z'
      )`;
  });

  afterAll(async () => {
    await raw?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("site 1 & 2: analysis loadTranscripts and countConversationsWithTranscripts", async () => {
    const store = new AnalysisStore(raw);
    const transcripts = await loadTranscripts(store, projectId);
    expect(transcripts.map((t) => t.id)).toEqual([CANARY.legacy.id, CANARY.entered.id]);
    expect(transcripts[0]?.label).toBe(CANARY.legacy.name);
    expect(transcripts[0]?.text).toBe(CANARY.legacy.transcript);
    expect(transcripts[1]?.label).toBe("Conversation 2");
    expect(transcripts[1]?.text).toBe(CANARY.entered.landscape);
    assertNoForbiddenCanaries(JSON.stringify(transcripts));

    const count = await countConversationsWithTranscripts(store, projectId);
    expect(count).toBe(2);
  });

  test("site 3 & 4: popcorn transcripts(), gatherTranscripts(), and waitingConversations()", async () => {
    const store = popcornStore(raw);
    const rawResult = await store.transcripts(projectId);
    expect(rawResult.conversations.map((c) => String(c.id))).toEqual([
      CANARY.legacy.id,
      CANARY.entered.id,
    ]);
    assertNoForbiddenCanaries(JSON.stringify(rawResult));

    const gathered = await gatherTranscripts(store, projectId);
    expect(gathered.map((g) => g.id)).toEqual([CANARY.legacy.id, CANARY.entered.id]);
    expect(gathered[0]?.label).toBe(CANARY.legacy.name);
    expect(gathered[0]?.text).toBe(CANARY.legacy.transcript);
    expect(gathered[1]?.label).toBe("Conversation 2");
    expect(gathered[1]?.text).toBe(CANARY.entered.landscape);
    assertNoForbiddenCanaries(JSON.stringify(gathered));

    const waiting = await store.waitingConversations(projectId);
    expect(waiting.recording).toBe(0);
    expect([...waiting.finished].sort()).toEqual([CANARY.legacy.id, CANARY.entered.id]);
  });

  test("site 5: Explore adjacentConversations and adjacentContent in summary and transcript modes", async () => {
    const store = v1Store(database.db);

    const summaryBlock = await adjacentConversations(store, projectId, focalId, true);
    expect(summaryBlock).toContain(CANARY.legacy.summary);
    expect(summaryBlock).toContain(CANARY.entered.landscape);
    assertNoForbiddenCanaries(summaryBlock);

    const transcriptBlock = await adjacentConversations(store, projectId, focalId, false);
    expect(transcriptBlock).toContain(CANARY.legacy.transcript);
    expect(transcriptBlock).toContain(CANARY.entered.landscape);
    assertNoForbiddenCanaries(transcriptBlock);

    const legacyContent = await store.adjacentContent(CANARY.legacy.id);
    expect(legacyContent.chunks.map((c) => c.transcript)).toEqual([CANARY.legacy.transcript]);

    const enteredContent = await store.adjacentContent(CANARY.entered.id);
    expect(enteredContent.chunks.map((c) => c.transcript)).toEqual([CANARY.entered.landscape]);
    expect(enteredContent.replies).toEqual([]);
    assertNoForbiddenCanaries(JSON.stringify(enteredContent));

    for (const blockedId of [
      CANARY.pending.id,
      CANARY.acceptedUnreviewed.id,
      CANARY.held.id,
      CANARY.hostRejected.id,
      CANARY.rejected.id,
    ]) {
      expect(await store.adjacentContent(blockedId)).toEqual({ chunks: [], replies: [] });
    }
  });

  test("site 6: Canvas gatherConversations, gatherChunks, and executeGatherSpec", async () => {
    const store = canvasStore(raw);
    const convs = await store.gatherConversations(projectId, [], []);
    expect(convs.map((c) => String(c.id))).toEqual([CANARY.entered.id, CANARY.legacy.id]);
    expect(convs[0]?.participant_name).toBeNull();
    expect(convs[1]?.participant_name).toBe(CANARY.legacy.name);
    assertNoForbiddenCanaries(JSON.stringify(convs));

    const legacyChunks = await store.gatherChunks(CANARY.legacy.id, null);
    expect(legacyChunks.map((c) => c.transcript)).toEqual([CANARY.legacy.transcript]);

    const enteredChunks = await store.gatherChunks(CANARY.entered.id, null);
    expect(enteredChunks.map((c) => c.transcript)).toEqual([CANARY.entered.landscape]);
    assertNoForbiddenCanaries(JSON.stringify(enteredChunks));

    expect(await store.gatherChunks(CANARY.entered.id, "2026-11-30T10:08:00Z")).toEqual([]);
    expect(
      (await store.gatherChunks(CANARY.entered.id, "2026-11-30T10:07:00Z")).map(
        (c) => c.transcript,
      ),
    ).toEqual([CANARY.entered.landscape]);

    for (const blockedId of [
      CANARY.pending.id,
      CANARY.acceptedUnreviewed.id,
      CANARY.held.id,
      CANARY.hostRejected.id,
      CANARY.rejected.id,
    ]) {
      expect(await store.gatherChunks(blockedId, null)).toEqual([]);
    }

    const bundle = await executeGatherSpec(
      { store, accessStore: new DrizzleAccessStore(database.db) },
      {
        projectId,
        actingUser: hostDirectusId,
        gatherSpec: {},
        fullHistory: true,
      },
    );
    const gathered = bundle.conversations as Record<string, unknown>[];
    expect(gathered.map((c) => c.id)).toEqual([CANARY.entered.id, CANARY.legacy.id]);
    expect(gathered[0]?.label).toBe("participant");
    expect(gathered[0]?.latest_transcript).toBe(CANARY.entered.landscape);
    expect(gathered[1]?.label).toBe(CANARY.legacy.name);
    expect(gathered[1]?.latest_transcript).toBe(CANARY.legacy.transcript);
    assertNoForbiddenCanaries(JSON.stringify(bundle));
  });

  test("private reads never surface rejected (deleted_at set) canaries", async () => {
    const chats = chatReads(database.db);
    const chatList = await chats.listWithFilters({ projectId, limit: 100 });
    expect(chatList.map((r) => String(r.id))).not.toContain(CANARY.rejected.id);
    expect(await chats.liveConversation(CANARY.rejected.id)).toBeNull();

    const reports = reportsStorage(database.db);
    const reportConvs = await reports.conversationsForReport(projectId);
    expect(reportConvs.map((r) => String(r.id))).not.toContain(CANARY.rejected.id);
    const reportLive = await reports.liveConversations(projectId);
    expect(reportLive.map((r) => String(r.id))).not.toContain(CANARY.rejected.id);

    const search = searchStorage(database.db);
    const who = { appUserId: hostAppUserId, directusUserId: hostDirectusId };
    expect(await search.conversations(CANARY.rejected.summary, 20)).toEqual([]);
    expect(await search.chunks(CANARY.rejected.transcript, 20, who)).toEqual([]);
  });

  test("host-private search still finds gated conversations that are not deleted", async () => {
    const search = searchStorage(database.db);
    const who = { appUserId: hostAppUserId, directusUserId: hostDirectusId };
    for (const c of [CANARY.pending, CANARY.held, CANARY.hostRejected]) {
      const convs = await search.conversations(c.summary, 20);
      expect(convs.map((r) => String(r.id))).toEqual([c.id]);
      const chunks = await search.chunks(c.transcript, 20, who);
      expect(chunks.map((r) => String(r.conversation_id))).toEqual([c.id]);
    }
  });

  test("database check constraints block invalid landscape states and unreviewed entry", async () => {
    // Wrap postgres.js lazy PendingQuery in a native Promise: Bun's expect(p).rejects
    // inspects internal Promise slots without invoking custom .then(), which otherwise hangs.
    const runQuery = async <T>(query: PromiseLike<T>): Promise<T> => await query;

    await expect(
      runQuery(
        raw`insert into conversation (id, project_id, landscape_status)
            values (${newId()}, ${projectId}, 'invalid')`,
      ),
    ).rejects.toThrow();

    await expect(
      runQuery(
        raw`insert into conversation (id, project_id, landscape_review)
            values (${newId()}, ${projectId}, 'invalid')`,
      ),
    ).rejects.toThrow();

    // landscape_entered_at requires accepted + auto_approved|host_approved + non-null landscape_text.
    await expect(
      runQuery(
        raw`insert into conversation (
              id, project_id, landscape_status, landscape_review, landscape_text, landscape_entered_at
            ) values (${newId()}, ${projectId}, 'pending', 'auto_approved', 'text', now())`,
      ),
    ).rejects.toThrow();

    await expect(
      runQuery(
        raw`insert into conversation (
              id, project_id, landscape_status, landscape_review, landscape_text, landscape_entered_at
            ) values (${newId()}, ${projectId}, 'accepted', 'held', 'text', now())`,
      ),
    ).rejects.toThrow();

    await expect(
      runQuery(
        raw`insert into conversation (
              id, project_id, landscape_status, landscape_review, landscape_text, landscape_entered_at
            ) values (${newId()}, ${projectId}, 'accepted', 'auto_approved', null, now())`,
      ),
    ).rejects.toThrow();

    // Valid host_approved entry succeeds.
    const hostApprovedId = newId();
    await raw`insert into conversation (
        id, project_id, landscape_status, landscape_review, landscape_text, landscape_entered_at
      ) values (${hostApprovedId}, ${projectId}, 'accepted', 'host_approved', 'Host approved text', now())`;
    await raw`delete from conversation where id = ${hostApprovedId}`;
  });
});
