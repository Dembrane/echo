import { UnavailableError } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { projectAllows } from "@dembrane/http";
import { type GroupLimits, limitsOf } from "@dembrane/llm";
import {
  CHAT_FIXED_ESTIMATE,
  type ConversationCost,
  contentBudget,
  fitChat,
  forModel,
  summaryCost,
} from "./budget";
import type { ChatDeps } from "./deps";
import type { ChatRow } from "./storage";
import { countMessageTokens, MAX_CHAT_CONTEXT_LENGTH } from "./tokens";

/** The summaries of conversations; a read that fails leaves them out, so a conversation counts whole. */
export async function readSummaries(d: ChatDeps, ids: readonly string[]) {
  try {
    return await d.reads.summaries(ids);
  } catch (err) {
    d.logger.warn({ err }, "summaries unavailable for the context size");
    return new Map<string, string | null>();
  }
}

/** The limits of the model this payer's replies go to; a fake without any is sized as unknown. */
export async function chatLimits(d: ChatDeps): Promise<GroupLimits> {
  const unknown = { model: "", ...limitsOf(""), defaultOutput: undefined };
  try {
    return (await d.models.limits?.("multi_modal_pro")) ?? unknown;
  } catch (err) {
    d.logger.warn({ err }, "model limits unavailable for the context bar");
    return unknown;
  }
}

/** A conversation's transcript: its chunks' text in timestamp order, blank chunks skipped. */
export async function conversationTranscript(d: ChatDeps, conversationId: string) {
  const chunks = await d.reads.transcriptChunks(conversationId);
  return chunks
    .map((c) => c.transcript)
    .filter((t): t is string => Boolean(t))
    .join("\n");
}

/**
 * Token count of one conversation's transcript. The stored column is the durable cache
 * (cleared whenever transcript text changes); a computed count is stored only while the
 * transcript is complete, so a count can never outlive a new chunk.
 */
export async function conversationTokenCount(d: ChatDeps, conversationId: string) {
  const conv = await d.reads.liveConversation(conversationId);
  if (!conv) throw new Error(`conversation ${conversationId} not found`);
  if (typeof conv.token_count === "number") return conv.token_count;
  const count = countMessageTokens("user", await conversationTranscript(d, conversationId));
  await d.reads.persistTokenCount(conversationId, count, d.now());
  return count;
}

/**
 * Counts for many conversations. The stored column is trusted only for live rows of the
 * chat's own project; anything else is counted on the per-conversation path, which
 * re-checks that the caller may read it. Failed ids are left out and callers decide.
 */
export async function conversationTokenCounts(
  d: ChatDeps,
  who: Signed,
  ids: readonly string[],
  projectId: string,
): Promise<Map<string, number>> {
  const out = await d.reads.storedTokenCounts(ids, projectId);
  const rest = ids.filter((id) => !out.has(id));
  // Bounded, as before: a cold select-all must not open hundreds of reads at once.
  for (let i = 0; i < rest.length; i += 10) {
    await Promise.all(
      rest.slice(i, i + 10).map(async (id) => {
        try {
          const conv = await d.reads.liveConversation(id);
          const pid = typeof conv?.project_id === "string" ? conv.project_id : null;
          if (!pid || !(await projectAllows(d.access, who, pid, "conversation:read")))
            throw new Error("not readable");
          out.set(id, await conversationTokenCount(d, id));
        } catch (err) {
          d.logger.warn({ err, conversationId: id }, "token count failed");
        }
      }),
    );
  }
  return out;
}

export interface ChatContext {
  conversations: {
    conversation_id: string;
    conversation_participant_name: string;
    locked: boolean;
    token_usage: number;
  }[];
  messages: { role: "user" | "assistant"; token_usage: number }[];
  conversation_id_list: string[];
  locked_conversation_id_list: string[];
  chat_mode: string | null;
  /**
   * Conversations a reply to this chat would read as summaries, and ones it would leave out,
   * for the model the replies go to; empty when everything fits whole. Their `token_usage`
   * is what they then take.
   */
  summarized_conversation_ids: string[];
  omitted_conversation_ids: string[];
}

/**
 * GET /api/chats/{id}/context: the context bar. A conversation is locked once a message
 * used it; message tokens are counted and stored on first read. `chat` must carry its
 * used conversations.
 */
