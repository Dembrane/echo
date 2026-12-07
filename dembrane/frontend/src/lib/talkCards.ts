export interface TalkCard {
	id: string;
	body: string;
	/** True when the card asks a question (ends with `?`). */
	isQuestion: boolean;
}

const CARD_SEPARATOR = /\r?\n[ \t]*---[ \t]*\r?\n/;
const MAX_CARDS = 12;

function cleanCardBody(raw: string): string {
	return raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
}

function isQuestionText(text: string): boolean {
	return /\?\s*$/.test(text.trim());
}

/**
 * Parse a project's `default_conversation_description` into custom Talk cards
 * shown after Card 1 (the built-in recording instructions card).
 *
 * - Explicit `---` separators split the text into custom host cards directly.
 * - Legacy descriptions without `---` fall back cleanly: numbered or bulleted
 *   questions (lines ending in `?`) become individual question cards, and any
 *   non-question prose becomes a single card so existing projects keep all copy.
 */
export function parseTalkCards(
	description: string | null | undefined,
): TalkCard[] {
	if (!description?.trim()) return [];
	const trimmed = description.trim();

	if (CARD_SEPARATOR.test(trimmed)) {
		const rawParts = trimmed
			.split(CARD_SEPARATOR)
			.map((part) => part.trim())
			.filter(Boolean);
		const seen = new Set<string>();
		const cards: TalkCard[] = [];
		for (const body of rawParts) {
			const key = body.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			cards.push({
				body,
				id: `host-${cards.length + 1}`,
				isQuestion: isQuestionText(body),
			});
			if (cards.length >= MAX_CARDS) break;
		}
		return cards;
	}

	const lines = trimmed
		.split(/\r?\n+/)
		.map((l) => l.trim())
		.filter(Boolean);

	const questionLines: string[] = [];
	const proseLines: string[] = [];
	for (const line of lines) {
		const cleaned = cleanCardBody(line);
		if (cleaned.length >= 8 && isQuestionText(cleaned)) {
			questionLines.push(cleaned);
		} else if (cleaned.length > 0) {
			proseLines.push(line);
		}
	}

	const cards: TalkCard[] = [];
	const seen = new Set<string>();
	const push = (body: string) => {
		const key = body.toLowerCase();
		if (!body || seen.has(key) || cards.length >= MAX_CARDS) return;
		seen.add(key);
		cards.push({
			body,
			id: `host-${cards.length + 1}`,
			isQuestion: isQuestionText(body),
		});
	};

	if (questionLines.length > 0) {
		for (const q of questionLines) push(q);
	} else if (proseLines.length > 0) {
		push(proseLines.join("\n\n"));
	}

	return cards;
}

/**
 * Serialize custom Talk cards back into `default_conversation_description` using
 * standard Markdown `---` separators so no database migration is needed.
 */
export function serializeTalkCards(bodies: readonly string[]): string {
	return bodies
		.map((body) => body.trim())
		.filter(Boolean)
		.join("\n\n---\n\n");
}
