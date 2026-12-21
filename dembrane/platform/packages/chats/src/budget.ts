import { estimateTokens, type ModelLimits } from "@dembrane/llm";

/**
 * The fewest answer tokens a chat reply is sent with. Production chat answers, 60 days to
 * 11 Dec 2026: p90 3,700 and p99 9,700 tokens with thinking included, so a context that would
 * leave less is cut instead.
 */
export const CHAT_MIN_OUTPUT = 8_192;

/**
 * The longest message a host can send in a chat, in characters; the agentic chat takes the
 * same. Its tokens never exceed its UTF-8 bytes, at most three per character, so even the
 * worst text is 96,000 tokens: with the instructions and CHAT_MIN_OUTPUT it fits the smallest
 * model (180,000) with room to spare for the conversations.
 */
export const MAX_CHAT_MESSAGE_LENGTH = 32_000;

/** Share of the room kept for recent chat history before conversations are cut to summaries. */
const HISTORY_SHARE = 0.25;

/** One conversation's place in the prompt, in estimated tokens. */
export interface ConversationCost {
  /** As it is sent when everything fits: the transcript (deep dive) or the summary (overview). */
  readonly full: number;
  /** As a summary instead; null when there is none to send. */
  readonly summary: number | null;
}

export interface FitInput {
  readonly limits: ModelLimits;
  /** The answer length the call asks for when nothing is cut. */
  readonly desiredOutput: number;
  /** Everything always sent: instructions, the project, the host's new message, overheads. */
  readonly fixed: number;
  readonly conversations: readonly ConversationCost[];
  /** The earlier messages, oldest first, without the host's new message. */
  readonly history: readonly { readonly role: "user" | "assistant"; readonly tokens: number }[];
}

export type ConversationFit = "full" | "summary" | "omitted";

