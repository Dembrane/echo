// The responses of the AI provider routes for the screenshots, in the service's own shapes:
// an account with 41 hours of audio and 480 analysis calls in its last 30 days, one of its
// projects with 12 hours and 140, priced at Google's billed EU prices (EUR 1.95 an hour of
// audio, about EUR 0.05 a question), as of 30 Nov 2026.
import type {
	CostLines,
	OrgAiProviders,
	ProjectAiProviders,
} from "@/components/ai-provider/hooks";
import * as fx from "@/features/accounts/contract/fixtures.gen";
import type { StaffAiProviders } from "@/features/accounts/staff/AiProviderSection";

export const IDS = {
	org: fx.accountCard.organisation.id,
	project: "7c1d2e3f-4a5b-4c6d-8e7f-901a2b3c4d5e",
	ticket: "9ec56219-f003-4054-af53-4dd035a0f2c8",
	workspace: "3b9a8c7d-6e5f-4d4c-b3a2-19080f7e6d5c",
};

const HOUR_EUR = 1.95;
const QUESTION_EUR = 0.05;
const cents = (n: number) => Math.round(n * 100) / 100;

/** Cost lines for a use of `hours` of audio and `questions` analysis calls. */
const costOf = (hours: number, questions: number): CostLines => {
	const line = (
		job: "transcription" | "analysis",
		provider: "scaleway" | "google",
	) => {
		const speech = job === "transcription";
		return {
			billing:
				provider === "google" ? ("on_top" as const) : ("included" as const),
			job,
			monthly_eur: cents(speech ? hours * HOUR_EUR : questions * QUESTION_EUR),
			per_100_calls_eur: null,
			per_hour_eur: speech ? HOUR_EUR : null,
			provider,
			volume: speech ? hours * 3600 : questions,
		};
	};
	return {
		analysis: {
			google: line("analysis", "google"),
			scaleway: line("analysis", "scaleway"),
		},
		transcription: {
			google: line("transcription", "google"),
			scaleway: line("transcription", "scaleway"),
		},
	};
};

const MODELS = {
	scaleway: {
		analysis: ["glm-5.3"],
		transcription: ["whisper-large-v3"],
	},
};

const REQUESTED = "2026-11-26T08:41:00.000Z";
const ENABLED = "2026-11-26T13:12:00.000Z";

export const orgScaleway: OrgAiProviders = {
	available: ["scaleway", "google"],
	cost: costOf(41, 480),
	defaults: { analysis: "scaleway", transcription: "scaleway" },
	enabled: { analysis: ["scaleway"], transcription: ["scaleway"] },
	environment_default: "scaleway",
	history: [],
	jobs: ["transcription", "analysis"],
	models: MODELS,
	month: {
		from: "2026-11-01T00:00:00.000Z",
		spent: { google: 0, scaleway: 6.4 },
	},
	serves: {
		google: ["transcription", "analysis"],
		scaleway: ["transcription", "analysis"],
	},
};

export const orgGoogleForAnalysis: OrgAiProviders = {
	...orgScaleway,
	enabled: {
		analysis: ["scaleway", "google"],
		transcription: ["scaleway"],
	},
	history: [
		{
			at: ENABLED,
			job: "analysis",
			kind: "enabled",
			provider: "google",
			request_at: REQUESTED,
		},
	],
};

export const staffScaleway: StaffAiProviders = {
	...orgScaleway,
	tickets: [
		{
			created_at: REQUESTED,
			id: IDS.ticket,
			subject: "Google Vertex AI for Analysis",
		},
	],
};

export const staffGoogleForAnalysis: StaffAiProviders = {
	...staffScaleway,
	enabled: orgGoogleForAnalysis.enabled,
	history: orgGoogleForAnalysis.history.map((h) => ({
		...h,
		by: "Sam Example",
	})),
};

export const projectScaleway: ProjectAiProviders = {
	can_change: true,
	cost: costOf(12, 140),
	jobs: {
		analysis: {
			account_default: "scaleway",
			current: null,
			effective: "scaleway",
			options: ["scaleway", "google"],
		},
		transcription: {
			account_default: "scaleway",
			current: null,
			effective: "scaleway",
			options: ["scaleway"],
		},
	},
	models: MODELS,
};

export const projectOnGoogle: ProjectAiProviders = {
	...projectScaleway,
	jobs: {
		...projectScaleway.jobs,
		analysis: {
			...projectScaleway.jobs.analysis,
			current: "google",
			effective: "google",
		},
	},
};

export const PROJECT_NAME = "Neighbourhood plan 2027";

/** The move as the staff account card's timeline carries it. */
export const projectMoved = {
	actor: "customer" as const,
	actor_name: null,
	actor_user_id: null,
	created_at: "2026-11-27T09:05:00.000Z",
	detail: {
		after: "google",
		before: null,
		job: "analysis",
		project_name: PROJECT_NAME,
	},
	id: "b7a1f4c2-9d3e-4f60-8a71-5c2d9e0f1a34",
	subject_id: IDS.project,
	subject_type: "project",
	type: "project.ai_provider.changed",
};
