import { t } from "@lingui/core/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notifyError } from "@/components/error/notifyError";
import { API_BASE_URL } from "@/config";
import { ApiRequestError } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";

// AI models: which providers an account may use (set by dembrane staff) and which provider
// and model each job runs on (picked by the organisation's admins). Session-authenticated.

export type AiProvider = "scaleway" | "google";

/** The two jobs: turning recordings into text, and everything that reads the text. */
export type AiJob = "transcription" | "analysis";
export const AI_JOBS: readonly AiJob[] = ["transcription", "analysis"];

/**
 * The three models an account chooses: transcription, and the two tiers of analysis. The fast
 * model does the quick tasks (popcorn, summaries), the smart model chat and reports. Both
 * tiers run on the one provider chosen for analysis.
 */
export type AiSlot = "transcription" | "fast" | "smart";
export const AI_SLOTS: readonly AiSlot[] = ["transcription", "fast", "smart"];

/** The job a slot belongs to. */
export const jobOfSlot = (slot: AiSlot): AiJob =>
	slot === "transcription" ? "transcription" : "analysis";

/** The model ids each provider offers for each slot, from the deployment's config. */
export type AiModels = Partial<
	Record<AiProvider, Partial<Record<AiSlot, string[]>>>
>;

export interface AiChoice {
	provider: AiProvider;
	model: string | null;
}

/** One line of the change log. */
export type AiChange = {
	at: string;
	/** Made by dembrane staff. */
	staff: boolean;
	by: string | null;
	why: string | null;
} & (
	| { kind: "allowed" | "disallowed"; provider: AiProvider }
	| { kind: "changed"; slot: AiSlot; from: AiChoice; to: AiChoice }
);

/** What a Google model would cost the account, in micro-euros; the screen rounds. */
export interface AiModelCost {
	/** Transcription: one hour of audio on the model. */
	per_hour_micro_eur: number | null;
	/** The account's last 30 days of use on the model; null with no use. */
	month_micro_eur: number | null;
}

/** Per slot, the cost of each Google model by id. */
export type AiModelCosts = Partial<
	Record<AiSlot, Record<string, AiModelCost | undefined>>
>;

export interface AiSetting {
	/** The providers this deployment has. */
	available: AiProvider[];
	/** What the account may use for each job. */
	enabled: Record<AiJob, AiProvider[]>;
	/** What each job uses. */
	defaults: Record<AiJob, AiProvider>;
	models?: AiModels;
	/** The model each slot runs on under its job's default provider; absent from older responses. */
	chosen_models?: Partial<Record<AiSlot, string | null>>;
	/** What each Google model would cost the account; absent from older responses. */
	model_costs?: AiModelCosts;
}

export interface OrgAiProviders extends AiSetting {
	can_change: boolean;
	history: AiChange[];
	/** When the account last asked about a provider. */
	asked?: Partial<Record<AiProvider, string>>;
}

class AiProviderError extends ApiRequestError {}

export const aiRequest = async <T>(
	path: string,
	init: RequestInit = {},
): Promise<T> => {
	const response = await staffFetch(`${API_BASE_URL}${path}`, {
		credentials: "include",
		...init,
		headers: {
			...(init.body ? { "Content-Type": "application/json" } : {}),
			...(init.headers ?? {}),
		},
	});
	if (!response.ok) {
		const data = await response.json().catch(() => ({}));
		throw new AiProviderError(response.status, data);
	}
	return response.json();
};

export const orgKey = (orgId: string) =>
	["v2", "ai-providers", "org", orgId] as const;

export const useOrgAiProvidersQuery = (orgId: string) =>
	useQuery({
		queryFn: () => aiRequest<OrgAiProviders>(`/v2/orgs/${orgId}/ai-providers`),
		queryKey: orgKey(orgId),
		staleTime: 30_000,
	});

export const useChooseAiModelsMutation = (orgId: string) => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (choices: AiChoices & { why?: string }) =>
			aiRequest<OrgAiProviders>(`/v2/orgs/${orgId}/ai-providers`, {
				body: JSON.stringify(choicesBody(choices, choices.why)),
				method: "PUT",
			}),
		onError: (error: Error) => {
			void notifyError(error);
		},
		onSuccess: (data) => {
			queryClient.setQueryData(orgKey(orgId), data);
		},
	});
};

