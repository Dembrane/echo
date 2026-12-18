/** Each non-empty line, as written and as compared: list markers and spacing ignored. */
const linesOf = (text: string) =>
	text
		.split(/\r?\n/)
		.map((raw) => raw.trim())
		.filter((raw) => raw !== "")
		.map((raw) => ({ key: raw.replace(/^([-*]|\d+\.)\s+/, ""), raw }));

/** `line` is the line as written, list marker included. */
export type DiffRow = { kind: "same" | "add" | "remove"; line: string };

/**
 * The lines of `after` in reading order, with the lines only in `before` put back where
 * they stood. List markers and spacing are ignored. Longest common subsequence; a
 * replaced line reads as its removal, then its addition.
 */
export function diffRows(before: string, after: string): DiffRow[] {
	const a = linesOf(before);
	const b = linesOf(after);
	// ponytail: O(n·m) table, fine for a summary of a few dozen lines.
	const lcs = Array.from({ length: a.length + 1 }, () =>
		new Array<number>(b.length + 1).fill(0),
	);
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			lcs[i][j] =
				a[i].key === b[j].key
					? lcs[i + 1][j + 1] + 1
					: Math.max(lcs[i + 1][j], lcs[i][j + 1]);
	const rows: DiffRow[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i].key === b[j].key) {
			rows.push({ kind: "same", line: b[j].raw });
			i++;
			j++;
		} else if (
			j === b.length ||
			(i < a.length && lcs[i + 1][j] >= lcs[i][j + 1])
		) {
			rows.push({ kind: "remove", line: a[i].raw });
			i++;
		} else {
			rows.push({ kind: "add", line: b[j].raw });
			j++;
		}
	}
	return rows;
}

/** Some line was added or removed. */
export const changed = (rows: DiffRow[]) => rows.some((r) => r.kind !== "same");
