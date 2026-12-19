import {
	type CardImage,
	type ExploreSettings,
	type HostSettings,
	hostCardsOf,
	type JourneySettings,
	type PortalCardSettings,
	parseTalkCards,
	serializeTalkCards,
	talkSteps,
} from "@/lib/talkCards";
import type { PortalFormValues } from "../portalForm";
import { asCustom } from "./explorePrompts";

interface Row {
	id: string;
	host?: HostSettings;
	image?: CardImage;
	open?: boolean;
	inherited?: boolean;
}

export type CardRow = Row &
	(
		| { body: string; explore?: never }
		| { body: null; explore: ExploreSettings }
	);

export const hostRow = (body: string, image?: CardImage): CardRow => ({
	body,
	id: crypto.randomUUID(),
	image,
});

// Initialise the old project's existing steps from its original prompt and scope.
// Newly added cards are independent. Unused legacy settings stay untouched.
export function exploreRow(
	values: PortalFormValues,
	inherit: boolean,
	open = false,
): CardRow {
	const mode = values.get_reply_mode;
	const defaults: ExploreSettings = {
		crossPollination: inherit && values.is_get_reply_cross_pollination_enabled,
		endsAt: null,
		mode:
			inherit && (mode === "custom" || mode === "brainstorm")
				? mode
				: "summarize",
		prompt: inherit ? values.get_reply_prompt : "",
		rounds: 1,
	};
	return {
		body: null,
		explore: asCustom(defaults),
		id: crypto.randomUUID(),
		open,
	};
}

export function editorRows(v: PortalFormValues, openFirst = false): CardRow[] {
	const settings = v.portal_card_settings;
	const hosts = hostCardsOf(v.default_conversation_description, settings);
	return talkSteps(hosts, v.is_get_reply_enabled, v.explore_card_positions).map(
		(step) => {
			if (step.type === "host") {
				const { host, image, body } = step.card;
				return host ? { body, host, id: host.id, image } : hostRow(body, image);
			}
			const saved = settings?.explore[step.index];
			const open = openFirst && step.index === 0;
			if (!saved) return { ...exploreRow(v, true, open), inherited: true };
			const { id, image, ...explore } = saved;
			return { body: null, explore, id, image, open };
		},
	);
}

export const hasContent = (row: CardRow) =>
	row.body === null || !!row.image || !!row.body.trim();

export function cardFields(
	rows: CardRow[],
	values: PortalFormValues,
	journey: JourneySettings | undefined = values.portal_card_settings?.journey,
) {
	const bodies: string[] = [];
	const positions: number[] = [];
	const settings: PortalCardSettings = { explore: [], hostImages: [] };
	let hostIndex = 0;
	for (const row of rows) {
		if (row.body === null) {
			positions.push(hostIndex);
			settings.explore.push({
				...row.explore,
				id: row.id,
				...(row.image && { image: row.image }),
			});
		} else if (hasContent(row)) {
			if (row.host) {
				settings.hosts ??= [];
				settings.hosts.push({
					...row.host,
					id: row.id,
					index: hostIndex,
				});
			}
			const text = row.body.trim();
			if (text) bodies.push(text);
			if (row.image)
				settings.hostImages.push({
					image: row.image,
					imageOnly: !text,
					index: hostIndex,
				});
			hostIndex++;
		}
	}
	if (journey) {
		const retain = new Set([
			"title",
			"summary",
			"popcorns",
			"demographics",
			...(settings.hosts ?? []).filter((h) => h.verify).map((h) => h.id),
		]);
		settings.journey = {
			...journey,
			order: journey.order.filter((id) => retain.has(id)),
			receipt: true,
		};
	}
	const existing = parseTalkCards(values.default_conversation_description);
	const description =
		existing.length === bodies.length &&
		existing.every((c, i) => c.body === bodies[i])
			? values.default_conversation_description
			: serializeTalkCards(bodies);
	return {
		default_conversation_description: description,
		explore_card_positions: positions.length ? positions : null,
		is_get_reply_enabled: positions.length > 0,
		portal_card_settings:
			settings.journey ||
			settings.hosts?.length ||
			settings.hostImages.length ||
			rows.some((row) => row.body === null && (!row.inherited || row.image))
				? settings
				: null,
	};
}

/** Strip bytes the server already holds. A pending upload stays in the queue
 * until its save succeeds, even when another edit arrives while it is in flight. */
export function cardImageDelta(
	next: PortalCardSettings,
	saved: PortalCardSettings | null | undefined,
): PortalCardSettings {
	if (!saved) return next;
	const known = new Set([
		...saved.explore.map((c) => c.image?.id),
		...saved.hostImages.map((h) => h.image.id),
	]);
	const ref = (image: CardImage) =>
		known.has(image.id) ? { alt: image.alt, id: image.id } : image;
	return {
		...next,
		explore: next.explore.map((c) =>
			c.image ? { ...c, image: ref(c.image) } : c,
		),
		hostImages: next.hostImages.map((h) => ({ ...h, image: ref(h.image) })),
	};
}
