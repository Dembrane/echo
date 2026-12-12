/** The template languages used by chat and reports share delimiters and dotted names. */
export function* templateTags(text: string) {
  const opening = /\{[{%]/g;
  const missing = new Set<string>();
  for (let m = opening.exec(text); m; m = opening.exec(text)) {
    const output = m[0] === "{{";
    const close = output ? "}}" : "%}";
    if (missing.has(close)) continue;
    const end = text.indexOf(close, opening.lastIndex);
    if (end < 0) {
      // No later opener of this kind can have a closing tag either.
      missing.add(close);
      continue;
    }
    const value = text.slice(opening.lastIndex, end).trim();
    opening.lastIndex = end + close.length;
    yield { start: m.index, end: opening.lastIndex, output, value };
  }
}

/** Templates may read supplied data, never properties inherited from a prototype. */
export function ownPath(value: unknown, path: string): unknown {
  for (const part of path.split(".")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}
