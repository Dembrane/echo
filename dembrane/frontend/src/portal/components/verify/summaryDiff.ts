const linesOf = (text: string) =>
	text
		.split(/\r?\n/)
		.map((line) => line.trim().replace(/^([-*]|\d+\.)\s+/, ""))
		.filter((line) => line !== "");

/** `lines` without one copy of each line of `drop`. */
const minus = (lines: string[], drop: string[]) => {
	const left = new Map<string, number>();
	for (const line of drop) left.set(line, (left.get(line) ?? 0) + 1);
	return lines.filter((line) => {
		const n = left.get(line) ?? 0;
		if (n === 0) return true;
		left.set(line, n - 1);
		return false;
	});
};

/**
 * Lines only in `before` and lines only in `after`, each in its own order. List markers
 * and spacing are ignored; lines compare as multisets.
 */
export function diffLines(
	before: string,
	after: string,
): { removed: string[]; added: string[] } {
	const a = linesOf(before);
	const b = linesOf(after);
	return { added: minus(b, a), removed: minus(a, b) };
}
