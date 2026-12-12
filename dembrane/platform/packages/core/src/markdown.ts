import { singleLine } from "./text";

/** Quote data in a Markdown line. An existing backslash cannot unescape the next delimiter. */
export function markdownText(text: string): string {
  // Quote entity references as well as formatting. Leave ordinary ampersands in prose alone.
  return singleLine(text).replace(/[\\|<>[\]`*~_]|&(?=[#a-z0-9]{1,32};)/gi, "\\$&");
}

type Cell = string | { bold: string } | { lines: readonly string[] };

/** Callers provide data. Only the renderer introduces pipes, emphasis and line breaks. */
export function markdownRow(cells: readonly Cell[]): string {
  const values = cells.map((cell) => {
    if (typeof cell === "string") return markdownText(cell);
    if ("bold" in cell) return `**${markdownText(cell.bold)}**`;
    return cell.lines.map(markdownText).join("<br>");
  });
  return `| ${values.join(" | ")} |`;
}

export function markdownHeader(columns: readonly string[]): string[] {
  return [markdownRow(columns), markdownRow(columns.map(() => "---"))];
}
