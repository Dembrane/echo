import { isUuid, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { inRoomSql, schema } from "@dembrane/db";
import type { Translate } from "@dembrane/i18n";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { receiptChanges } from "./flow-model";
import type { PopcornRow } from "./receipt/map";
import { applyUnlock, RECEIPT_KEY, type Receipt, renderReceipt } from "./receipt/model";

const {
  project,
  conversation,
  conversation_chunk,
  conversation_artifact,
  verification_topic,
  verification_topic_translations: translations,
} = schema;

export type ArtifactRow = typeof conversation_artifact.$inferSelect;
export type TopicRow = typeof verification_topic.$inferSelect;
export type TranslationRow = typeof translations.$inferSelect;

/** One approved or pending Popcorn as Report v2 reads it (reportPopcorns). */
export type ReportPopcornRow = PopcornRow & {
  rev: number | null;
  /** "approved" or "pending"; dropped items are never returned. */
  status: string | null;
  landscape_status: string | null;
};

/** WHERE predicates for approved Popcorns from approved receipts, as the portal map reads them. */
const approvedPopcornWhere = (projectId: string) => sql`
  c.project_id = ${projectId} AND a.key = ${RECEIPT_KEY}
  AND a.approved_at IS NOT NULL AND c.deleted_at IS NULL
  AND i->>'block' = 'popcorn' AND i->>'status' = 'approved'`;

/**
 * What a receipt change asks for: the new receipt and, optionally, a conversation title to
 * set, or the title to clear (only while the conversation still holds exactly that title).
 */
export interface ReceiptChange {
  readonly receipt: Receipt;
  readonly title?: string;
  readonly untitle?: string;
}

/**
 * The columns every receipt write sets, from the changed receipt: `seq` + 1, `unlocked_at`
 * once it unlocks, `content` as the approved markdown, `approved_at` kept from the first
 * approval and null again when nothing is approved.
 */
export function sealReceipt(
  next: Receipt,
  approvedAt: string | null,
  now: Date,
  t: Translate,
): { receipt: Receipt; content: string; approved_at: string | null; last_updated_at: string } {
  const receipt = applyUnlock({ ...next, seq: next.seq + 1 }, now);
  const anyApproved = receipt.items.some((i) => i.status === "approved");
  return {
    receipt,
    content: renderReceipt(receipt, t),
    approved_at: anyApproved ? (approvedAt ?? now.toISOString()) : null,
    last_updated_at: now.toISOString(),
  };
}

const receiptWhere = (conversationId: string) =>
  and(
    eq(conversation_artifact.conversation_id, conversationId),
    eq(conversation_artifact.key, RECEIPT_KEY),
  );

/** The verify routes' queries. The Python API read projects and conversations without a deleted filter; callers decide. */
export function verifyStorage(db: Db) {
  return {
    async project(id: string) {
      if (!isUuid(id)) return null;
      const [row] = await db.select().from(project).where(eq(project.id, id)).limit(1);
      return row ?? null;
    },

    /** Global topics plus the project's own, each with its translations in key order. */
    async topics(projectId: string) {
      const rows = await db
        .select()
        .from(verification_topic)
        .where(
          or(isNull(verification_topic.project_id), eq(verification_topic.project_id, projectId)),
        )
        .orderBy(asc(verification_topic.sort), asc(verification_topic.date_created));
      const tr = rows.length
        ? await db
            .select()
            .from(translations)
            .where(
              inArray(
                translations.verification_topic_key,
                rows.map((r) => r.key),
              ),
            )
            .orderBy(asc(translations.id))
        : [];
      return rows.map((t) => ({
        topic: t,
        translations: tr.filter((x) => x.verification_topic_key === t.key),
      }));
    },

    async customTopic(projectId: string, key: string) {
      const [row] = await db
        .select()
        .from(verification_topic)
        .where(and(eq(verification_topic.key, key), eq(verification_topic.project_id, projectId)))
        .limit(1);
      if (!row) return null;
      const tr = await db
        .select()
        .from(translations)
        .where(eq(translations.verification_topic_key, key))
        .orderBy(asc(translations.id));
      return { topic: row, translations: tr };
    },

    async setSelected(projectId: string, list: string | null, now: Date) {
      await db
        .update(project)
        .set({ selected_verification_key_list: list, updated_at: now.toISOString() })
        .where(eq(project.id, projectId));
    },

    async createTopic(
      t: {
        key: string;
        prompt: string;
        icon: string | null;
        projectId: string;
        userId: string | null;
      },
      labels: { languages_code: string; label: string }[],
      now: Date,
    ) {
      await db.insert(verification_topic).values({
        key: t.key,
        prompt: t.prompt,
        icon: t.icon,
        project_id: t.projectId,
        user_created: t.userId,
        date_created: now.toISOString(),
      });
      for (const l of labels)
        await db.insert(translations).values({ ...l, verification_topic_key: t.key });
    },

    async updateTopic(
      key: string,
      fields: { prompt?: string; icon?: string | null },
      labelUpdates: { id: number; label: string }[],
      labelCreates: { languages_code: string; label: string }[],
      userId: string | null,
      now: Date,
    ) {
      await db
        .update(verification_topic)
        .set({ ...fields, date_updated: now.toISOString(), user_updated: userId })
        .where(eq(verification_topic.key, key));
      for (const u of labelUpdates)
        await db.update(translations).set({ label: u.label }).where(eq(translations.id, u.id));
      for (const l of labelCreates)
        await db.insert(translations).values({ ...l, verification_topic_key: key });
    },

    /** The translation rows stay with a null key, as the foreign key's ON DELETE SET NULL left them. */
    async deleteTopic(key: string) {
      await db.delete(verification_topic).where(eq(verification_topic.key, key));
    },

    async conversation(id: string) {
      if (!isUuid(id)) return null;
      const [row] = await db
        .select({ conversation, project })
        .from(conversation)
        .leftJoin(project, eq(project.id, conversation.project_id))
        .where(eq(conversation.id, id))
        .limit(1);
      return row ?? null;
    },

    async artifacts(conversationId: string) {
      return db
        .select()
        .from(conversation_artifact)
        .where(eq(conversation_artifact.conversation_id, conversationId))
        .orderBy(asc(conversation_artifact.date_created), asc(conversation_artifact.id));
    },

    async artifact(id: string) {
      if (!isUuid(id)) return null;
      const [row] = await db
        .select()
        .from(conversation_artifact)
        .where(eq(conversation_artifact.id, id))
        .limit(1);
      return row ?? null;
    },

    async chunks(conversationId: string, timing = false) {
      return db
        .select({
          id: conversation_chunk.id,
          timestamp: conversation_chunk.timestamp,
          transcript: conversation_chunk.transcript,
          path: conversation_chunk.path,
          ...(timing ? { segments: conversation_chunk.segments } : {}),
        })
        .from(conversation_chunk)
        .where(eq(conversation_chunk.conversation_id, conversationId))
        .orderBy(asc(conversation_chunk.timestamp), asc(conversation_chunk.id))
        .limit(1500);
    },

    async createArtifact(a: {
      id: string;
      conversationId: string;
      key: string;
      topicLabel: string | null;
      content: string;
      now: Date;
    }): Promise<ArtifactRow> {
      const [row] = await db
        .insert(conversation_artifact)
        .values({
          id: a.id,
          conversation_id: a.conversationId,
          key: a.key,
          topic_label: a.topicLabel,
          content: a.content,
          read_aloud_stream_url: "",
          date_created: a.now.toISOString(),
        })
        .returning();
      return row as ArtifactRow;
    },

    /** The conversation's receipt row, read without a lock. */
    async receipt(conversationId: string): Promise<ArtifactRow | null> {
      if (!isUuid(conversationId)) return null;
      const [row] = await db
        .select()
        .from(conversation_artifact)
        .where(receiptWhere(conversationId))
        .limit(1);
      return row ?? null;
    },

    /**
     * Creates the receipt row unless the conversation has one; the partial unique index
     * makes a second, concurrent start a no-op. Answers the row that is there afterwards.
     */
    async createReceipt(a: {
      id: string;
      conversationId: string;
      receipt: Receipt;
      now: Date;
    }): Promise<ArtifactRow> {
      const at = a.now.toISOString();
      await db
        .insert(conversation_artifact)
        .values({
          id: a.id,
          conversation_id: a.conversationId,
          key: RECEIPT_KEY,
          topic_label: "Receipt",
          content: "",
          receipt: a.receipt,
          read_aloud_stream_url: "",
          date_created: at,
          last_updated_at: at,
        })
        .onConflictDoNothing();
      const [row] = await db
        .select()
        .from(conversation_artifact)
        .where(receiptWhere(a.conversationId))
        .limit(1);
      if (!row) throw new Error("receipt row missing after insert");
      return row;
    },

    /**
     * The one writer of a receipt. In one transaction: lock the row, run `fn` on its receipt,
     * and write what it returns (sealReceipt), with a conversation title set or cleared
     * when it asks for that. `fn` is synchronous, so no model, budget or limit check runs under the lock. `fn`
     * returning null writes nothing; a throw rolls back. Null when there is no receipt.
     */
    async mutateReceipt(
      conversationId: string,
      fn: (receipt: Receipt) => ReceiptChange | null,
      now: Date,
      t: Translate,
    ): Promise<{ row: ArtifactRow; changed: boolean } | null> {
      if (!isUuid(conversationId)) return null;
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(conversation_artifact)
          .where(receiptWhere(conversationId))
          .limit(1)
          .for("update");
        if (!row?.receipt) return null;
        const change = fn(row.receipt as Receipt);
        if (!change) return { row, changed: false };
        const sealed = sealReceipt(change.receipt, row.approved_at, now, t);
        const changes = receiptChanges(row.receipt as Receipt, sealed.receipt);
        if (changes.length)
          await tx.insert(schema.conversation_flow_event).values(
            changes.map((payload) => ({
              conversation_id: conversationId,
              event_id: newId(),
              occurred_at: now.toISOString(),
              payload,
            })),
          );
        const [written] = await tx
          .update(conversation_artifact)
          .set(sealed)
          .where(eq(conversation_artifact.id, row.id))
          .returning();
        if (change.title !== undefined)
          await tx
            .update(conversation)
            .set({ title: change.title, updated_at: now.toISOString() })
            .where(eq(conversation.id, conversationId));
        else if (change.untitle !== undefined)
          // A title a host typed in the meantime is not the receipt's to clear.
          await tx
            .update(conversation)
            .set({ title: null, updated_at: now.toISOString() })
            .where(
              and(eq(conversation.id, conversationId), eq(conversation.title, change.untitle)),
            );
        return { row: written ?? row, changed: true };
      });
    },

    /**
     * The project's approved Popcorns from approved receipts, in one statement: the caller's
     * first, then the newest decided. Others' only with `others` (cross-pollination) and only
     * from conversations in the landscape room.
     */
    async projectPopcorns(
      projectId: string,
      ownConversationId: string,
      limit: number,
      others: boolean,
    ): Promise<PopcornRow[]> {
      if (!isUuid(projectId) || !isUuid(ownConversationId)) return [];
      const rows = await db.execute<PopcornRow>(sql`
        SELECT c.id::text AS conversation_id,
               to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
               i->>'id' AS popcorn_id, i->>'phrase' AS phrase, i->>'kind' AS kind,
               i->>'quote' AS quote, (i->>'importance_rank')::int AS importance_rank
          FROM conversation_artifact a
          JOIN conversation c ON c.id = a.conversation_id
         CROSS JOIN LATERAL jsonb_array_elements(a.receipt->'items') AS i
         WHERE ${approvedPopcornWhere(projectId)}
           AND (c.id = ${ownConversationId} OR (${others}::boolean AND ${sql.raw(inRoomSql("c"))}))
         ORDER BY (c.id = ${ownConversationId}) DESC, i->>'decided_at' DESC NULLS LAST,
                  c.id, i->>'id'
         LIMIT ${limit}`);
      return [...rows];
    },

    /**
     * The project's Popcorns for Report v2 (architecture 5.1): the portal map's approved items
     * plus pending items from any receipt (a receipt with nothing approved has no approved_at),
     * never dropped ones. Always enforces inRoomSql("c"), includes item rev, status and the
     * conversation's landscape_status (the reader keeps pending items of ungated conversations
     * only), and orders by conversation creation then importance rank.
     */
    async reportPopcorns(projectId: string, limit?: number): Promise<ReportPopcornRow[]> {
      if (!isUuid(projectId)) return [];
      const limitClause = limit !== undefined ? sql`LIMIT ${limit}` : sql``;
      const rows = await db.execute<ReportPopcornRow>(sql`
        SELECT c.id::text AS conversation_id,
               to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
               i->>'id' AS popcorn_id, i->>'phrase' AS phrase, i->>'kind' AS kind,
               i->>'quote' AS quote, (i->>'importance_rank')::int AS importance_rank,
               (i->>'rev')::int AS rev, i->>'status' AS status, c.landscape_status
          FROM conversation_artifact a
          JOIN conversation c ON c.id = a.conversation_id
         CROSS JOIN LATERAL jsonb_array_elements(a.receipt->'items') AS i
         WHERE c.project_id = ${projectId} AND a.key = ${RECEIPT_KEY} AND c.deleted_at IS NULL
           AND i->>'block' = 'popcorn'
           AND ((a.approved_at IS NOT NULL AND i->>'status' = 'approved') OR i->>'status' = 'pending')
           AND ${sql.raw(inRoomSql("c"))}
         ORDER BY c.created_at, c.id, (i->>'importance_rank')::int NULLS LAST, i->>'id'
         ${limitClause}`);
      return [...rows];
    },

    async updateArtifact(id: string, fields: { content?: string; approved_at?: string }) {
      const [row] = await db
        .update(conversation_artifact)
        .set(fields)
        .where(eq(conversation_artifact.id, id))
        .returning();
      return row ?? null;
    },
  };
}

export type VerifyStorage = ReturnType<typeof verifyStorage>;
