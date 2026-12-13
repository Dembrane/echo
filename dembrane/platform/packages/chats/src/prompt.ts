import { contextForPrompt } from "@dembrane/core";
import {
  estimateTokens,
  type GroupLimits,
  MESSAGE_OVERHEAD,
  PROMPT_OVERHEAD,
  utf8Bytes,
} from "@dembrane/llm";
import { type ContextNote, type ConversationCost, type FitPlan, fitChat, noteOf } from "./budget";
import { conversationTranscript } from "./context";
import type { ChatDeps } from "./deps";
import { pyFloat, renderPrompt } from "./prompts/render";
import type { Row } from "./storage";
import { ensureConversationSummaries } from "./summaries";
import { countMessageTokens, MAX_CHAT_CONTEXT_LENGTH } from "./tokens";

const tagText = (conv: Row) =>
  ((conv.tags as { project_tag_id: { text: string | null } | null }[] | undefined) ?? [])
    .map((t) => t.project_tag_id?.text)
    .filter(Boolean)
    .join(", ");

const withContent = (convs: Row[]) => convs.filter((c) => Number(c.chunks_count ?? 0) > 0);

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** What a reply's conversations and instructions are made of, before any of it is cut. */
interface ChatSource {
  readonly overview: boolean;
  readonly language: string;
  readonly instructions: string;
  readonly project: string;
  /** The conversations as the template takes them, with the id each came from. */
  readonly entries: readonly { readonly id: string; readonly data: Record<string, unknown> }[];
}

/**
 * The parts of a non-agentic reply's system messages (create_system_messages_for_chat):
 * instructions, the project, and the conversations. Overview mode uses every conversation's
 * summary (generated when missing) up to 70% of MAX_CHAT_CONTEXT_LENGTH; deep dive uses the
 * full transcripts and approved artifacts of the attached conversations.
 */
async function chatSource(
  d: ChatDeps,
  lockedIds: readonly string[],
  language: string,
  projectId: string,
  chatMode: string | null,
): Promise<ChatSource> {
  const overview = chatMode === "overview";
  let conversations: Row[];
  if (overview) {
    conversations = withContent(await d.reads.overviewConversations(projectId));
    if (conversations.length) {
      await ensureConversationSummaries(
        d,
        conversations.map((c) => c.id as string),
      );
      conversations = withContent(await d.reads.overviewConversations(projectId));
    }
  } else {
    conversations = await d.reads.listByIds(lockedIds);
  }

  const artifacts = new Map<string, Row[]>();
  if (!overview && conversations.length) {
    try {
      for (const a of await d.reads.approvedArtifacts(conversations.map((c) => c.id as string))) {
        const cid = a.conversation_id as string;
        artifacts.set(cid, [...(artifacts.get(cid) ?? []), a]);
      }
    } catch (err) {
      d.logger.warn({ err }, "artifacts for chat context unavailable");
    }
  }

  const project = await d.reads.project(projectId);
  if (!project) throw new Error(`Invalid project id: ${projectId}`);
  const parts: string[] = [];
  if (project.name) parts.push(`name: ${project.name}`);
  if (project.language) parts.push(`language: ${project.language}`);
  const context = contextForPrompt(project.context);
  if (context) parts.push(`context: ${context}`);
  if (project.default_conversation_transcript_prompt)
    parts.push(`hotwords (important terms): ${project.default_conversation_transcript_prompt}`);
  if (project.default_conversation_title)
    parts.push(`default conversation title: ${project.default_conversation_title}`);
  if (project.default_conversation_description)
    parts.push(`default conversation description: ${project.default_conversation_description}`);

  const entries: { id: string; data: Record<string, unknown> }[] = [];
  let summaryTokens = 0;
  const maxSummaryTokens = Math.floor(MAX_CHAT_CONTEXT_LENGTH * 0.7);
  for (const conv of conversations) {
    const id = conv.id as string;
    if (overview) {
      const content = (conv.summary as string | null) ?? "";
      if (!content.trim()) continue;
      const tokens = countMessageTokens("user", content);
      if (summaryTokens + tokens > maxSummaryTokens) break;
      summaryTokens += tokens;
      entries.push({
        id,
        data: {
          name: conv.participant_name,
          tags: tagText(conv),
          created_at: conv.created_at,
          duration: pyFloat(conv.duration as number | null),
          summary: content,
          artifacts: [],
        },
      });
    } else {
      entries.push({
        id,
        data: {
          name: conv.participant_name,
          tags: tagText(conv),
          created_at: conv.created_at,
          duration: pyFloat(conv.duration as number | null),
          transcript: await conversationTranscript(d, id),
          artifacts: artifacts.get(id) ?? [],
        },
      });
    }
  }

  return {
    overview,
    language,
    instructions: renderPrompt("system_chat", language, { is_overview_mode: overview }),
    project: renderPrompt("context_project", language, { project_context: parts.join("\n") }),
    entries,
  };
}

