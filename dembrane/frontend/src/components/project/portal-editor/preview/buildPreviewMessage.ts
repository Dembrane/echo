import type { VerificationTopicsResponse } from "@/lib/api";
import { localeForLanguage } from "@/lib/locale";
import {
	LEGAL_BASES,
	LIMITS,
	PREVIEW_LANGUAGES,
	PREVIEW_MESSAGE,
	PREVIEW_VERSION,
	type PreviewHighlight,
	type PreviewMessage,
	type PreviewProject,
	type PreviewResult,
	type PreviewScreen,
	TUTORIAL_SLUGS,
	webUrl,
} from "@/lib/portalPreview/protocol";
import {
	DEFAULT_RECEIPT_TEMPLATE,
	RECEIPT_FIELD_LABEL_MAX,
	RECEIPT_FIELDS_MAX,
	RECEIPT_PROMPT_MAX,
} from "@/lib/receiptTemplate";
import type {
	CardImage,
	ExploreBehavior,
	PortalCardPlan,
	PortalCardSettings,
} from "@/lib/talkCards";
import { MAX_EXPLORE_ROUNDS } from "@/lib/talkCards";
import type { PortalFormValues } from "../portalForm";
import { promptOf, promptSuggestions } from "../sections/explorePrompts";
import type { CardSelection } from "../sections/types";
import { exampleResult, exploreCardExample } from "./examples";

export interface PreviewLegal {
	legal_basis: string | null | undefined;
	privacy_policy_url: string | null | undefined;
	organiser_name: string | null | undefined;
}

interface Input {
	eventRequired?: boolean;
	card?: CardSelection;
	images?: Record<string, string | null | undefined>;
	values: PortalFormValues;
	tags: readonly { id: string; text: string | null }[];
	legal: PreviewLegal | null;
	topics: VerificationTopicsResponse | undefined;
	screen: PreviewScreen;
	highlight: PreviewHighlight | null;
	/**
	 * A real result from "Try it" (ECHO-1061), for the Explore reply or the Verify draft.
	 * Otherwise each shows the hand-written example for the mode or the first chosen topic.
	 */
	tried?: { kind: "explore" | "verify"; result: PreviewResult } | null;
	/** Counts the host's moves; a new one starts the screen again (see PreviewMessage). */
	reset?: number;
}

/** Only a card's public timing and preview pixels cross the iframe boundary. */
function previewPlan(
	cards: PortalCardSettings,
	images: Input["images"],
): PortalCardPlan {
	const picture = ({ id, alt, data }: CardImage) => {
		const source = data ?? images?.[id];
		return { alt, id, ...(source ? { data: source } : {}) };
	};
	return {
		...(cards.hosts && { hosts: cards.hosts }),
		...(cards.journey && { journey: cards.journey }),
		explore: cards.explore.map(({ id, rounds, endsAt, duration, image }) => ({
			endsAt,
			...(duration && { duration }),
			id,
			rounds,
			...(image && { image: picture(image) }),
		})),
		hostImages: cards.hostImages.map(({ index, imageOnly, image }) => ({
			image: picture(image),
			imageOnly,
			index,
		})),
	};
}

const cut = (s: string | null | undefined, max: number) =>
	(s ?? "").slice(0, max);

/**
 * What the dashboard sends the portal preview (ECHO-1060): the host's values as they are
 * now, saved or not, shaped to the protocol's limits, so the portal's check never refuses
 * a message the dashboard meant to send.
 */