export const providerName = (p: AiProvider): string =>
	p === "google" ? "Google Cloud" : "Scaleway";

const MICRO = 1_000_000;

const euros = (value: number, locale: string, cents: boolean): string =>
	new Intl.NumberFormat(locale, {
		currency: "EUR",
		maximumFractionDigits: cents ? 2 : 0,
		minimumFractionDigits: cents ? 2 : 0,
		style: "currency",
	}).format(value);

/**
 * The cost lines of a Google model card, in the terms a person pays by: an hour of audio
 * (transcription) to the cent, and "~€x at last month's usage" to the whole euro, "under" one.
 * What Google charges us, with no margin. A line the figures cannot make is absent: no use last
 * month, no monthly line.
 */
export const modelCostLines = (
	cost: AiModelCost | undefined,
	slot: AiSlot,
	locale: string,
): { rate?: string; month?: string } => {
	if (!cost) return {};
	const out: { rate?: string; month?: string } = {};
	if (slot === "transcription" && cost.per_hour_micro_eur !== null) {
		const price = euros(cost.per_hour_micro_eur / MICRO, locale, true);
		out.rate = t`${price} / hr`;
	}
	if (cost.month_micro_eur !== null) {
		if (cost.month_micro_eur < MICRO) {
			const price = euros(1, locale, false);
			out.month = t`Under ${price} at last month's usage`;
		} else {
			const price = euros(
				Math.round(cost.month_micro_eur / MICRO),
				locale,
				false,
			);
			out.month = t`~${price} at last month's usage`;
		}
	}
	return out;
};

/** Billed apart from the plan, so choosing it is confirmed. */
export const isPaidSeparately = (p: AiProvider): boolean => p === "google";

/** Who the provider is and where it runs its data centres. */
export const providerFacts = (p: AiProvider): string =>
	p === "google"
		? t`American company, data centres in the EU`
		: t`European company, data centres in Paris`;

/** The parts of the AI models area, one page each. Both tiers of analysis share one page. */
export type AiPart = "overview" | "transcription" | "analysis" | "changes";
export const AI_PARTS: readonly AiPart[] = [
	"overview",
	"transcription",
	"analysis",
	"changes",
];

// Fast model and Smart model were pages of their own once; their old addresses land on Analysis.
const OLD_PARTS: Readonly<Record<string, AiPart>> = {
	fast: "analysis",
	smart: "analysis",
};

/** The part a path segment names; the overview when it names none. */
export const aiPartOf = (segment: string | undefined): AiPart =>
	AI_PARTS.find((part) => part === segment) ??
	(segment ? OLD_PARTS[segment] : undefined) ??
	"overview";

/** The part of the area where a slot is changed. */
export const aiPartOfSlot = (slot: AiSlot): AiPart =>
	slot === "transcription" ? "transcription" : "analysis";

/** The page of a part, under the organisation's settings. */
export const aiPartPath = (orgId: string, part: AiPart): string =>
	`/o/${orgId}/settings/ai-models${part === "overview" ? "" : `/${part}`}`;

/** A job's name where a provider is moved for the whole job. */
export const jobName = (job: AiJob): string =>
	job === "transcription" ? t`Transcription` : t`Analysis`;

export const slotName = (slot: AiSlot): string =>
	slot === "transcription"
		? t`Transcription`
		: slot === "fast"
			? t`Fast model`
			: t`Smart model`;

/** The heading and browser title of a part. */
export const aiPartTitle = (part: AiPart): string =>
	part === "overview"
		? t`AI models`
		: part === "changes"
			? t`Change log`
			: part === "analysis"
				? jobName("analysis")
				: jobName("transcription");

/** One plain line on what transcription is used for. */
export const transcriptionUse = (): string => t`Turns recordings into text.`;

/**
 * What each tier of analysis powers, in the names the app shows for the features. Read off
 * the model group each feature asks for (platform: the callers of multi_modal_fast and
 * text_fast for fast, of multi_modal_pro for smart); a call that carries audio counts as
 * transcription, and the final edit and interface translation are no feature of a project.
 */
