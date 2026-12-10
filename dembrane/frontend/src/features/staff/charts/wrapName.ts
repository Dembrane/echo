/**
 * Breaks a name into at most `maxLines` lines of at most `maxChars` characters, at spaces
 * where it can; a word longer than a line is split with a hyphen. A name that does not fit
 * ends in an ellipsis. Character counts stand in for measured widths, which is close enough
 * for short names on a card and costs nothing per frame.
 */
export function wrapName(
	name: string,
	maxChars: number,
	maxLines: number,
): string[] {
	const width = Math.max(3, Math.floor(maxChars));
	const words = name.trim().split(/\s+/).filter(Boolean);
	const pieces: string[] = [];
	for (const word of words) {
		let rest = word;
		while (rest.length > width) {
			pieces.push(`${rest.slice(0, width - 1)}-`);
			rest = rest.slice(width - 1);
		}
		pieces.push(rest);
	}
	const lines: string[] = [];
	for (const piece of pieces) {
		const last = lines.at(-1);
		if (
			last !== undefined &&
			!last.endsWith("-") &&
			last.length + 1 + piece.length <= width
		)
			lines[lines.length - 1] = `${last} ${piece}`;
		else lines.push(piece);
	}
	if (lines.length <= maxLines) return lines;
	const kept = lines.slice(0, maxLines);
	const end = kept[maxLines - 1].replace(/-$/, "");
	kept[maxLines - 1] = `${end.slice(0, width - 1)}…`;
	return kept;
}