const renderConversations = (
  src: ChatSource,
  conversations: readonly Record<string, unknown>[],
  hasSummaries = false,
) =>
  renderPrompt("context_conversations", src.language, {
    conversations,
    is_overview_mode: src.overview,
    // Deep dive with some conversations cut to summaries tells the model it lacks their words.
    ...(hasSummaries && !src.overview && { has_summaries: true }),
  });

/**
 * A prompt's input tokens as the model guard estimates them (estimatePrompt in @dembrane/llm),
 * for the model whose `tokenRatio` is given.
 */
export const promptTokens = (messages: readonly ChatMessage[], ratio = 1) =>
  messages.reduce(
    (n, m) => n + MESSAGE_OVERHEAD + estimateTokens(m.content, ratio),
    PROMPT_OVERHEAD,
  );

/** An upper bound on the same that needs no tokenizer: no text has more tokens than bytes. */
const promptBytes = (messages: readonly ChatMessage[]) =>
  messages.reduce((n, m) => n + MESSAGE_OVERHEAD + utf8Bytes(m.content), PROMPT_OVERHEAD);

export interface ChatPrompt {
  readonly messages: ChatMessage[];
  /** Answer tokens to ask for; undefined leaves the call as it always was. */
  readonly maxOutputTokens: number | undefined;
  /** Set when the reply was sent with less than the whole chat; the host is told. */
  readonly note: ContextNote | null;
}

/** How often the plan is redone when the rendered prompt came out larger than its parts. */
const REFITS = 6;

/**
 * The messages of a non-agentic reply, sized for the model that answers it. A chat that fits
 * is sent exactly as before, byte for byte. One that does not is cut by `fitChat`: a shorter
 * answer first, then the longest transcripts as summaries, then the oldest messages. `history`
 * is the user and assistant turns, oldest first, ending with the host's new message.
 */
