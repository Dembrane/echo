import { newId } from "@dembrane/core";
import { type Db, inRoomSql, schema, usesAcceptedText } from "@dembrane/db";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { answerClips, readQuestionWindows } from "../question-answers";
import { isUuid } from "../storage";

const {
  conversation,
  conversation_chunk,
  conversation_artifact,
  conversation_project_tag,
  conversation_record_transcript,
  conversation_reply,
  project,
  project_tag,
  project_report_notification_participants,
} = schema;

/** True when the conversation's receipt title item is approved. */
const verifiedTitle = (conversationId: string) =>
  sql`exists (select 1 from conversation_artifact a
    where a.conversation_id = ${conversationId} and a.key = 'receipt'
      and a.receipt @> '{"items":[{"id":"title","status":"approved"}]}'::jsonb)`;

export interface ExploreAnswer {
  text: string;
  fallback?: true;
}

/** The queries behind the v1 conversation routes, in the Directus queries' shapes and limits. */
export function v1Store(db: Db) {
  return {
    /**
     * get_chunk_counts read its chunks without a limit, so Directus applied its default of
     * 100 rows; a conversation with more chunks counts only the first hundred by key.
     */
    async chunkStates(conversationId: string) {
      if (!isUuid(conversationId)) return [];
      return db
        .select({
          id: conversation_chunk.id,
          error: conversation_chunk.error,
          transcript: conversation_chunk.transcript,
        })
        .from(conversation_chunk)
        .where(eq(conversation_chunk.conversation_id, conversationId))
        .orderBy(asc(conversation_chunk.id))
        .limit(100);
    },

    /**
     * The transcript route's chunks: by timestamp, at most 1500. A conversation with a
     * final transcript answers it as one piece instead: summaries, token counts and the
     * route then read the record, not the 30 second preview.
     */
    async transcriptChunks(conversationId: string) {
      if (!isUuid(conversationId)) return [];
      const [record] = await db
        .select({ text: conversation_record_transcript.text })
        .from(conversation_record_transcript)
        .where(eq(conversation_record_transcript.conversation_id, conversationId))
        .limit(1);
      if (record) return [{ id: conversationId, transcript: record.text, error: null }];
      return db
        .select({
          id: conversation_chunk.id,
          transcript: conversation_chunk.transcript,
          error: conversation_chunk.error,
        })
        .from(conversation_chunk)
        .where(eq(conversation_chunk.conversation_id, conversationId))
        .orderBy(asc(conversation_chunk.timestamp), asc(conversation_chunk.id))
        .limit(1500);
    },

    /** Subscriber emails captured in this conversation, by key, at most 1000. */
    async emails(conversationId: string): Promise<string[]> {
      if (!isUuid(conversationId)) return [];
      const rows = await db
        .select({ email: project_report_notification_participants.email })
        .from(project_report_notification_participants)
        .where(eq(project_report_notification_participants.conversation_id, conversationId))
        .orderBy(asc(project_report_notification_participants.id))
        .limit(1000);
      return rows.map((r) => r.email).filter((e): e is string => Boolean(e));
    },

    async conversation(id: string) {
      if (!isUuid(id)) return null;
      const [row] = await db.select().from(conversation).where(eq(conversation.id, id)).limit(1);
      return row ?? null;
    },

    /** Any project row by id, soft-deleted or not (a Directus field expansion). */
    async projectAny(id: string) {
      if (!isUuid(id)) return null;
      const [row] = await db.select().from(project).where(eq(project.id, id)).limit(1);
      return row ?? null;
    },

    async liveProject(id: string) {
      if (!isUuid(id)) return null;
      const [row] = await db
        .select()
        .from(project)
        .where(and(eq(project.id, id), isNull(project.deleted_at)))
        .limit(1);
      return row ?? null;
    },

    /** get_verified_artifacts: the three most recently approved, as {id, key, content}. */
    async verifiedArtifacts(conversationId: string, limit = 3) {
      return db
        .select({
          id: conversation_artifact.id,
          key: conversation_artifact.key,
          content: conversation_artifact.content,
        })
        .from(conversation_artifact)
        .where(
          and(
            eq(conversation_artifact.conversation_id, conversationId),
            isNotNull(conversation_artifact.approved_at),
          ),
        )
        .orderBy(desc(conversation_artifact.approved_at))
        .limit(limit);
    },

    /** Titles of the project's latest conversations, for style matching. */
    async recentTitles(projectId: string, limit = 10): Promise<string[]> {
      const rows = await db
        .select({ title: conversation.title })
        .from(conversation)
        .where(
          and(
            eq(conversation.project_id, projectId),
            isNotNull(conversation.title),
            isNull(conversation.deleted_at),
          ),
        )
        .orderBy(desc(conversation.created_at))
        .limit(limit);
      return rows.map((r) => r.title).filter((t): t is string => Boolean(t));
    },

    /** The project's tag vocabulary by sort (Directus puts null sorts first). */
    async projectTags(projectId: string) {
      return db
        .select({ id: project_tag.id, text: project_tag.text, sort: project_tag.sort })
        .from(project_tag)
        .where(eq(project_tag.project_id, projectId))
        .orderBy(sql`${project_tag.sort} asc nulls first`, asc(project_tag.id));
    },

    async currentTagIds(conversationId: string): Promise<Set<string>> {
      const rows = await db
        .select({ tag: conversation_project_tag.project_tag_id })
        .from(conversation_project_tag)
        .where(eq(conversation_project_tag.conversation_id, conversationId));
      return new Set(rows.map((r) => r.tag).filter((t): t is string => Boolean(t)));
    },

    async addTag(conversationId: string, tagId: string) {
      await db
        .insert(conversation_project_tag)
        .values({ conversation_id: conversationId, project_tag_id: tagId });
    },

    /** A Directus item update: the fields plus the date-updated stamp. */
    /** Whether the conversation's receipt has an approved title (spec 3.12). */
    async hasVerifiedTitle(conversationId: string): Promise<boolean> {
      const rows = await db.execute<{ verified: boolean }>(
        sql`select ${verifiedTitle(conversationId)} as verified`,
      );
      return Boolean(rows[0]?.verified);
    },

    /**
     * Writes an AI title unless the participant verified one, which they can do while the
     * summariser runs. Returns whether it wrote.
     */
    async setGeneratedTitle(conversationId: string, title: string, now: Date): Promise<boolean> {
      return db.transaction(async (tx) => {
        // Waits for a receipt write in flight, so the check below reads its committed title.
        await tx.execute(sql`select 1 from conversation_artifact
          where conversation_id = ${conversationId} and key = 'receipt' for share`);
        const rows = await tx
          .update(conversation)
          .set({ title, updated_at: now.toISOString() })
          .where(
            and(eq(conversation.id, conversationId), sql`not ${verifiedTitle(conversationId)}`),
          )
          .returning({ id: conversation.id });
        return rows.length > 0;
      });
    },

    async updateConversation(
      id: string,
      data: Partial<typeof conversation.$inferInsert>,
      now: Date,
    ) {
      await db
        .update(conversation)
        .set({ ...data, updated_at: now.toISOString() })
        .where(eq(conversation.id, id));
    },

    /** Read the newest material even on long recordings. The v1 writer uses conversation_id.
     * Only fall back to the legacy relation when that key is absent. */
    async replyContext(conversationId: string) {
      const [chunks, replies, tags] = await Promise.all([
        db
          .select({
            id: conversation_chunk.id,
            timestamp: conversation_chunk.timestamp,
            transcript: conversation_chunk.transcript,
            path: conversation_chunk.path,
          })
          .from(conversation_chunk)
          .where(eq(conversation_chunk.conversation_id, conversationId))
          .orderBy(desc(conversation_chunk.timestamp), desc(conversation_chunk.id))
          .limit(500),
        db
          .select({
            id: conversation_reply.id,
            date_created: conversation_reply.date_created,
            content_text: conversation_reply.content_text,
          })
          .from(conversation_reply)
          .where(
            or(
              and(
                eq(conversation_reply.conversation_id, conversationId),
                inArray(conversation_reply.type, ["assistant_reply", "fallback_question"]),
              ),
              and(
                isNull(conversation_reply.conversation_id),
                eq(conversation_reply.reply, conversationId),
              ),
            ),
          )
          .orderBy(desc(conversation_reply.date_created), desc(conversation_reply.id))
          .limit(8),
        this.tagTexts([conversationId]),
      ]);
      return {
        chunks: chunks.reverse(),
        replies: replies.reverse(),
        tags: tags.get(conversationId) ?? [],
      };
    },

    /** Tag texts per conversation, as `tags.project_tag_id.text` expanded them. */
    async tagTexts(conversationIds: readonly string[]): Promise<Map<string, (string | null)[]>> {
      const out = new Map<string, (string | null)[]>();
      if (!conversationIds.length) return out;
      const rows = await db
        .select({ cid: conversation_project_tag.conversation_id, text: project_tag.text })
        .from(conversation_project_tag)
        .innerJoin(project_tag, eq(project_tag.id, conversation_project_tag.project_tag_id))
        .where(inArray(conversation_project_tag.conversation_id, [...conversationIds]))
        .orderBy(asc(conversation_project_tag.id));
      for (const r of rows) {
        if (!r.cid) continue;
        out.set(r.cid, [...(out.get(r.cid) ?? []), r.text]);
      }
      return out;
    },

    /**
     * The other conversations of the project, as the reply prompt reads them. The query
     * had no limit or sort, so Directus returned its default 100 by key.
     */
    async adjacent(projectId: string, excludeId: string) {
      return db
        .select({
          id: conversation.id,
          summary: sql<
            string | null
          >`CASE WHEN ${conversation.landscape_status} IS NULL THEN ${conversation.summary} ELSE ${conversation.landscape_text} END`,
          landscape_status: conversation.landscape_status,
          landscape_text: conversation.landscape_text,
        })
        .from(conversation)
        .where(
          and(
            eq(conversation.project_id, projectId),
            ne(conversation.id, excludeId),
            isNull(conversation.deleted_at),
            sql.raw(inRoomSql("conversation")),
          ),
        )
        .orderBy(asc(conversation.id))
        .limit(100);
    },

    /** Only recent speech from eligible adjacent conversations. */
    async adjacentContent(conversationId: string) {
      const [conv] = await db
        .select({
          created_at: conversation.created_at,
          landscape_status: conversation.landscape_status,
          landscape_text: conversation.landscape_text,
        })
        .from(conversation)
        .where(
          and(
            eq(conversation.id, conversationId),
            isNull(conversation.deleted_at),
            sql.raw(inRoomSql("conversation")),
          ),
        )
        .limit(1);
      if (!conv) return { chunks: [], replies: [] };
      if (usesAcceptedText(conv)) {
        const text = conv.landscape_text?.trim() ? conv.landscape_text : null;
        return {
          chunks: text !== null ? [{ timestamp: conv.created_at, transcript: text }] : [],
          replies: [],
        };
      }
      // A question generated for another group is not evidence of what they said.
      const chunks = await db
        .select({
          timestamp: conversation_chunk.timestamp,
          transcript: conversation_chunk.transcript,
        })
        .from(conversation_chunk)
        .where(eq(conversation_chunk.conversation_id, conversationId))
        .orderBy(desc(conversation_chunk.timestamp), desc(conversation_chunk.id))
        .limit(12);
      return {
        chunks: answerClips(chunks, await readQuestionWindows(db, conversationId)),
        replies: [],
      };
    },

    // Independent of the bounded prompt history, which may have dropped earlier rounds.
    async firstExploreReplyAt(conversationId: string, cardId: string) {
      const [row] = await db
        .select({ at: conversation_reply.date_created })
        .from(conversation_reply)
        .where(
          and(
            eq(conversation_reply.conversation_id, conversationId),
            eq(conversation_reply.explore_card_id, cardId),
            eq(conversation_reply.explore_round, 1),
          ),
        );
      return row?.at ?? null;
    },
    async replyAt(
      conversationId: string,
      cardId: string,
      round: number,
    ): Promise<ExploreAnswer | null> {
      const [row] = await db
        .select({ content: conversation_reply.content_text, type: conversation_reply.type })
        .from(conversation_reply)
        .where(
          and(
            eq(conversation_reply.conversation_id, conversationId),
            eq(conversation_reply.explore_card_id, cardId),
            eq(conversation_reply.explore_round, round),
            inArray(conversation_reply.type, ["assistant_reply", "fallback_question"]),
          ),
        );
      if (!row?.content) return null;
      return { text: row.content, ...(row.type === "fallback_question" && { fallback: true }) };
    },

    async storeReply(
      conversationId: string,
      answer: ExploreAnswer,
      now: Date,
      slot?: { id: string; round: number },
    ) {
      const [saved] = await db
        .insert(conversation_reply)
        .values({
          explore_card_id: slot?.id,
          explore_round: slot?.round,
          id: newId(),
          conversation_id: conversationId,
          content_text: answer.text,
          type: answer.fallback ? "fallback_question" : "assistant_reply",
          date_created: now.toISOString(),
        })
        .onConflictDoNothing()
        .returning({ id: conversation_reply.id });
      if (saved) return answer;
      // Concurrent retries for the same round must show the winning question.
      const existing = slot && (await this.replyAt(conversationId, slot.id, slot.round));
      if (!existing) throw new Error("Could not save Explore question");
      return existing;
    },
  };
}

export type V1Store = ReturnType<typeof v1Store>;
