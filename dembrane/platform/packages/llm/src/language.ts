import { francAll } from "franc";
import { LANGUAGE_NAMES } from "./translate";

/** The language a project fixed for what people read: its code and the name prompts say. */
export interface OutputLanguage {
  readonly code: string;
  readonly name: string;
}

/** A request in the shape every feature's own completion helper takes. */
export interface LanguageRequest {
  readonly system?: string;
  readonly prompt: string;
}

/**
 * The language a project's AI text must be written in. Projects store a bare code ("nl"); a
 * few older rows hold a region ("nl-NL"). "multi", empty, null and codes the platform has no
 * name for fix no language and give null: callers keep their prompts exactly as they were.
 */
export function outputLanguage(code: unknown): OutputLanguage | null {
  if (typeof code !== "string") return null;
  const base = code.trim().toLowerCase().replaceAll("_", "-").split("-")[0] ?? "";
  const name = Object.hasOwn(LANGUAGE_NAMES, base) ? LANGUAGE_NAMES[base] : undefined;
  return name ? { code: base, name } : null;
}

/**
 * The language a prompt template is rendered in: the fixed language's code, otherwise the
 * stored value or English, which the template lookup then falls back from as it always did.
 */
export function templateLanguage(code: string | null | undefined): string {
  return outputLanguage(code)?.code ?? (code || "en");
}

/**
 * The prompt with the project's language named in a system instruction, before the prompt
 * and again at its end. Without them, the Scaleway models often follow the language of the
 * transcript or of the host's context instead: an English project with Dutch conversations
 * got Dutch summaries about two times in three. Unchanged when the project fixes no language.
 */
export function inOutputLanguage(prompt: string, what: string, code: unknown): LanguageRequest {
  const language = outputLanguage(code);
  if (!language) return { prompt };
  const { name } = language;
  return {
    system: `Always write in ${name}.`,
    prompt: `Write your answer in ${name}.\n\n${prompt}\n\nWrite the ${what} in ${name}, even if the text above is in another language.`,
  };
}

/** franc's codes for the platform's languages; a language missing here is never checked. */
const FRANC: Readonly<Record<string, string>> = {
  en: "eng",
  nl: "nld",
  de: "deu",
  fr: "fra",
  es: "spa",
  it: "ita",
  uk: "ukr",
  cs: "ces",
};
const CHECKED = Object.values(FRANC);
const FROM_FRANC: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FRANC).map(([code, franc]) => [franc, code]),
);

/** Shorter text says too little about its language to act on. */
const MIN_CHECK_CHARS = 120;
/** Sentences shorter than this are left out of the count: too few letters to place. */
const MIN_SENTENCE_CHARS = 25;
/** The share of the counted text one language must hold before the check acts on it. */
const PLAIN_SHARE = 0.8;

/**
 * The language `text` is plainly written in, as a platform code: the one that holds at
 * least 80% of its sentences, by length. Null when the text is short, mixed or unplaceable.
 * Sentence by sentence because over the whole text a half-and-half mix still names one winner.
 */
export function plainLanguage(text: string): string | null {
  if (text.trim().length < MIN_CHECK_CHARS) return null;
  const chars = new Map<string, number>();
  let counted = 0;
  for (const sentence of text.split(/(?<=[.!?…])\s+|\n+/)) {
    const s = sentence.trim();
    if (s.length < MIN_SENTENCE_CHARS) continue;
    const best = francAll(s, { only: CHECKED, minLength: 10 })[0]?.[0];
    const code = best ? FROM_FRANC[best] : undefined;
    counted += s.length;
    if (code) chars.set(code, (chars.get(code) ?? 0) + s.length);
  }
  if (counted < MIN_CHECK_CHARS) return null;
  for (const [code, n] of chars) if (n / counted >= PLAIN_SHARE) return code;
  return null;
}

/**
 * `text`, or when it is plainly in another language than the project's, the same text
 * rewritten in the project's language: one extra model call, made only then. Fails open:
 * an unsure check, an error or a rewrite that is not plainly in the right language keeps
 * the first answer, so a summary is never lost or held up longer than that one call.
 */
export async function keepToLanguage(
  text: string,
  what: string,
  code: unknown,
  complete: (request: LanguageRequest) => Promise<string | null | undefined>,
): Promise<string> {
  const language = outputLanguage(code);
  if (!language || !Object.hasOwn(FRANC, language.code)) return text;
  const found = plainLanguage(text);
  if (!found || found === language.code) return text;
  try {
    const again = (
      await complete({
        system: `Always write in ${language.name}.`,
        prompt: `Rewrite this ${what} in ${language.name}. Keep its meaning, names, length and format, and add nothing. Answer with the rewritten ${what} only.\n\n<${what}>\n${text}\n</${what}>`,
      })
    )?.trim();
    return again && plainLanguage(again) === language.code ? again : text;
  } catch {
    return text;
  }
}
