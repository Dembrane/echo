/**
 * The portal preview's messages (ECHO-1060), shared by the dashboard, which sends a host's
 * unsaved values, and the portal, which shows them in a participant screen.
 *
 * Both ends check the other's origin against the configured dashboard and portal URLs and
 * read nothing else. Everything a message carries is untrusted: parsePreviewMessage keeps
 * only the known fields, each with its type and a length cap, and the portal renders them as
 * text (React escapes them; Markdown fields go through the same renderer as the live portal,
 * which renders no raw HTML).
 */

import { z } from "zod";
import {
	PROJECT_LANGUAGE_CODES,
	type ProjectLanguageCode,
} from "@/components/project/projectLanguage";
import {
	RECEIPT_FIELD_LABEL_MAX,
	RECEIPT_FIELDS_MAX,
	RECEIPT_KINDS,
	RECEIPT_PROMPT_MAX,
	type ReceiptTemplate,
} from "@/lib/receiptTemplate";
import type { PortalCardPlan } from "@/lib/talkCards";

export const PREVIEW_MESSAGE = "dembrane:portal-preview";
export const PREVIEW_READY = "dembrane:portal-preview-ready";
export const PREVIEW_VERSION = 3;

/** The participant screens the preview can show. */
export const PREVIEW_SCREENS = [
	"landing",
	"tutorial",
	"privacy",
	"form",
	"recording",
	"explore",
	"verify-deck",
	"finish",
	"receipt",
	"map",
] as const;
export type PreviewScreen = (typeof PREVIEW_SCREENS)[number];

/** Parts of a screen the open option changes: the preview outlines the first one shown. */
export const PREVIEW_HIGHLIGHTS = [
	"title",
	"description",
	"instructions",
	"tutorial",
	"privacy",
	"name",
	"tags",
	"explore",
	"verify-title",
	"verify-summary",
	"verify-who",
	"verify-moments",
	"finish-text",
	"notifications",
	"event-cta",
] as const;
export type PreviewHighlight = (typeof PREVIEW_HIGHLIGHTS)[number];

/** The project languages, each of which the preview can show. */
export const PREVIEW_LANGUAGES = PROJECT_LANGUAGE_CODES;

/** The tutorial cards a portal can show before recording; "none" shows none. */
export const TUTORIAL_SLUGS = ["none", "basic", "advanced"] as const;

export const LEGAL_BASES = [
	"client-managed",
	"consent",
	"dembrane-events",
] as const;

/** What a participant screen reads from the project, and nothing more. */
export interface PreviewProject {
	language: ProjectLanguageCode;
	default_conversation_title: string;
	default_conversation_description: string;
	default_conversation_finish_text: string;
	default_conversation_tutorial_slug: (typeof TUTORIAL_SLUGS)[number];
	default_conversation_ask_for_participant_name: boolean;
	conversation_ask_for_participant_name_label: string;
	default_conversation_ask_for_participant_email: boolean;
	is_project_notification_subscription_allowed: boolean;
	is_dembrane_event_cta_enabled: boolean;
	is_get_reply_enabled: boolean;
	explore_card_positions?: number[] | null;
	portal_card_plan?: PortalCardPlan;
	is_project_invite_enabled?: boolean;
	is_verify_enabled: boolean;
	is_verify_on_finish_enabled: boolean;
	anonymize_transcripts: boolean;
	is_receipt_map_shared: boolean;
	legal_basis: (typeof LEGAL_BASES)[number];
	privacy_policy_url: string | null;
	organiser_name: string | null;
	tags: { id: string; text: string }[];
	/** The receipt's cards, as the host has them now: possibly mid-edit. */
	receipt_template: ReceiptTemplate;
}

export interface PreviewTopic {
	key: string;
	/** The topic's name in the portal's language. */
	label: string;
}

/**
 * A result shown in place of a model's: a hand-written example, or a real model result
 * from "Try it" (ECHO-1061) with source "model".
 */
export interface PreviewResult {
	source: "example" | "model";
	/** The Verify topic or Explore mode it belongs to. */
	key: string;
	text: string;
}

