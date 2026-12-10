// The responses of the AI models routes for the screenshots, in the service's own shapes:
// an account on Scaleway from the EU move of 11 Dec, then allowed Google Cloud on 14 Dec,
// after which its admin moves analysis there.
import type { AiChange, OrgAiProviders } from "@/components/ai-provider/hooks";
import * as fx from "@/features/accounts/contract/fixtures.gen";
import type { StaffAiProviders } from "@/features/accounts/staff/AiProviderSection";
import { costs } from "./aiProviderCosts.gen";

export const IDS = {
	org: fx.accountCard.organisation.id,
	workspace: "3b9a8c7d-6e5f-4d4c-b3a2-19080f7e6d5c",
};

const GEMINI = [
	"gemini-3.8-flash",
	"gemini-4-hydrogen",
	"gemini-4-neon",
	"gemini-4-carbon",
];

// What each Google model would cost this account: the real estimator over the price snapshot,
// for 84 audio hours and an analysis month that puts Gemini 3.8 Flash at about 17 euros as the
// fast model and 5 as the smart one (platform: bun scripts/ai-cost-fixture.ts).
const COSTS = costs;

const SCALEWAY_TEXT = [
	"deepseek-v4.1-flash-1017",
	"glm-5.3",
	"qwen3.5-397b-a17b",
	"mistral-medium-3.5-128b",
];

const SETTING = {
	available: ["scaleway", "google"],
	chosen_models: {
		fast: "deepseek-v4.1-flash-1017",
		smart: "glm-5.3",
		transcription: "whisper-large-v3",
	},
	defaults: { analysis: "scaleway", transcription: "scaleway" },
	enabled: { analysis: ["scaleway"], transcription: ["scaleway"] },
	model_costs: COSTS,
	models: {
		google: {
			fast: GEMINI,
			smart: GEMINI,
			transcription: GEMINI,
		},
		scaleway: {
			// DeepSeek leads the fast list, GLM the smart one.
			fast: SCALEWAY_TEXT,
			smart: ["glm-5.3", ...SCALEWAY_TEXT.filter((m) => m !== "glm-5.3")],
			transcription: ["whisper-large-v3"],
		},
	},
} satisfies Partial<OrgAiProviders>;

const BOTH = {
	analysis: ["scaleway", "google"],
	transcription: ["scaleway", "google"],
} satisfies OrgAiProviders["enabled"];

const moved: AiChange = {
	at: "2026-12-10T23:00:00.000Z",
	by: null,
	kind: "allowed",
	provider: "scaleway",
	staff: true,
	why: "EU hosting",
};

const allowed: AiChange = {
	at: "2026-12-14T09:10:00.000Z",
	by: null,
	kind: "allowed",
	provider: "google",
	staff: true,
	// The service puts the basis on its own line under the reason.
	why: "Call with their DPO on 12 Dec\nDPA annex signed 13 Dec",
};

// Moving analysis to Google Cloud changes both tiers, one line each.
const chosenFast: AiChange = {
	at: "2026-12-14T10:24:00.000Z",
	by: "Alex Example",
	from: { model: "deepseek-v4.1-flash-1017", provider: "scaleway" },
	kind: "changed",
	slot: "fast",
	staff: false,
	to: { model: "gemini-3.8-flash", provider: "google" },
	why: null,
};

const chosenSmart: AiChange = {
	...chosenFast,
	from: { model: "glm-5.3", provider: "scaleway" },
	slot: "smart",
};

/** A tier changed on its own, within one provider. */
const retuned: AiChange = {
	at: "2026-12-15T08:05:00.000Z",
	by: "Alex Example",
	from: { model: "gemini-3.8-flash", provider: "google" },
	kind: "changed",
	slot: "smart",
	staff: false,
	to: { model: "gemini-4-neon", provider: "google" },
	why: "Longer reports read better",
};

export const orgDefault: OrgAiProviders = {
	...SETTING,
	can_change: true,
	history: [moved],
};

export const orgAsked: OrgAiProviders = {
	...orgDefault,
	asked: { google: "2026-12-14T08:30:00.000Z" },
};

export const orgAllowed: OrgAiProviders = {
	...orgDefault,
	enabled: BOTH,
	history: [allowed, moved],
};

export const orgChosen: OrgAiProviders = {
	...orgAllowed,
	chosen_models: {
		fast: "gemini-3.8-flash",
		smart: "gemini-3.8-flash",
		transcription: "whisper-large-v3",
	},
	defaults: { analysis: "google", transcription: "scaleway" },
	history: [chosenFast, chosenSmart, allowed, moved],
};

/** Google Cloud for analysis with Gemini 4 Neon as the smart model, a change of one tier. */
export const orgNeon: OrgAiProviders = {
	...orgChosen,
	chosen_models: {
		fast: "gemini-3.8-flash",
		smart: "gemini-4-neon",
		transcription: "whisper-large-v3",
	},
	history: [retuned, chosenFast, chosenSmart, allowed, moved],
};

/** The same account when it did nothing last month: the rates stay, the estimates go. */
export const orgNoUse: OrgAiProviders = {
	...orgChosen,
	model_costs: Object.fromEntries(
		Object.entries(COSTS).map(([slot, list]) => [
			slot,
			Object.fromEntries(
				Object.entries(list).map(([id, c]) => [
					id,
					{ ...c, month_micro_eur: null },
				]),
			),
		]),
	),
};

export const memberView: OrgAiProviders = {
	...orgChosen,
	can_change: false,
};

export const staffDefault: StaffAiProviders = {
	...SETTING,
	ai_budget_percent: 64,
	basis: {},
};

/** An account already on Google Cloud for analysis, as staff read it. */
export const staffChosen: StaffAiProviders = {
	...staffDefault,
	basis: { google: "DPA annex signed 13 Dec" },
	chosen_models: orgChosen.chosen_models,
	defaults: orgChosen.defaults,
	enabled: BOTH,
};
