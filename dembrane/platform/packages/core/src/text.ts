/** Quote literal text inserted outside a character class in a RegExp constructor. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Trim a fixed set of characters from the edges in one pass, even on long runs. */
export function trimEdges(
  text: string,
  chars: string | RegExp,
  side: "both" | "end" = "both",
): string {
  if (typeof chars !== "string" && (chars.global || chars.sticky)) {
    throw new TypeError("Use a non-stateful character test");
  }
  const matches = (c: string) => (typeof chars === "string" ? chars.includes(c) : chars.test(c));
  let start = 0;
  let end = text.length;
  if (side === "both") {
    while (start < end) {
      const c = String.fromCodePoint(text.codePointAt(start) as number);
      if (!matches(c)) break;
      start += c.length;
    }
  }
  while (end > start) {
    // A low surrogate can be the second half of a non-BMP letter.
    const last = text.charCodeAt(end - 1);
    const width =
      last >= 0xdc00 &&
      last <= 0xdfff &&
      end - start > 1 &&
      (text.codePointAt(end - 2) as number) > 0xffff
        ? 2
        : 1;
    if (!matches(text.slice(end - width, end))) break;
    end -= width;
  }
  return text.slice(start, end);
}

/** Keep word runs so separators can never be repeated or appear at either end. */
export function asciiSlug(text: string, separator: "-" | "_"): string {
  return (
    text
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.join(separator) ?? ""
  );
}

/** Fold line breaks without changing spaces inside a line. */
export function singleLine(text: string): string {
  return text
    .split(/[\r\n\u2028\u2029]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

/** Generated titles may be a bulleted list of alternatives or one quoted heading. */
export function cleanGeneratedTitle(content: string): string {
  const lines = content
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    const prefix = /^(?:[-*•]|\d+[.):])\s+/.exec(line);
    if (prefix) return unquoteTitle(line.slice(prefix[0].length));
  }
  return unquoteTitle(lines.find((line, i) => !line.endsWith(":") || i === lines.length - 1) ?? "");
}

function unquoteTitle(value: string): string {
  const title = value.replace(/^\*\*(.+?)\*\*$/, "$1");
  return trimEdges(title.trim(), /["'“”‘’]/).trim();
}
