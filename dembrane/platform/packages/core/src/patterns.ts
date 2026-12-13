/** The characters Python's str.split() treats as whitespace (not the same set as /\s/). */
export const PY_WS =
  "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

// Python's \w (Unicode letters, numbers, underscore) and \b around it; JavaScript's own
// \w and \b are ASCII-only, which would change what the gates flag in other languages.
export const W = "[\\p{L}\\p{N}_]";
export const WB_START = `(?<!${W})`;
export const WB_END = `(?!${W})`;
