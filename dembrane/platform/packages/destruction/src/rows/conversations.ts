import { mentions, mentionsAny, type Sql } from "../sql";
import { removeConversationChats, removeMessageLinks } from "./chats";
import { removeDerived } from "./derived";
import { removeLegacyHistory, removeWorkingState, scrub } from "./scrub";

export interface ConversationRows {
  /** Everything this run destroys, in this batch or another. */
  readonly doomed: readonly string[];
  /** Projects destroyed with them: everything derived goes with the project instead. */
  readonly doomedProjects: readonly string[];
  readonly now: string;
}

/** The conversations and every row made from them. Returns more ids queued work may name. */
export async function removeConversationRows(
  tx: Sql,
  ids: readonly string[],
  o: ConversationRows,
): Promise<string[]> {
  const mine = ids as string[];
  const chunks = (
    await tx<{ id: string }[]>`select id from conversation_chunk
      where conversation_id = any(${mine}::uuid[])`
  ).map((r) => r.id);
  const projects = (
    await tx<{ id: string }[]>`select distinct project_id as id from conversation
      where id = any(${mine}::uuid[]) and project_id <> all(${o.doomedProjects as string[]}::uuid[])`
  ).map((r) => r.id);

  await removeDerived(tx, ids, projects, o.now);
  // A chat of another project may link a conversation that has since moved.
  const chats = await removeConversationChats(tx, ids, projects, o.doomed);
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
  await tx`delete from notification where ref_conversation_id = any(${mine}::uuid[])
    or ${mentionsAny(tx, ["params", "message", "title"], ids)}`;
  await tx`delete from model_response_feedback
    where ${mentionsAny(tx, ["target_id", "context", "response_snapshot", "comment"], ids)}`;
  await tx`delete from agent_memory where ${mentions(tx, "content", ids)}`;
  await tx`delete from agent_insight
    where ${mentionsAny(tx, ["content", "suggested_capability"], ids)}`;
  await tx`delete from usage_insight where ${mentions(tx, "summary", ids)}`;
  await removeWorkingState(tx, ids);
  await removeLegacyHistory(tx, "conversation%", [...mine, ...chunks], ids);
  await scrub(tx, ids);

  // Chunks, transcripts, verified artifacts, tags and retries go with the row (cascade).
  await tx`delete from conversation_chunk where conversation_id = any(${mine}::uuid[])`;
  await tx`delete from conversation where id = any(${mine}::uuid[])`;
  return [...chunks, ...chats];
}