export interface FitPlan {
  /** Answer tokens to ask for; undefined when the call's own setting fits. */
  readonly output: number | undefined;
  readonly conversations: readonly ConversationFit[];
  /** The first earlier message kept; the ones before it are left out. */
  readonly historyFrom: number;
  /** Estimated input tokens of the planned prompt. */
  readonly input: number;
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * What a chat reply can send to a model with `limits`: everything, when it fits with the full
 * answer length. Otherwise, in this order, until it fits:
 *  1. a shorter answer, down to CHAT_MIN_OUTPUT;
 *  2. recent history keeps a quarter of the room (less if it needs less); conversations get the
 *     rest, their longest transcripts read as summaries first, then left out from the last;
 *  3. older messages are left out, oldest first, to fit what the conversations leave.
 * Null when even the fixed part does not fit; the message limit makes that impossible in
 * practice. Pure, so every size can be tested: input never over maxInput, and input plus the
 * answer asked for never over maxTotal.
 *
 * `margin` takes that many tokens off the room: the caller retries with a margin when the
 * rendered prompt came out larger than the sum of its parts.
 */
export function fitChat(input: FitInput, margin = 0): FitPlan | null {
  const { limits, conversations, history } = input;
  const floor = Math.min(input.desiredOutput, CHAT_MIN_OUTPUT);
  const full = conversations.map((c) => c.full);
  const everything = input.fixed + sum(full) + sum(history.map((h) => h.tokens));

  const room = (inputTokens: number) =>
    Math.min(limits.maxOutput, limits.maxTotal - inputTokens - margin);
  const fits = (inputTokens: number, output: number) =>
    inputTokens + margin <= limits.maxInput && room(inputTokens) >= output;

  const all = conversations.map((): ConversationFit => "full");
  if (fits(everything, input.desiredOutput))
    return { output: undefined, conversations: all, historyFrom: 0, input: everything };
  if (fits(everything, floor))
    return { output: room(everything), conversations: all, historyFrom: 0, input: everything };

  // Cutting: the content may take what the input limit and the answer floor leave.
  const budget = Math.min(limits.maxInput, limits.maxTotal - floor) - margin - input.fixed;
  if (budget < 0) return null;

  const historyTotal = sum(history.map((h) => h.tokens));
  const reserved = Math.min(historyTotal, Math.floor(budget * HISTORY_SHARE));
  const forConversations = budget - reserved;

  const plan: ConversationFit[] = [...all];
  const cost = (i: number) => {
    const c = conversations[i] as ConversationCost;
    return plan[i] === "full" ? c.full : plan[i] === "summary" ? (c.summary ?? 0) : 0;
  };
  const used = () => sum(plan.map((_, i) => cost(i)));

  // Longest transcripts to summaries first: the fewest conversations lose their exact words.
  const bySize = conversations
    .map((c, i) => ({ i, saves: c.summary === null ? 0 : c.full - c.summary }))
    .filter((x) => x.saves > 0)
    .sort((a, b) => b.saves - a.saves || a.i - b.i);
  for (const { i } of bySize) {
    if (used() <= forConversations) break;
    plan[i] = "summary";
  }
  // Then whole conversations, from the last, until the rest fits.
  for (let i = plan.length - 1; i >= 0 && used() > forConversations; i--) plan[i] = "omitted";
  // Give back what is no longer needed: summaries with the smallest transcripts read in full again.
  for (const { i } of [...bySize].reverse()) {
    if (plan[i] !== "summary") continue;
    const c = conversations[i] as ConversationCost;
    if (used() - (c.summary ?? 0) + c.full <= forConversations) plan[i] = "full";
  }

  // History takes what the conversations left, newest first, starting on a host's message.
  let left = budget - used();
  let from = history.length;
  while (from > 0 && (history[from - 1]?.tokens ?? 0) <= left) {
    left -= history[from - 1]?.tokens ?? 0;
    from--;
  }
  while (from < history.length && history[from]?.role !== "user") from++;

  const kept = input.fixed + used() + sum(history.slice(from).map((h) => h.tokens));
  return {
    output: Math.min(input.desiredOutput, room(kept)),
    conversations: plan,
    historyFrom: from,
    input: kept,
  };
}

/** What the host is told when a reply was sent with less than the whole chat. */
export interface ContextNote {
  readonly summarized: number;
  readonly omitted: number;
  readonly earlier: number;
}

export function noteOf(plan: FitPlan): ContextNote | null {
  const summarized = plan.conversations.filter((c) => c === "summary").length;
  const omitted = plan.conversations.filter((c) => c === "omitted").length;
  const earlier = plan.historyFrom;
  return summarized || omitted || earlier ? { summarized, omitted, earlier } : null;
}

/**
 * The stored text of a "dembrane" notice about a cut reply. The dashboard shows it in the
 * reader's language; the model never sees it (only user and assistant turns are history).
 */
export const CONTEXT_NOTE_PREFIX = "context_fit:";
export const contextNoteText = (n: ContextNote) =>
  `${CONTEXT_NOTE_PREFIX}summarized=${n.summarized},omitted=${n.omitted},earlier=${n.earlier}`;

/**
 * What the context bar and the add-context limit measure with, in tokens of the model the
 * chat's replies go to. A reply is planned by `fitChat` from exact estimates of the rendered
 * text; the bar and the limit see only the conversations' stored counts (cl100k, as
 * `countMessageTokens`), so they convert with the estimate's usual size per such token
 * and leave the room a reply keeps for its instructions.
 */
export const CHAT_FIXED_ESTIMATE = 4_000;
export const ESTIMATE_PER_COUNTED_TOKEN = 1.15;
/** Tokens a conversation's entry takes beyond its text: the template's tags and fields. */
const ENTRY_OVERHEAD = 80;

/** The room for conversations and history in a reply to this model: the bar's 100%. */
export const contentBudget = (limits: ModelLimits): number =>
  Math.max(1, Math.min(limits.maxInput, limits.maxTotal - CHAT_MIN_OUTPUT) - CHAT_FIXED_ESTIMATE);

/** A stored (cl100k) count as the estimate a reply is planned with. */
export const forModel = (counted: number): number =>
  Math.ceil(counted * ESTIMATE_PER_COUNTED_TOKEN);

/** A conversation's summary as it would sit in the prompt, in the same estimate; null when it has none. */
export function summaryCost(summary: string | null | undefined): number | null {
  const text = (summary ?? "").trim();
  return text ? estimateTokens(text) + ENTRY_OVERHEAD : null;
}

/** The least a conversation takes in a reply: read as its summary when that is less than reading it whole. */
export const leastCost = (full: number, summary: number | null): number =>
  summary === null ? full : Math.min(full, summary);