export interface PreviewMessage {
	type: typeof PREVIEW_MESSAGE;
	version: typeof PREVIEW_VERSION;
	screen: PreviewScreen;
	project: PreviewProject;
	/** The Verify topics participants can choose, in order. */
	topics: PreviewTopic[];
	/**
	 * The Explore reply and the Verify draft the screens show, whichever screen is open, so
	 * the host can click through to either (ECHO-1062).
	 */
	explore: PreviewResult | null;
	cardStep?: number;
	cardRound?: number;
	cardExamples?: string[][];
	verify: PreviewResult | null;
	highlight: PreviewHighlight | null;
	/**
	 * Counts the host's moves in the editor (opening or editing an option, picking a screen,
	 * trying a setting, ECHO-1062). A new count starts the screen again, so the phone returns
	 * to it after the host clicked onward inside it.
	 */
	reset: number;
}

export const LIMITS = {
	label: 80,
	longText: 20_000,
	tags: 100,
	tagText: 200,
	title: 500,
	topics: 50,
	url: 2_000,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

const text = (v: unknown, max: number): string | null =>
	typeof v === "string" && v.length <= max ? v : null;

const oneOf = <T extends string>(v: unknown, values: readonly T[]): T | null =>
	typeof v === "string" && (values as readonly string[]).includes(v)
		? (v as T)
		: null;

/**
 * The value when it is an http or https address within the URL cap, the only links the
 * preview shows; null for anything else. Both ends use it: the dashboard on what it sends,
 * the portal on what it receives.
 */
export const webUrl = (v: unknown): string | null => {
	const s = text(v, LIMITS.url);
	if (!s) return null;
	try {
		const url = new URL(s);
		return url.protocol === "https:" || url.protocol === "http:" ? s : null;
	} catch {
		return null;
	}
};

const BOOLEAN_FIELDS = [
	"default_conversation_ask_for_participant_name",
	"default_conversation_ask_for_participant_email",
	"is_project_notification_subscription_allowed",
	"is_dembrane_event_cta_enabled",
	"is_get_reply_enabled",
	"is_verify_enabled",
	"is_verify_on_finish_enabled",
	"anonymize_transcripts",
	"is_receipt_map_shared",
] as const;

/**
 * The template's shape and caps only. A template the host is still completing ("Who took
 * part" on before its first field) is shown as it is, so the phone follows the typing.
 */
function parseReceiptTemplate(v: unknown): ReceiptTemplate | null {
	if (!isRecord(v) || v.v !== 1) return null;
	const { title, summary, demographics, popcorns } = v;
	if (
		!isRecord(title) ||
		!isRecord(summary) ||
		!isRecord(demographics) ||
		!isRecord(popcorns)
	)
		return null;
	const prompt = (p: unknown) =>
		p === null ? null : text(p, RECEIPT_PROMPT_MAX);
	const titlePrompt = prompt(title.prompt);
	const popcornPrompt = prompt(popcorns.prompt);
	if (
		typeof title.on !== "boolean" ||
		typeof summary.on !== "boolean" ||
		typeof demographics.on !== "boolean" ||
		typeof popcorns.on !== "boolean" ||
		(title.prompt !== null && titlePrompt === null) ||
		(popcorns.prompt !== null && popcornPrompt === null) ||
		!Array.isArray(demographics.fields) ||
		demographics.fields.length > RECEIPT_FIELDS_MAX ||
		!Array.isArray(popcorns.kinds)
	)
		return null;
	const fields: ReceiptTemplate["demographics"]["fields"] = [];
	for (const f of demographics.fields) {
		if (!isRecord(f)) return null;
		const key = text(f.key, LIMITS.label);
		const label = text(f.label, RECEIPT_FIELD_LABEL_MAX);
		if (key === null || label === null) return null;
		fields.push({ key, label });
	}
	const kinds = RECEIPT_KINDS.filter((k) =>
		(popcorns.kinds as unknown[]).includes(k),
	);
	return {
		demographics: { fields, on: demographics.on },
		popcorns: { kinds, on: popcorns.on, prompt: popcornPrompt },
		summary: { on: summary.on },
		title: { on: title.on, prompt: titlePrompt },
		v: 1,
	};
}

const previewImage = z
	.object({
		alt: z.string().max(500),
		data: z
			.string()
			.max(690_000)
			.regex(/^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+=*$/)
			.optional(),
		id: z.string().uuid(),
	})
	.strict();
const hostIdentity = {
	id: z.string().uuid(),
	index: z.number().int().min(0).max(10_000),
};
const cardPlan = z
	.object({
		explore: z
			.array(
				z
					.object({
						duration: z
							.object({
								from: z.enum(["recording", "open"]),
								minutes: z.number().int().min(1).max(1440),
							})
							.strict()
							.optional(),
						endsAt: z.string().datetime().nullable(),
						id: z.string().uuid(),
						image: previewImage.optional(),
						rounds: z.number().int().min(1).max(5),
					})
					.strict(),
			)
			.max(5),
		hostImages: z
			.array(
				z
					.object({
						image: previewImage,
						imageOnly: z.boolean(),
						index: z.number().int().min(0).max(10_000),
					})
					.strict(),
			)
			.max(12),
		hosts: z
			.array(
				z.discriminatedUnion("kind", [
					z
						.object({
							...hostIdentity,
							kind: z.literal("question"),
							verify: z.enum(["answer", "points"]).nullable(),
						})
						.strict(),
					z
						.object({
							...hostIdentity,
							fields: z
								.array(
									z
										.object({
											key: z.string().max(40),
											label: z.string().max(60),
										})
										.strict(),
								)
								.max(8),
							kind: z.literal("demographics"),
							verify: z.literal("fields").nullable(),
						})
						.strict(),
				]),
			)
			.max(12)
			.optional(),
		journey: z
			.object({
				map: z.boolean(),
				order: z.array(z.string().max(36)).max(16),
				receipt: z.boolean(),
				recordAnother: z.boolean().optional(),
				sessionQr: z.boolean().optional(),
				thankYouSubtitle: z.string().max(1000).optional(),
				thankYouTitle: z.string().max(180).optional(),
			})
			.strict()
			.optional(),
	})
	.strict();

function parseProject(v: unknown): PreviewProject | null {
	if (!isRecord(v)) return null;
	const language = oneOf(v.language, PREVIEW_LANGUAGES);
	const tutorial = oneOf(v.default_conversation_tutorial_slug, TUTORIAL_SLUGS);
	const legal = oneOf(v.legal_basis, LEGAL_BASES);
	const title = text(v.default_conversation_title, LIMITS.title);
	const description = text(v.default_conversation_description, LIMITS.longText);
	const finish = text(v.default_conversation_finish_text, LIMITS.longText);
	const nameLabel = text(
		v.conversation_ask_for_participant_name_label,
		LIMITS.label,
	);
	const policy =
		v.privacy_policy_url === null ? null : webUrl(v.privacy_policy_url);
	const organiser =
		v.organiser_name === null ? null : text(v.organiser_name, LIMITS.title);
	if (
		!language ||
		!tutorial ||
		!legal ||
		title === null ||
		description === null ||
		finish === null ||
		nameLabel === null ||
		(v.privacy_policy_url !== null && policy === null) ||
		(v.organiser_name !== null && organiser === null)
	)
		return null;
	const booleans: Partial<Record<(typeof BOOLEAN_FIELDS)[number], boolean>> =
		{};
	for (const key of BOOLEAN_FIELDS) {
		if (typeof v[key] !== "boolean") return null;
		booleans[key] = v[key] as boolean;
	}
	const plan = cardPlan.optional().safeParse(v.portal_card_plan);
	if (!plan.success) return null;
	const positions = v.explore_card_positions;
	if (
		positions != null &&
		(!Array.isArray(positions) ||
			positions.length > 5 ||
			positions.some(
				(n, i) =>
					!Number.isSafeInteger(n) || n < 0 || (i > 0 && n < positions[i - 1]),
			))
	)
		return null;
	if (
		v.is_project_invite_enabled !== undefined &&
		typeof v.is_project_invite_enabled !== "boolean"
	)
		return null;
	const receiptTemplate = parseReceiptTemplate(v.receipt_template);
	if (!receiptTemplate) return null;
	if (!Array.isArray(v.tags) || v.tags.length > LIMITS.tags) return null;
	const tags: PreviewProject["tags"] = [];
	for (const tag of v.tags) {
		if (!isRecord(tag)) return null;
		const id = text(tag.id, LIMITS.tagText);
		const tagText = text(tag.text, LIMITS.tagText);
		if (id === null || tagText === null) return null;
		tags.push({ id, text: tagText });
	}
	return {
		...(booleans as Pick<PreviewProject, (typeof BOOLEAN_FIELDS)[number]>),
		conversation_ask_for_participant_name_label: nameLabel,
		default_conversation_description: description,
		default_conversation_finish_text: finish,
		default_conversation_title: title,
		default_conversation_tutorial_slug: tutorial,
		language,
		legal_basis: legal,
		organiser_name: organiser,
		privacy_policy_url: policy,
		receipt_template: receiptTemplate,
		...(plan.data && { portal_card_plan: plan.data }),
		...(positions !== undefined ? { explore_card_positions: positions } : {}),
		...(v.is_project_invite_enabled !== undefined
			? { is_project_invite_enabled: v.is_project_invite_enabled }
			: {}),
		tags,
	};
}

function parseTopics(v: unknown): PreviewTopic[] | null {
	if (!Array.isArray(v) || v.length > LIMITS.topics) return null;
	const out: PreviewTopic[] = [];
	for (const topic of v) {
		if (!isRecord(topic)) return null;
		const key = text(topic.key, LIMITS.label);
		const label = text(topic.label, LIMITS.title);
		if (!key || label === null) return null;
		out.push({ key, label });
	}
	return out;
}

function parseResult(v: unknown): PreviewResult | null | undefined {
	if (v === null) return null;
	if (!isRecord(v)) return undefined;
	const source = oneOf(v.source, ["example", "model"] as const);
	const key = text(v.key, LIMITS.label);
	const body = text(v.text, LIMITS.longText);
	if (!source || !key || body === null) return undefined;
	return { key, source, text: body };
}

/** The message, when it is a well-formed preview message; null for anything else. */
export function parsePreviewMessage(data: unknown): PreviewMessage | null {
	if (!isRecord(data)) return null;
	if (data.type !== PREVIEW_MESSAGE || data.version !== PREVIEW_VERSION)
		return null;
	const screen = oneOf(data.screen, PREVIEW_SCREENS);
	const project = parseProject(data.project);
	const topics = parseTopics(data.topics);
	const cardStep = z
		.number()
		.int()
		.min(0)
		.max(10_006)
		.optional()
		.safeParse(data.cardStep);
	const cardRound = z
		.number()
		.int()
		.min(1)
		.max(5)
		.optional()
		.safeParse(data.cardRound);
	const examples = z
		.array(z.array(z.string().max(LIMITS.longText)).max(5))
		.max(5)
		.optional()
		.safeParse(data.cardExamples);
	if (!cardStep.success || !cardRound.success || !examples.success) return null;
	const explore = parseResult(data.explore);
	const verify = parseResult(data.verify);
	const highlight =
		data.highlight === null ? null : oneOf(data.highlight, PREVIEW_HIGHLIGHTS);
	if (!screen || !project || !topics) return null;
	if (explore === undefined || verify === undefined) return null;
	if (data.highlight !== null && highlight === null) return null;
	if (!Number.isSafeInteger(data.reset) || (data.reset as number) < 0)
		return null;
	return {
		explore,
		...(cardStep.data !== undefined && { cardStep: cardStep.data }),
		...(cardRound.data && { cardRound: cardRound.data }),
		...(examples.data && { cardExamples: examples.data }),
		highlight,
		project,
		reset: data.reset as number,
		screen,
		topics,
		type: PREVIEW_MESSAGE,
		verify,
		version: PREVIEW_VERSION,
	};
}

export function isReadyMessage(data: unknown): boolean {
	return isRecord(data) && data.type === PREVIEW_READY;
}

/** The origin of a configured base URL ("https://portal.dembrane.com"), or null. */
export function originOf(url: string): string | null {
	try {
		const origin = new URL(url).origin;
		return origin === "null" ? null : origin;
	} catch {
		return null;
	}
}
