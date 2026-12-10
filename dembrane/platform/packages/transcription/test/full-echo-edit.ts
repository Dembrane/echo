// The text pass as it was before the model answered with only the sentences it changed: the model
// is asked for every sentence it was given, thirty at a time. Kept as the reference the edits-only
// pass is held to (final-edit.equivalence.test.ts). The guard and the apply step are the live ones.
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import type { Models } from "@dembrane/llm";
import type { Logger } from "@dembrane/observability";
import type { Sentence } from "../src/final";
import type { EditInput, Proposals } from "../src/final-edit";

export const BATCH = 30;
const CONTEXT = 3;

// The model sees the sentences as a numbered list and answers with the same ids; it never
// sees or changes a time. The rules are why the output stays a transcript and not a rewrite.
const SYSTEM = `You correct a speech-to-text transcript. You get numbered sentences; some are only context.
Return every sentence you were asked to correct, with its id, in the same order.
Edit only inside a sentence: spell the key terms the way they are listed, fix words that are clearly misheard given the sentences around them, and fix casing and punctuation.
Never merge, split, move, add, drop or translate a sentence. Keep the language of each sentence: the speakers switch between languages, and a sentence in Dutch stays Dutch.
Never answer, summarise or explain. If you are unsure, return the sentence unchanged.`;

const SCHEMA = {
  type: "object",
  properties: {
    sentences: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, text: { type: "string" } },
        required: ["id", "text"],
      },
    },
  },
  required: ["sentences"],
} as const;

/** The model's side of the text pass: what it would write for each sentence, before any guard. */
export async function proposeEdits(
  models: Models,
  sentences: readonly Sentence[],
  input: EditInput,
  logger: Logger,
): Promise<Proposals> {
  const proposals: (string | null)[] = sentences.map(() => null);
  let failedBatches = 0;
  let strayIds = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const terms = input.keyTerms?.length
    ? `Key terms, spelled exactly like this: ${input.keyTerms.join(", ")}.`
    : "No key terms are given.";
  for (let from = 0; from < sentences.length; from += BATCH) {
    const to = Math.min(from + BATCH, sentences.length);
    const lines = [
      terms,
      input.language ? `Main language of the project: ${input.language}.` : "",
      "",
      "Context only, do not return:",
    ];
    for (let i = Math.max(0, from - CONTEXT); i < from; i++)
      lines.push(`${i}: ${sentences[i]?.text}`);
    lines.push("", "Correct these:");
    for (let i = from; i < to; i++) lines.push(`${i}: ${sentences[i]?.text}`);
    try {
      const r: LanguageModelV4GenerateResult = await models.model("text_fast").doGenerate({
        prompt: [
          { role: "system", content: SYSTEM },
          { role: "user", content: [{ type: "text", text: lines.join("\n") }] },
        ],
        responseFormat: { type: "json", schema: SCHEMA as never },
        providerOptions: { openaiCompatible: { reasoningEffort: "none" } },
      });
      const usage = r.usage as unknown as {
        inputTokens?: { total?: number };
        outputTokens?: { total?: number };
      };
      inputTokens += usage?.inputTokens?.total ?? 0;
      outputTokens += usage?.outputTokens?.total ?? 0;
      const raw = r.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("");
      const parsed = JSON.parse(raw) as { sentences?: { id?: unknown; text?: unknown }[] };
      if (!Array.isArray(parsed.sentences)) throw new Error("no sentences in the answer");
      const seen = new Set<number>();
      for (const e of parsed.sentences) {
        const id = Number(e.id);
        if (
          !Number.isInteger(id) ||
          id < from ||
          id >= to ||
          seen.has(id) ||
          typeof e.text !== "string"
        ) {
          strayIds++;
          continue;
        }
        seen.add(id);
        proposals[id] = e.text.replaceAll("\u0000", "").trim();
      }
    } catch (err) {
      failedBatches++;
      logger.warn(
        { err: (err as Error).message, from, to },
        "text pass failed for a batch; Whisper's words stay",
      );
    }
  }
  return { proposals, failedBatches, strayIds, inputTokens, outputTokens };
}