export async function chatContext(
  d: ChatDeps,
  who: Signed,
  chat: ChatRow,
  limits?: GroupLimits,
): Promise<ChatContext> {
  // Shares of the model's room when the caller knows the model; a reply, which needs only the ids, does not.
  const budget = limits ? contentBudget(limits) : MAX_CHAT_CONTEXT_LENGTH;
  const sized = (counted: number) => (limits ? forModel(counted) : counted) / budget;
  const messages = await d.store.messages(chat.id, { withRelations: true, order: "asc" });
  const locked = new Set<string>();
  let user = 0;
  let assistant = 0;
  const turns: { role: "user" | "assistant"; counted: number }[] = [];
  for (const m of messages) {
    for (const rel of (m.used_conversations as { conversation_id: { id: string } | null }[]) ??
      []) {
      if (rel.conversation_id?.id) locked.add(rel.conversation_id.id);
    }
    const from = m.message_from;
    if (from !== "user" && from !== "assistant") continue;
    let tokens = m.tokens_count as number | null;
    if (tokens === null || tokens === undefined) {
      tokens = countMessageTokens(from, (m.text as string | null) ?? "");
      try {
        await d.store.updateMessage(m.id as string, { tokens_count: tokens }, d.now());
      } catch (err) {
        d.logger.warn({ err, messageId: m.id }, "token count not stored");
      }
    }
    if (from === "user") user += tokens;
    else assistant += tokens;
    turns.push({ role: from, counted: tokens });
  }

  const ctx: ChatContext = {
    conversations: [],
    conversation_id_list: [],
    locked_conversation_id_list: [],
    messages: [
      { role: "user", token_usage: sized(user) },
      { role: "assistant", token_usage: sized(assistant) },
    ],
    chat_mode: chat.chat_mode,
    summarized_conversation_ids: [],
    omitted_conversation_ids: [],
  };

  const meta: [string, string, boolean][] = [];
  for (const link of chat.used_conversations ?? []) {
    const ref = link.conversation_id;
    if (!ref?.id || ref.deleted_at) continue;
    meta.push([ref.id, String(ref.participant_name ?? ""), locked.has(ref.id)]);
  }
  let counts = new Map<string, number>();
  if (meta.length) {
    counts = await conversationTokenCounts(
      d,
      who,
      meta.map(([id]) => id),
      chat.project_id?.id ?? "",
    );
    // Fail closed: a missing count would read as zero and let add-context pass the limit.
    if (meta.some(([id]) => !counts.has(id)))
      throw new UnavailableError("chat.context_size_unavailable");
  }
  for (const [id, name, isLocked] of meta) {
    ctx.conversations.push({
      conversation_id: id,
      conversation_participant_name: name,
      locked: isLocked,
      token_usage: sized(counts.get(id) ?? 0),
    });
    ctx.conversation_id_list.push(id);
    if (isLocked) ctx.locked_conversation_id_list.push(id);
  }
  // What a reply would do with this chat, by the planner that makes it. Overview chats send
  // summaries only and agentic ones read with tools, so nothing is cut there.
  if (limits && meta.length && chat.chat_mode === "deep_dive") {
    const ids = meta.map(([id]) => id);
    const summaries = await readSummaries(d, ids);
    const conversations: ConversationCost[] = ids.map((id) => ({
      full: forModel(counts.get(id) ?? 0),
      summary: summaryCost(summaries.get(id)),
    }));
    const plan = fitChat({
      limits,
      desiredOutput: limits.defaultOutput ?? limits.maxOutput,
      fixed: CHAT_FIXED_ESTIMATE,
      conversations,
      history: turns.map((t) => ({ role: t.role, tokens: forModel(t.counted) })),
    });
    // The bar shows what a reply sends: a conversation read as its summary takes the room of
    // its summary, one left out none, so the bar never runs past full.
    plan?.conversations.forEach((how, i) => {
      const id = ids[i] as string;
      const entry = ctx.conversations.find((c) => c.conversation_id === id);
      if (how === "summary") {
        ctx.summarized_conversation_ids.push(id);
        if (entry) entry.token_usage = (conversations[i]?.summary ?? 0) / budget;
      } else if (how === "omitted") {
        ctx.omitted_conversation_ids.push(id);
        if (entry) entry.token_usage = 0;
      }
    });
  }
  return ctx;
}
