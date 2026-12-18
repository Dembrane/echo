export interface TalkCard {
	id: string;
	body: string;
	/** True when the card asks a question (ends with `?`). */
	isQuestion: boolean;
}

// A `---` line between cards; one at the very end marks a single card, so its lines stay together.
const CARD_SEPARATOR = /\r?\n[ \t]*---[ \t]*(?=\r?\n|$)/;
export const MAX_TALK_CARDS = 12;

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
 *   questions (lines ending in `?`) become individual question cards, and the prose
 *   between them becomes cards of its own, in order, so existing projects keep all copy.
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
			if (cards.length >= MAX_TALK_CARDS) break;
		}
		return cards;
	}

	const lines = trimmed
		.split(/\r?\n+/)
		.map((l) => l.trim())
		.filter(Boolean);

	// Questions become a card each; the prose around them stays, in order, as cards of
	// its own, so loading a legacy description into the builder loses no text.
	const cards: TalkCard[] = [];
	const seen = new Set<string>();
	const push = (body: string) => {
		const key = body.toLowerCase();
		if (!body || seen.has(key) || cards.length >= MAX_TALK_CARDS) return;
		seen.add(key);
		cards.push({
			body,
			id: `host-${cards.length + 1}`,
			isQuestion: isQuestionText(body),
		});
	};
	let prose: string[] = [];
	const flushProse = () => {
		push(prose.join("\n\n"));
		prose = [];
	};
	for (const line of lines) {
		const cleaned = cleanCardBody(line);
		if (cleaned.length >= 8 && isQuestionText(cleaned)) {
			flushProse();
			push(cleaned);
		} else if (cleaned.length > 0) {
			prose.push(line);
		}
	}
	flushProse();

	return cards;
}

/**
 * Serialize custom Talk cards back into `default_conversation_description` using
 * standard Markdown `---` separators so no database migration is needed.
 */
export function serializeTalkCards(bodies: readonly string[]): string {
	const kept = bodies.map((body) => body.trim()).filter(Boolean);
	// One card ends on `---` too, or its lines would be read back as separate cards.
	return kept.length === 1 ? `${kept[0]}\n\n---` : kept.join("\n\n---\n\n");
}
