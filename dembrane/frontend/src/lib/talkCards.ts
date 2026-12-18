export interface CardImage {
	id: string;
	alt: string;
	/** Local drafts and the offline editor preview only. */
	data?: string;
}

export type HostSettings = { id: string; index: number } & (
	| { kind: "question"; verify: "answer" | "points" | null }
	| {
			kind: "demographics";
			verify: "fields" | null;
			fields: { key: string; label: string }[];
	  }
);
export interface JourneySettings {
	thankYouTitle?: string;
	thankYouSubtitle?: string;
	recordAnother?: boolean;
	sessionQr?: boolean;
	/** Legacy wire field. Approved cards are always part of the receipt. */
	receipt: boolean;
	map: boolean;
	/** Review blocks, identified by built-in name or persistent host ID. */
	order: string[];
}

export interface TalkCard {
	host?: HostSettings;
	image?: CardImage;
	id: string;
	body: string;
	/** True when the card asks a question (ends with `?`). */
	isQuestion: boolean;
}

// A `---` line between cards; one at the very end marks a single card, so its lines stay together.
const CARD_SEPARATOR = /\r?\n[ \t]*---[ \t]*(?=\r?\n|$)/;
// Only limits adding rows. Imported guides must never lose repeated or later questions.
export const MAX_TALK_CARDS = 12;
export const MAX_EXPLORE_STEPS = 5;
export const MAX_EXPLORE_ROUNDS = 5;

/** A deadline replaces the round count. Store the instant so all groups finish together. */
export interface ExploreBehavior {
	mode: "summarize" | "brainstorm" | "custom";
	prompt: string;
	crossPollination: boolean;
}

export interface ExploreDuration {
	minutes: number;
	from: "recording" | "open";
}

export interface ExploreSettings extends ExploreBehavior {
	overrides?: Record<number, Partial<ExploreBehavior>>;
	rounds: number;
	endsAt: string | null;
	duration?: ExploreDuration;
}

export interface ExploreStep {
	id: string;
	rounds: number;
	endsAt: string | null;
	duration?: ExploreDuration;
	image?: CardImage;
}

export interface PortalCardPlan {
	hosts?: HostSettings[];
	journey?: JourneySettings;
	hostImages: Array<{ index: number; imageOnly: boolean; image: CardImage }>;
	explore: ExploreStep[];
}

/** Private to the dashboard. The participant plan omits prompts and peer access. */
export interface PortalCardSettings extends PortalCardPlan {
	explore: Array<ExploreStep & ExploreSettings>;
}

export interface ExploreSlot {
	id: string;
	round: number;
}

/** Blank text is meaningful for a picture-only card. Preserve the old guide as
 * text so an upgrade, a new picture or an Explore edit never rewrites it. */
export function hostCardsOf(
	description: string | null | undefined,
	plan?: PortalCardPlan | null,
) {
	const hosts = parseTalkCards(description);
	for (const { index, image, imageOnly } of plan?.hostImages ?? []) {
		if (imageOnly)
			hosts.splice(index, 0, { body: "", id: "", image, isQuestion: false });
		else if (hosts[index]) hosts[index].image = image;
	}
	for (const host of plan?.hosts ?? []) {
		if (hosts[host.index]) hosts[host.index].host = host;
	}
	return hosts.map((card, index) => ({ ...card, id: `host-${index + 1}` }));
}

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
		const cards: TalkCard[] = [];
		for (const body of rawParts) {
			cards.push({
				body,
				id: `host-${cards.length + 1}`,
				isQuestion: isQuestionText(body),
			});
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
	const push = (body: string) => {
		if (!body) return;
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

/** The host editor, participant and preview must agree about exactly where Talk ends.
 * Store only the number of preceding host cards. Equal positions are consecutive
 * follow-ups. A shorter guide keeps all of its follow-ups at the new end. */
export function talkSteps<T>(
	hosts: readonly T[],
	enabled: boolean,
	positions?: readonly number[] | null,
) {
	const steps: Array<
		{ type: "host"; card: T } | { type: "explore"; index: number }
	> = [];
	const at = enabled
		? positions?.length
			? positions.slice(0, MAX_EXPLORE_STEPS)
			: [hosts.length]
		: [];
	let i = 0;
	for (let n = 0; n <= hosts.length; n++) {
		while (i < at.length && (n === hosts.length || at[i] <= n)) {
			steps.push({ index: i++, type: "explore" });
		}
		if (n < hosts.length) steps.push({ card: hosts[n], type: "host" });
	}
	return steps;
}
