import { z } from "zod";

export type SpeechChunk = {
  timestamp: string | null;
  transcript: string | null;
  segments?: unknown;
};

const timed = z.object({
  seconds: z.number().positive(),
  sentences: z
    .array(
      z.object({
        start: z.number().nonnegative(),
        end: z.number().nonnegative(),
        text: z.string(),
      }),
    )
    .min(1),
});
const words = (s: string) => s.trim().replace(/\s+/gu, " ");

/** Only the visible transcript is evidence. Some providers supply sentence
 * times relative to the beginning of a clip. Ignore them if the text has
 * since been changed, redacted, removed or re-transcribed. */
export type SpokenPart = { from: number | null; until: number; text: string };
export function spokenParts(chunk: SpeechChunk): SpokenPart[] {
  const end = Date.parse(chunk.timestamp ?? "");
  const text = chunk.transcript?.trim();
  if (!Number.isFinite(end) || !text) return [];
  const parsed = timed.safeParse(chunk.segments);
  if (parsed.success) {
    const { seconds, sentences } = parsed.data;
    const start = end - seconds * 1000;
    if (
      words(sentences.map((s) => s.text).join(" ")) === words(text) &&
      sentences.every(
        (s, i) => s.start <= s.end && s.end <= seconds && s.start >= (sentences[i - 1]?.start ?? 0),
      )
    ) {
      return sentences
        .map((s) => ({
          from: start + s.start * 1000,
          until: start + s.end * 1000,
          text: s.text.trim(),
        }))
        .filter((s) => s.text);
    }
  }
  return [{ from: null, until: end, text }];
}

/** Use a half-open interval, as in Verify. Never attach the same boundary
 * sentence to two adjacent cards. An untimed clip can cross the start. */
export function excerptDuring(parts: readonly SpokenPart[], from: number, until: number) {
  const selected = parts.filter((p) => p.until > from && p.until <= until);
  return {
    text: selected.map((p) => p.text).join("\n") || null,
    approximate: selected.some((p) => p.from === null || p.from < from),
  };
}