export const slotFeatures = (slot: "fast" | "smart"): string[] =>
	slot === "fast"
		? [
				t`Popcorn`,
				t`Map and fact-checks`,
				t`Canvas and host guide`,
				t`conversation titles and tags`,
				t`chat titles and suggestions`,
				t`project setup suggestions`,
			]
		: [
				t`Ask`,
				t`conversation summaries`,
				t`reports`,
				t`Explore in the portal`,
				t`Verify`,
			];

// The names people know the models by; an id not listed shows as itself.
const MODEL_NAMES: Record<string, string> = {
	"deepseek-v4.1-flash-1017": "DeepSeek V4.1 Flash",
	"gemini-3.8-flash": "Gemini 3.8 Flash",
	"gemini-4-carbon": "Gemini 4 Carbon",
	"gemini-4-hydrogen": "Gemini 4 Hydrogen",
	"gemini-4-neon": "Gemini 4 Neon",
	"glm-5.3": "GLM 5.3",
	"mistral-medium-3.5-128b": "Mistral Medium 3.5",
	"qwen3.5-397b-a17b": "Qwen3.5 397B",
	"whisper-large-v3": "Whisper large v3",
};

export const modelName = (id: string): string => MODEL_NAMES[id] ?? id;

export const modelsFor = (
	models: AiModels | undefined,
	provider: AiProvider,
	slot: AiSlot,
): string[] => models?.[provider]?.[slot] ?? [];

/** The provider with the model it runs for the slot; a change of provider takes its first. */
export const choiceOf = (
	models: AiModels | undefined,
	provider: AiProvider,
	slot: AiSlot,
): AiChoice => ({
	model: modelsFor(models, provider, slot)[0] ?? null,
	provider,
});

/** The saved choice for a slot: its job's default provider with the stored model, else the first the catalog lists. */
export const savedChoice = (setting: AiSetting, slot: AiSlot): AiChoice => {
	const provider = setting.defaults[jobOfSlot(slot)];
	const stored = setting.chosen_models?.[slot];
	return {
		model:
			stored && modelsFor(setting.models, provider, slot).includes(stored)
				? stored
				: choiceOf(setting.models, provider, slot).model,
		provider,
	};
};

/** A provider and model for each slot; both tiers of analysis share one provider. */
export type AiChoices = Record<AiSlot, AiChoice>;

export const savedChoices = (setting: AiSetting): AiChoices => ({
	fast: savedChoice(setting, "fast"),
	smart: savedChoice(setting, "smart"),
	transcription: savedChoice(setting, "transcription"),
});

/**
 * The choices after picking `choice` for a slot. A new provider for either tier moves both
 * tiers to it, each on that provider's first model, since a model belongs to its provider.
 */
export const withPick = (
	models: AiModels | undefined,
	current: AiChoices,
	slot: AiSlot,
	choice: AiChoice,
): AiChoices => {
	if (slot === "transcription") return { ...current, transcription: choice };
	const moved = choice.provider !== current[slot].provider;
	const other: AiSlot = slot === "fast" ? "smart" : "fast";
	return {
		...current,
		[other]: moved ? choiceOf(models, choice.provider, other) : current[other],
		[slot]: choice,
	};
};

/** The request body of a save: a provider and model for transcription, a provider with a fast and a smart model for analysis. */
export const choicesBody = (c: AiChoices, why?: string) => ({
	analysis: {
		fast: c.fast.model,
		provider: c.fast.provider,
		smart: c.smart.model,
	},
	transcription: c.transcription,
	...(why?.trim() && { why: why.trim() }),
});

// English reads day first.
const dayFirst = (locale: string): string =>
	locale.startsWith("en") ? "en-GB" : locale;

/** "14 Dec". */
export const formatDay = (iso: string, locale: string): string =>
	new Intl.DateTimeFormat(dayFirst(locale), {
		day: "numeric",
		month: "short",
	}).format(new Date(iso));

/** "11 Dec 2026, 00:00", in the reader's own time zone. */
export const formatDayTime = (iso: string, locale: string): string =>
	new Intl.DateTimeFormat(dayFirst(locale), {
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		month: "short",
		year: "numeric",
	}).format(new Date(iso));