export async function buildChatPrompt(
  d: ChatDeps,
  args: {
    lockedIds: readonly string[];
    language: string;
    projectId: string;
    chatMode: string | null;
    history: readonly ChatMessage[];
    limits: GroupLimits;
  },
): Promise<ChatPrompt> {
  const { history, limits } = args;
  // Every estimate here is the model's own, as its guard makes it: a plan that fits by these
  // is not refused by the guard, and the guard still keeps the window.
  const tokens = (text: string) => estimateTokens(text, limits.tokenRatio);
  const src = await chatSource(d, args.lockedIds, args.language, args.projectId, args.chatMode);
  const system = (conversations: string): ChatMessage[] => [
    { role: "system", content: src.instructions },
    { role: "system", content: src.project },
    { role: "system", content: conversations },
  ];
  const whole = [
    ...system(
      renderConversations(
        src,
        src.entries.map((e) => e.data),
      ),
    ),
    ...history,
  ];
  const desired = limits.defaultOutput ?? limits.maxOutput;
  const fitsWith = (input: number, output: number) =>
    input <= limits.maxInput && input + output <= limits.maxTotal;
  // Most chats: their bytes alone prove they fit, and nothing is tokenized.
  if (fitsWith(promptBytes(whole), desired))
    return { messages: whole, maxOutputTokens: undefined, note: null };
  const wholeTokens = promptTokens(whole, limits.tokenRatio);
  if (fitsWith(wholeTokens, desired))
    return { messages: whole, maxOutputTokens: undefined, note: null };

  const last = history[history.length - 1];
  const earlier = history.slice(0, -1);
  const fixed =
    PROMPT_OVERHEAD +
    3 * MESSAGE_OVERHEAD +
    tokens(src.instructions) +
    tokens(src.project) +
    tokens(renderConversations(src, [])) +
    (last ? MESSAGE_OVERHEAD + tokens(last.content) : 0);

  // A transcript may be read as its summary; overview already sends summaries only.
  let summaries = new Map<string, string | null>();
  if (!src.overview && src.entries.length) {
    const ids = src.entries.map((e) => e.id);
    summaries = await d.reads.summaries(ids);
    const missing = ids.filter((id) => !String(summaries.get(id) ?? "").trim());
    if (missing.length) {
      const size = (id: string) =>
        utf8Bytes(String(src.entries.find((e) => e.id === id)?.data.transcript ?? ""));
      await ensureConversationSummaries(
        d,
        missing.sort((a, b) => size(b) - size(a)),
      );
      summaries = await d.reads.summaries(ids);
    }
  }
  const asSummary = (e: ChatSource["entries"][number]) => {
    const summary = String(summaries.get(e.id) ?? "").trim();
    if (!summary) return null;
    const { transcript: _transcript, ...rest } = e.data;
    return { ...rest, summary };
  };
  const conversations: ConversationCost[] = src.entries.map((e) => {
    const short = asSummary(e);
    return {
      full: tokens(renderConversations(src, [e.data])),
      summary: short ? tokens(renderConversations(src, [short], true)) : null,
    };
  });
  const costs = earlier.map((m) => ({
    role: m.role as "user" | "assistant",
    tokens: MESSAGE_OVERHEAD + tokens(m.content),
  }));

  let margin = 0;
  for (let attempt = 0; attempt < REFITS; attempt++) {
    const plan: FitPlan | null = fitChat(
      { limits, desiredOutput: desired, fixed, conversations, history: costs },
      margin,
    );
    if (!plan) break;
    const cut = plan.historyFrom > 0 || plan.conversations.some((c) => c !== "full");
    const kept: Record<string, unknown>[] = [];
    src.entries.forEach((e, i) => {
      const how = plan.conversations[i];
      if (how === "full") kept.push(e.data);
      else if (how === "summary") kept.push(asSummary(e) as Record<string, unknown>);
    });
    // Nothing cut is the whole chat as it always was, only with a shorter answer.
    const messages = cut
      ? [
          ...system(renderConversations(src, kept, plan.conversations.includes("summary"))),
          ...earlier.slice(plan.historyFrom),
          ...(last ? [last] : []),
        ]
      : whole;
    const input = promptTokens(messages, limits.tokenRatio);
    const output = plan.output ?? desired;
    // An answer limit is sent only when it is below what the call asks for anyway.
    if (fitsWith(input, output))
      return {
        messages,
        maxOutputTokens: output < desired ? output : undefined,
        note: cut ? noteOf(plan) : null,
      };
    // The rendered prompt came out larger than the sum of its parts: plan again with less room.
    margin += Math.max(input + output - limits.maxTotal, input - limits.maxInput, 0) + 64;
  }
  d.logger.error(
    { estimated: wholeTokens, model: limits.model, maxTotal: limits.maxTotal },
    "chat prompt does not fit even after cutting",
  );
  throw new ChatTooLongError();
}

/** Even the instructions and the host's message do not fit: the message limit should prevent it. */
export class ChatTooLongError extends Error {
  override name = "ChatTooLongError";
  constructor() {
    super("the chat does not fit the model even after cutting it");
  }
}
