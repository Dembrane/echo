import type { LanguageModelV4Prompt } from "@ai-sdk/provider";
import { estimatePrompt } from "@dembrane/llm";
import type { ModelMessage } from "ai";
import { HOST_UPDATE_TOOL_NAMES, isSkippedRepeat, toolCallsOf } from "./guard";

/**
 * What one model call is sent, kept small. Each step resends the whole turn, and with no
 * prompt caching on the provider every earlier tool result is paid for again at every step:
 * a question that opens a few transcripts pays for each of them many times over. These
 * rules shape only the request; the turn's messages (the run's checkpoints and stored
 * events, which the dashboard replays) keep every result in full.
 */

/**
 * Only bulk reads are condensed: transcripts, long lists, searches with summaries. Snippet
 * searches (about 1,000 characters each) carry the quotes and names an answer is built from;
 * condensing those made glm-5.3 invent surnames in a test answer, and they cost little.
 */
export const CONDENSE_MIN_CHARS = 4_000;
/** Arguments are shown up to this length in a stand-in. */
const STANDIN_ARGS_CHARS = 300;
/** Default reading budget per model call, in input tokens (AGENTIC_READING_BUDGET_TOKENS). */
export const DEFAULT_READING_BUDGET_TOKENS = 60_000;

type Part = { type: string; [k: string]: unknown };

const resultText = (p: Part): string | null => {
  const o = p.output as { type?: string; value?: unknown } | undefined;
  return o?.type === "text" && typeof o.value === "string" ? o.value : null;
};

function shortArgs(args: unknown): string {
  const json = JSON.stringify(args ?? {}) ?? "{}";
  return json.length > STANDIN_ARGS_CHARS ? `${json.slice(0, STANDIN_ARGS_CHARS)}…` : json;
}

/** The participant a result is about, when it names one (a transcript does), so a stand-in keeps who it was. */
function participantOf(text: string): string | null {
  if (!text.startsWith("{")) return null;
  try {
    const v = (JSON.parse(text) as { participant_name?: unknown }).participant_name;
    return typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null;
  } catch {
    return null;
  }
}

export function standIn(toolName: string, args: unknown, text: string): string {
  const who = participantOf(text);
  return (
    `[Earlier result of ${toolName}(${shortArgs(args)})${who ? ` about ${who}` : ""}, ` +
    `${text.length.toLocaleString("en")} characters, ` +
    "left out here to keep this request small. You saw it in full when it came in. " +
    `To read it again, call ${toolName} again with the same arguments.]`
  );
}

const condensable = (p: Part): boolean => {
  if (p.type !== "tool-result" || HOST_UPDATE_TOOL_NAMES.has(String(p.toolName))) return false;
  const text = resultText(p);
  return text !== null && text.length >= CONDENSE_MIN_CHARS && !isSkippedRepeat(text);
};

/**
 * The newest step that looked something up. Plan and progress calls (ack, updatePlan,
 * sendProgressUpdate) are not reading: a model that ticks its plan before answering still
 * has what it just read in view.
 */
const lastReadIndex = (messages: readonly ModelMessage[]) =>
  messages.findLastIndex(
    (m) =>
      m.role === "tool" &&
      (m.content as Part[]).some(
        (p) => p.type === "tool-result" && !HOST_UPDATE_TOOL_NAMES.has(String(p.toolName)),
      ),
  );

/** Call ids whose results the model is sent only as a stand-in (see condenseEarlierResults). */
export function condensedCallIds(messages: readonly ModelMessage[]): Set<string> {
  const ids = new Set<string>();
  const last = lastReadIndex(messages);
  for (let i = 0; i < last; i++) {
    const m = messages[i] as ModelMessage;
    if (m.role !== "tool") continue;
    for (const p of m.content as Part[]) if (condensable(p)) ids.add(String(p.toolCallId));
  }
  return ids;
}

/**
 * The messages as the model is sent them: every tool result before the newest reading step's
 * is a stand-in naming the call and its size, so the model can call it again to read it. The
 * newest reading step's results, and short ones, stay in full. With one step or none the very same
 * array comes back, so that request is byte for byte what it was before.
 */
export function condenseEarlierResults(messages: readonly ModelMessage[]): ModelMessage[] {
  const ids = condensedCallIds(messages);
  if (!ids.size) return messages as ModelMessage[];
  const args = new Map<string, unknown>();
  for (const m of messages) for (const c of toolCallsOf(m)) args.set(c.id, c.args);
  return messages.map((m) => {
    if (m.role !== "tool") return m;
    const parts = m.content as Part[];
    if (!parts.some((p) => ids.has(String(p.toolCallId)) && condensable(p))) return m;
    return {
      ...m,
      content: parts.map((p) =>
        ids.has(String(p.toolCallId)) && condensable(p)
          ? {
              ...p,
              output: {
                type: "text",
                value: standIn(
                  String(p.toolName),
                  args.get(String(p.toolCallId)),
                  resultText(p) as string,
                ),
              },
            }
          : p,
      ),
    } as ModelMessage;
  });
}

/**
 * Input tokens of a request: system prompt, tool definitions and messages, by the estimate
 * the model guard keeps the window with (`estimatePrompt`), for the model whose `tokenRatio`
 * is given.
 */
export function estimateRequest(
  system: string,
  toolDefinitions: string,
  messages: readonly ModelMessage[],
  tokenRatio = 1,
): number {
  // ModelMessage parts carry the fields the estimate reads (text, input, output) under the
  // provider prompt's names, so the messages are counted as they are.
  const prompt = [
    { role: "system", content: `${system}\n${toolDefinitions}` },
    ...messages,
  ] as unknown as LanguageModelV4Prompt;
  return estimatePrompt(prompt, undefined, tokenRatio);
}

/** True once this question has read something (a tool result in the current turn). */
export function hasReadThisTurn(messages: readonly ModelMessage[], turnStart: number): boolean {
  return lastReadIndex(messages) >= turnStart;
}
