import type { CompletionRequest } from "@dembrane/llm";
import type { Json } from "../../../src/py";

/** The three second-pass judgements, as the batched requests name them. */
export type SecondPass = "validate" | "classify" | "rewrite";

export interface PhrasesRequest {
  readonly judgement: SecondPass;
  readonly transcriptId: string;
  readonly transcript: string;
  /** The phrases in the order printed, numbered from 1. */
  readonly phrases: readonly string[];
}

/** A second-pass request over a conversation's phrases, taken apart; null for any other request. */
export function phrasesRequest(r: CompletionRequest): PhrasesRequest | null {
  const row = (
    r.jsonSchema as { properties?: { results?: { items?: { required?: string[] } } } } | undefined
  )?.properties?.results?.items?.required;
  if (!row) return null;
  const judgement = row.includes("grounded")
    ? "validate"
    : row.includes("kind")
      ? "classify"
      : row.includes("question")
        ? "rewrite"
        : null;
  if (!judgement) return null;
  const user = typeof r.user === "string" ? r.user : r.user.join("\n");
  const head = /^TRANSCRIPT id: ([^\n]*)\n/.exec(user);
  const end = user.indexOf("\nEND TRANSCRIPT\n\n");
  if (!head || end < 0) return null;
  const list = user
    .slice(end + "\nEND TRANSCRIPT\n\n".length)
    .split("\n")
    .slice(1);
  return {
    judgement,
    transcriptId: head[1] as string,
    transcript: user.slice(head[0].length, end),
    phrases: list.map((line) => line.replace(/^\[\d+\] /, "")),
  };
}

/** The answer to a batched request, one row per phrase from `one`: the id, the copy of the phrase and the wrapper are the code's own. */
export function answerPhrases(
  req: PhrasesRequest,
  one: (phrase: string, i: number) => Json,
): string {
  const copy = req.judgement === "rewrite" ? "statement" : "phrase";
  return JSON.stringify({
    results: req.phrases.map((p, i) => ({ id: i + 1, [copy]: p, ...one(p, i) })),
  });
}

/** The label the old one-phrase request printed before the phrase, by judgement. */
export const OLD_LABEL: Record<SecondPass, string> = {
  validate: "POPCORN PHRASE",
  classify: "PHRASE",
  rewrite: "POPCORN PHRASE (written as a statement)",
};

/** The one-phrase request the Python tick made for the same judgement, to find its recorded answer. */
export function oldUser(req: PhrasesRequest, phrase: string): string {
  return `TRANSCRIPT id: ${req.transcriptId}\n${req.transcript}\nEND TRANSCRIPT\n\n${OLD_LABEL[req.judgement]}:\n${phrase}`;
}
