import type { Db } from "@dembrane/db";
import { Tiktoken } from "js-tiktoken/lite";
import cl100k from "js-tiktoken/ranks/cl100k_base";
import type { ConversationsDeps } from "../deps";
import { v1Store } from "./storage";
import { conversationTranscript } from "./summary";

/**
 * litellm's token_counter for one user message on the Gemini model group. litellm has no
 * Gemini tokenizer, so it falls back to tiktoken's cl100k_base and adds the OpenAI chat
 * overhead: 3 tokens per message, 1 for the role, 3 for the reply priming. The counts
 * are what the dashboard has shown and stored, so they stay the same. Special-token text
 * counts as plain text (disallowed_special=()), as litellm encodes it.
 */
let encoder: Tiktoken | null = null;
const MESSAGE_OVERHEAD = 7;

export function countTokens(text: string): number {
  encoder ??= new Tiktoken(cl100k);
  return encoder.encode(text, [], []).length + MESSAGE_OVERHEAD;
}

/**
 * A short opening for context and a longer tail for recent speech. The gap
 * is explicit. Never decode a split Unicode character into the prompt.
 * This is an input budget estimate, independent of the project's provider.
 */
export function conversationExcerpt(text: string, limit: number): string {
  if (limit < 32) return "";
  if (text.length * 3 + MESSAGE_OVERHEAD <= limit) return text;
  encoder ??= new Tiktoken(cl100k);
  // Bound the tokenizer's own work on pasted books and single unbroken tokens.
  const window = limit * 6;
  const body =
    text.length > window * 2
      ? `${text.slice(0, window).replace(/[\uD800-\uDBFF]$/u, "")}\n[…]\n${text.slice(-window).replace(/^[\uDC00-\uDFFF]/u, "")}`
      : text;
  const tokens = encoder.encode(body, [], []);
  if (tokens.length + MESSAGE_OVERHEAD <= limit) return body;
  const available = limit - MESSAGE_OVERHEAD - 9;
  const head = Math.floor(available / 4);
  const open = encoder.decode(tokens.slice(0, head)).replace(/\uFFFD+$/u, "");
  const recent = encoder.decode(tokens.slice(-(available - head))).replace(/^\uFFFD+/u, "");
  return `${open.trimEnd()}\n[…]\n${recent.trimStart()}`;
}

/**
 * The token-count route's work after access: the stored count when there is one,
 * otherwise the count of the transcript, persisted only while the conversation still
 * reads as fully transcribed (a new chunk clears the column and the flag, and a stale
 * count must not outlive it). The Python kept a 500 second Redis layer in front; the
 * column alone answers here, which only costs a tokenisation on a cold read.
 */
export async function computeTokenCount(
  d: Pick<ConversationsDeps, "db" | "logger">,
  conversationId: string,
  now: () => Date = () => new Date(),
): Promise<number> {
  const store = v1Store(d.db);
  const conv = await store.conversation(conversationId);
  if (typeof conv?.token_count === "number") return conv.token_count;
  const count = countTokens(await conversationTranscript(store, conversationId));
  try {
    await persistIfTranscribed(d.db, conversationId, count, now());
  } catch (err) {
    d.logger.warn({ err, conversationId }, "failed to persist token_count");
  }
  return count;
}

async function persistIfTranscribed(db: Db, conversationId: string, count: number, now: Date) {
  const store = v1Store(db);
  const fresh = await store.conversation(conversationId);
  if (fresh?.is_all_chunks_transcribed)
    await store.updateConversation(conversationId, { token_count: count }, now);
}
