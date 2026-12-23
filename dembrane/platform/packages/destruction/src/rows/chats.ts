import { mentions, mentionsAny, type Sql } from "../sql";
import { hasLegacyRequests, removeLooseRecords, scrub } from "./scrub";

/** The two junctions a message's conversations are kept in. */
const MESSAGE_LINKS = [
  "project_chat_message_conversation",
  "project_chat_message_conversation_1",
] as const;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Deletes chats with everything said in them. Returns the ids queued work may name. */
export async function removeChats(tx: Sql, chatIds: readonly string[]): Promise<string[]> {
  if (!chatIds.length) return [];
  const chats = chatIds as string[];
  const messages = (
    await tx<{ id: string }[]>`select id from project_chat_message
      where project_chat_id = any(${chats}::uuid[])`
  ).map((r) => r.id);
  const runs = (
    await tx<{ id: string }[]>`select id from project_agentic_run
      where project_chat_id = any(${chats}::uuid[])`
  ).map((r) => r.id);
  for (const link of MESSAGE_LINKS)
    await tx`delete from ${tx(link)} where project_chat_message_id = any(${messages}::uuid[])`;
  await tx`delete from project_agentic_run where id = any(${runs}::uuid[])`;
  await tx`delete from notification where ref_chat_id = any(${chats}::uuid[])`;
  await tx`delete from model_response_feedback
    where target_id = any(${[...chats, ...messages]}::text[])`;
  await removeLooseRecords(tx, "chat", chats);
  // Dembrane's own correspondence stays; it only stops pointing at a message that is gone.
  const legacy = (await hasLegacyRequests(tx)) ? ["support_request"] : [];
  for (const table of [...legacy, "usage_insight"])
    await tx`update ${tx(table)} set message_id = null
      where message_id = any(${messages}::text[])`;
  await tx`delete from project_chat where id = any(${chats}::uuid[])`;
  await scrub(tx, [...chats, ...runs]);
  return [...chats, ...messages, ...runs];
}

export interface ChatPlan {
  /** Chats made from the destroyed conversations alone. */
  readonly destroyed: readonly string[];
  /** Chats that also drew on others, and lose what names a destroyed one. */
  readonly changed: readonly string[];
  /** Which of the conversations each chat drew on. */
  readonly from: ReadonlyMap<string, readonly string[]>;
}

/**
 * Chats that drew on these conversations; reads only. A chat that drew on nothing else is
 * made from them and goes. One that also drew on others stays, without the links, the
 * messages and the assistant steps that name a destroyed conversation. `doomed` is
 * everything this run destroys, none of which keeps a chat.
 */
export async function planConversationChats(
  tx: Sql,
  ids: readonly string[],
  projectIds: readonly string[],
  doomed: readonly string[],
): Promise<ChatPlan> {
  const mine = ids as string[];
  const projects = projectIds as string[];
  const links = tx`(select project_chat_message_id, conversation_id
      from project_chat_message_conversation
    union all select project_chat_message_id, conversation_id
      from project_chat_message_conversation_1)`;
  const found = await tx<{ id: string }[]>`
    select project_chat_id as id from project_chat_conversation
      where conversation_id = any(${mine}::uuid[])
    union
    select m.project_chat_id from project_chat_message m
      join ${links} j on j.project_chat_message_id = m.id
      where j.conversation_id = any(${mine}::uuid[])
    union
    select m.project_chat_id from project_chat_message m
      join project_chat c on c.id = m.project_chat_id
      where c.project_id = any(${projects}::uuid[]) and ${mentions(tx, "m.text", ids)}
    union
    select r.project_chat_id from project_agentic_run r
      where r.project_id = any(${projects}::uuid[]) and ${mentions(tx, "r.latest_output", ids)}
    union
    select r.project_chat_id from project_agentic_run r
      join project_agentic_run_event e on e.project_agentic_run_id = r.id
      where r.project_id = any(${projects}::uuid[]) and ${mentions(tx, "e.payload", ids)}`;
  const candidates = found.map((r) => r.id).filter(Boolean);
  if (!candidates.length) return { destroyed: [], changed: [], from: new Map() };
  const refs = await tx<{ chat: string; conversation: string; doomed: boolean }[]>`
    with said(chat, words) as (
      select project_chat_id, text from project_chat_message
        where project_chat_id = any(${candidates}::uuid[])
      union all
      select r.project_chat_id, e.payload::text from project_agentic_run r
        join project_agentic_run_event e on e.project_agentic_run_id = r.id
        where r.project_chat_id = any(${candidates}::uuid[])
      union all
      select project_chat_id, latest_output from project_agentic_run
        where project_chat_id = any(${candidates}::uuid[])
    ),
    refs(chat, conversation) as (
      select project_chat_id, conversation_id::text from project_chat_conversation
        where project_chat_id = any(${candidates}::uuid[])
      union all
      select m.project_chat_id, j.conversation_id::text from project_chat_message m
        join ${links} j on j.project_chat_message_id = m.id
        where m.project_chat_id = any(${candidates}::uuid[])
      union all
      select said.chat, found[1] from said,
        regexp_matches(said.words, ${UUID}, 'g') as found
    )
    select distinct refs.chat, refs.conversation,
      o.id = any(${doomed as string[]}::uuid[]) as doomed
    from refs join conversation o on o.id::text = refs.conversation`;
  const kept = new Set(refs.filter((r) => !r.doomed).map((r) => r.chat));
  const asked = new Set(ids);
  const from = new Map<string, string[]>();
  for (const r of refs)
    if (asked.has(r.conversation)) from.set(r.chat, [...(from.get(r.chat) ?? []), r.conversation]);
  return {
    destroyed: candidates.filter((c) => !kept.has(c)),
    changed: [...kept],
    from,
  };
}

/** Carries a chat plan out. Returns the ids queued work may name. */
export async function removeConversationChats(
  tx: Sql,
  plan: ChatPlan,
  ids: readonly string[],
  projectIds: readonly string[],
): Promise<string[]> {
  if (!plan.destroyed.length && !plan.changed.length) return [];
  const projects = projectIds as string[];
  const gone = await removeChats(tx, plan.destroyed);
  const stay = plan.changed as string[];
  if (stay.length) {
    const messages = (
      await tx<{ id: string }[]>`select id from project_chat_message
        where project_chat_id = any(${stay}::uuid[]) and ${mentions(tx, "text", ids)}`
    ).map((r) => r.id);
    for (const link of MESSAGE_LINKS)
      await tx`delete from ${tx(link)} where project_chat_message_id = any(${messages}::uuid[])`;
    await tx`delete from model_response_feedback where target_id = any(${messages}::text[])`;
    await tx`delete from project_chat_message where id = any(${messages}::uuid[])`;
    gone.push(...messages);
  }
  await tx`delete from project_agentic_run_event
    where project_agentic_run_id in
        (select id from project_agentic_run where project_id = any(${projects}::uuid[]))
      and ${mentions(tx, "payload", ids)}`;
  await tx`update project_agentic_run set latest_output = null, latest_error = null
    where project_id = any(${projects}::uuid[])
      and ${mentionsAny(tx, ["latest_output", "latest_error"], ids)}`;
  return gone;
}

export async function removeMessageLinks(tx: Sql, conversationIds: readonly string[]) {
  for (const link of MESSAGE_LINKS)
    await tx`delete from ${tx(link)}
      where conversation_id = any(${conversationIds as string[]}::uuid[])`;
}
