import { trimEdges } from "@dembrane/core";
import { PY_WS, W } from "@dembrane/core/patterns";

/**
 * Python's str methods and the popcorn text rules that depend on them. Their results feed
 * fingerprints, quote ids and what the room reads, so whitespace, case folding and word
 * boundaries follow Python exactly (JS \s and \b disagree with Python on non-ASCII text).
 */

const WS_RUN = new RegExp(`[${PY_WS}]+`, "u");
const PY_SPACE = new RegExp(`[${PY_WS}]`, "u");

/** str.split() with no argument. */
export function pySplit(text: string): string[] {
  return text.split(WS_RUN).filter((part) => part.length > 0);
}

/** str.strip() with no argument. */
export function pyStrip(text: string): string {
  return trimEdges(text, PY_SPACE);
}

/** str.casefold() for the scripts in use: upper then lower, one sigma. */
export function casefold(text: string): string {
  return text.toUpperCase().toLowerCase().replaceAll("ς", "σ");
}

/** re.sub(r"\s+", " ", text).strip().casefold() */
export function norm(text: string): string {
  return casefold(pyStrip(text.replace(new RegExp(`[${PY_WS}]+`, "gu"), " ")));
}

const ATTRIBUTES = new RegExp(
  `(?<!${W})(he|she|him|her|his|hers|himself|herself|introducing (him|her)self)(?!${W})`,
  "iu",
);
// A proper noun after the first word is a person or an organisation; "AI" is neither.
const PROPER = new RegExp(`(?<!^)(?<![.!?]\\s)(?<!${W})(?=${W})(?!AI(?!${W}))[A-Z][a-z]+`, "u");

/** True when a context line assigns a speaker: a pronoun, a name, an organisation. */
export function attributes(context: string): boolean {
  return ATTRIBUTES.test(context) || PROPER.test(pyStrip(context));
}
