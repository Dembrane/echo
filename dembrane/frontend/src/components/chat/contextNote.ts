/**
 * A reply sent with less than the whole chat leaves a "dembrane" message whose text is
 * `context_fit:summarized=N,omitted=N,earlier=N` (platform packages/chats/src/budget.ts):
 * conversations read as summaries, conversations left out, earlier messages not read.
 */
export interface ContextNote {
	summarized: number;
	omitted: number;
	earlier: number;
}

const PREFIX = "context_fit:";

export function contextNoteOf(
	text: string | null | undefined,
): ContextNote | null {
	if (!text?.startsWith(PREFIX)) return null;
	const fields = new Map(
		text
			.slice(PREFIX.length)
			.split(",")
			.map((pair) => pair.split("=") as [string, string]),
	);
	const n = (key: string) => {
		const v = Number(fields.get(key) ?? 0);
		return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
	};
	const note = {
		earlier: n("earlier"),
		omitted: n("omitted"),
		summarized: n("summarized"),
	};
	return note.summarized || note.omitted || note.earlier ? note : null;
}