export function buildPreviewMessage({
	card,
	images,
	values,
	tags,
	legal,
	topics,
	screen,
	eventRequired,
	highlight,
	tried,
	reset = 0,
}: Input): PreviewMessage {
	const language = (PREVIEW_LANGUAGES as readonly string[]).includes(
		values.language,
	)
		? (values.language as PreviewProject["language"])
		: "en";
	const locale = localeForLanguage(language);
	const tutorial = TUTORIAL_SLUGS.find(
		(s) => s === values.default_conversation_tutorial_slug,
	);
	const basis = (LEGAL_BASES as readonly string[]).includes(
		legal?.legal_basis ?? "",
	)
		? (legal?.legal_basis as PreviewProject["legal_basis"])
		: "client-managed";
	const policy = legal?.privacy_policy_url ?? null;
	const receipt = values.receipt_template ?? DEFAULT_RECEIPT_TEMPLATE;
	const project: PreviewProject = {
		anonymize_transcripts: values.anonymize_transcripts,
		conversation_ask_for_participant_name_label: cut(
			values.conversation_ask_for_participant_name_label,
			LIMITS.label,
		),
		default_conversation_ask_for_participant_email:
			values.default_conversation_ask_for_participant_email,
		default_conversation_ask_for_participant_name:
			values.default_conversation_ask_for_participant_name,
		default_conversation_description: cut(
			values.default_conversation_description,
			LIMITS.longText,
		),
		default_conversation_finish_text: cut(
			values.default_conversation_finish_text,
			LIMITS.longText,
		),
		default_conversation_title: cut(
			values.default_conversation_title,
			LIMITS.title,
		),
		default_conversation_tutorial_slug: tutorial ?? "none",
		explore_card_positions: values.explore_card_positions,
		is_receipt_map_shared: values.is_receipt_map_shared,
		...(values.portal_card_settings && {
			portal_card_plan: previewPlan(values.portal_card_settings, images),
		}),
		is_dembrane_event_cta_enabled:
			eventRequired || values.is_dembrane_event_cta_enabled,
		is_get_reply_enabled: values.is_get_reply_enabled,
		is_project_invite_enabled: values.is_project_invite_enabled,
		is_project_notification_subscription_allowed:
			values.is_project_notification_subscription_allowed,
		is_verify_enabled: values.is_verify_enabled,
		is_verify_on_finish_enabled: values.is_verify_on_finish_enabled,
		language,
		legal_basis: basis,
		organiser_name: legal?.organiser_name
			? cut(legal.organiser_name, LIMITS.title)
			: null,
		privacy_policy_url: webUrl(policy),
		receipt_template: {
			demographics: {
				fields: receipt.demographics.fields
					.slice(0, RECEIPT_FIELDS_MAX)
					.map((f) => ({
						key: cut(f.key, LIMITS.label),
						label: cut(f.label, RECEIPT_FIELD_LABEL_MAX),
					})),
				on: receipt.demographics.on,
			},
			popcorns: {
				...receipt.popcorns,
				prompt: receipt.popcorns.prompt
					? cut(receipt.popcorns.prompt, RECEIPT_PROMPT_MAX)
					: null,
			},
			summary: receipt.summary,
			title: {
				...receipt.title,
				prompt: receipt.title.prompt
					? cut(receipt.title.prompt, RECEIPT_PROMPT_MAX)
					: null,
			},
			v: 1,
		},
		tags: tags.slice(0, LIMITS.tags).map((tag) => ({
			id: cut(tag.id, LIMITS.tagText),
			text: cut(tag.text, LIMITS.tagText),
		})),
	};

	const selected = new Set(values.verification_topics ?? []);
	const previewTopics = (topics?.available_topics ?? [])
		.filter((topic) => selected.has(topic.key))
		.slice(0, LIMITS.topics)
		.map((topic) => ({
			key: cut(topic.key, LIMITS.label),
			label: cut(
				topic.translations?.[locale]?.label ??
					topic.translations?.["en-US"]?.label ??
					topic.key,
				LIMITS.title,
			),
		}));

	// Both, whichever screen is open: the host can click through to either (ECHO-1062).
	const modules = values.portal_card_settings?.explore;
	const suggestions = modules?.length ? promptSuggestions() : [];
	const sampleFor = (behavior: ExploreBehavior, i: number) => {
		const prompt = promptOf(behavior);
		const suggestion = suggestions.find((s) => s.prompt === prompt);
		return exploreCardExample(language, suggestion?.key ?? "default", i);
	};
	const cardExamples = modules?.map((c) =>
		Array.from(
			{ length: c.endsAt || c.duration ? MAX_EXPLORE_ROUNDS : c.rounds },
			(_, i) =>
				sampleFor(
					{
						...c,
						...(!c.endsAt && !c.duration ? c.overrides?.[i + 1] : {}),
					},
					i,
				),
		),
	);
	const selectedModule =
		modules?.findIndex((c) => card?.id.startsWith(`${c.id}/`)) ?? -1;
	const focus = modules?.[selectedModule];
	// Default previews the shared instruction, even if card 1 has its own.
	const sample =
		focus && !card?.round
			? sampleFor(focus, 0)
			: cardExamples?.[Math.max(0, selectedModule)]?.[(card?.round ?? 1) - 1];
	const explore =
		tried?.kind === "explore"
			? tried.result
			: exampleResult(
					"explore",
					card?.mode ??
						values.portal_card_settings?.explore[0]?.mode ??
						values.get_reply_mode,
					language,
				);
	const verify =
		tried?.kind === "verify"
			? tried.result
			: exampleResult("verify", previewTopics[0]?.key ?? "heard", language);

	return {
		explore:
			sample && tried?.kind !== "explore"
				? { ...explore, text: sample }
				: explore,
		...(card && { cardStep: card.step }),
		...(card?.round && { cardRound: card.round }),
		...(cardExamples && { cardExamples }),
		highlight,
		project,
		reset,
		screen,
		topics: previewTopics,
		type: PREVIEW_MESSAGE,
		verify,
		version: PREVIEW_VERSION,
	};
}
