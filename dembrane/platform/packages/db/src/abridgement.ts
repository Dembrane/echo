import { isUuid, lintAbridgement, newId, planAbridgement, selectPassages } from "@dembrane/core";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "./index";
import { conversation_abridgement as a, conversation as c, project as p } from "./schema";

export type AbridgedTranscript = {
  id: string;
  type: "abridged_transcript";
  text: string;
  created_at: string;
};

/** Callers authorize the conversation first. A report's narrower source rules
 * apply before looking up an existing selection, including in multi-project reports. */
export async function readAbridgementSource(
  db: Db,
  conversationId: string,
  projectIds: readonly string[],
  purpose: "report" | "host",
) {
  if (!isUuid(conversationId) || !projectIds.length || !projectIds.every(isUuid)) return null;
  const [row] = await db
    .select({
      id: c.id,
      projectId: c.project_id,
      transcript: sql<string | null>`coalesce(
      (select nullif(btrim(r.text),'') from conversation_record_transcript r where r.conversation_id = ${c.id}),
      (select string_agg(btrim(k.transcript), E'\\n' order by k.timestamp nulls last, k.id)
       from conversation_chunk k where k.conversation_id = ${c.id} and nullif(btrim(k.transcript),'') is not null)
    )`,
      saved: a,
    })
    .from(c)
    .innerJoin(p, eq(p.id, c.project_id))
    .leftJoin(a, eq(a.conversation_id, c.id))
    .where(
      and(
        eq(c.id, conversationId),
        inArray(c.project_id, [...projectIds]),
        isNull(c.deleted_at),
        isNull(p.deleted_at),
        purpose === "report"
          ? and(
              isNull(c.landscape_status),
              sql`${p.anonymize_transcripts} is not true`,
              sql`${c.is_anonymized} is not true`,
            )
          : undefined,
      ),
    );
  if (!row?.transcript?.trim()) return null;
  const transcript = row.transcript.trim();
  const plan = planAbridgement(transcript);
  const { saved } = row;
  let outcome: AbridgedTranscript | null = null;
  if (saved && saved.source_key === plan.key) {
    const { text } = selectPassages(plan, saved.passages);
    if (lintAbridgement(transcript, text))
      outcome = { id: saved.id, type: "abridged_transcript", text, created_at: saved.created_at };
  }
  return {
    id: row.id,
    projectId: row.projectId,
    purpose,
    transcript,
    plan,
    outcome,
    previousId: saved?.id ?? null,
  };
}
export type AbridgementSource = NonNullable<Awaited<ReturnType<typeof readAbridgementSource>>>;

/** Persist indices only. The first valid selection wins for an unchanged recording.
 * A late answer must never be shown against a different transcript. */
export async function saveAbridgement(
  db: Db,
  source: AbridgementSource,
  ids: readonly number[],
): Promise<AbridgedTranscript | null> {
  const { text, passages } = selectPassages(source.plan, ids);
  if (!lintAbridgement(source.transcript, text)) return null;
  const latest = await readAbridgementSource(db, source.id, [source.projectId], source.purpose);
  if (!latest || latest.plan.key !== source.plan.key) return null;
  if (latest.outcome) return latest.outcome;
  const record = {
    id: newId(),
    conversation_id: source.id,
    source_key: source.plan.key,
    passages,
    created_at: new Date().toISOString(),
  };
  const [result] = await db
    .insert(a)
    .values(record)
    .onConflictDoUpdate({
      target: a.conversation_id,
      set: record,
      setWhere: sql`${a.id} = ${latest.previousId}::uuid and ${a.source_key} <> ${source.plan.key}`,
    })
    .returning({ id: a.id });
  if (!result) {
    const current = await readAbridgementSource(db, source.id, [source.projectId], source.purpose);
    return current?.plan.key === source.plan.key ? current.outcome : null;
  }
  return { id: result.id, type: "abridged_transcript", text, created_at: record.created_at };
}
