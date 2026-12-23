import { mentions, mentionsAny, type Sql } from "../sql";
import { removeMessageLinks } from "./chats";
import { removeLegacyHistory, removeWorkingState, scrub } from "./scrub";

/**
 * Everything elsewhere that only mentions these conversations or their chunks. Finding a
 * mention reads whole tables, so a run does each of these once for its whole set, each in
 * its own transaction (`step`), and before the rows go: a run that stops is repeated with the
 * chunk ids still there to find.
 */
export async function removeMentions(
  step: (fn: (tx: Sql) => Promise<unknown>) => Promise<unknown>,
  ids: readonly string[],
  chunkIds: readonly string[],
): Promise<void> {
  const mine = ids as string[];
  await step(
    (tx) => tx`delete from notification where ref_conversation_id = any(${mine}::uuid[])
      or ${mentionsAny(tx, ["params", "message", "title"], ids)}`,
  );
  await step(
    (tx) => tx`delete from model_response_feedback
      where ${mentionsAny(tx, ["target_id", "context", "response_snapshot", "comment"], ids)}`,
  );
  await step((tx) => tx`delete from agent_memory where ${mentions(tx, "content", ids)}`);
  await step(
    (tx) => tx`delete from agent_insight
      where ${mentionsAny(tx, ["content", "suggested_capability"], ids)}`,
  );
  await step((tx) => tx`delete from usage_insight where ${mentions(tx, "summary", ids)}`);
  await step((tx) => removeWorkingState(tx, ids));
  await step((tx) => removeLegacyHistory(tx, "conversation%", [...mine, ...chunkIds], ids));
  await step((tx) => scrub(tx, ids));
}

/**
 * The conversations' own rows, found by their ids, so the transaction stays short. What was
 * made from them and what mentions them is handled first. Returns their chunk ids.
 */
export async function removeConversationRows(tx: Sql, ids: readonly string[]): Promise<string[]> {
  const mine = ids as string[];
  const chunks = (
    await tx<{ id: string }[]>`select id from conversation_chunk
      where conversation_id = any(${mine}::uuid[])`
  ).map((r) => r.id);
  await removeMessageLinks(tx, ids);
  const status = tx`select id from processing_status
    where conversation_id = any(${mine}::uuid[])
      or conversation_chunk_id = any(${chunks}::uuid[])`;
  await tx`update processing_status set parent = null where parent in (${status})`;
  await tx`delete from processing_status where id in (${status})`;
  await tx`delete from conversation_reply
    where reply = any(${mine}::uuid[]) or conversation_id = any(${mine})`;
  await tx`delete from conversation_link
    where source_conversation_id = any(${mine}::uuid[])
      or target_conversation_id = any(${mine}::uuid[])`;
  await tx`delete from project_report_notification_participants
    where conversation_id = any(${mine}::uuid[])`;
  // Chunks, transcripts, verified artifacts, tags and retries go with the row (cascade).
  await tx`delete from conversation_chunk where conversation_id = any(${mine}::uuid[])`;
  await tx`delete from conversation where id = any(${mine}::uuid[])`;
  return chunks;
}
