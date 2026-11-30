// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	isChanged,
	isLocked,
	makeDefault,
	type ProviderDraft,
	type Serves,
	setEnabled,
} from "@/features/accounts/staff/aiProviderRules";
import { ProjectAiProvider } from "../project/advanced/ProjectAiProvider";
import { type CostVariant, CostVariantContext } from "./costVariant";
import type {
	AiProvider,
	CostLine,
	OrgAiProviders,
	ProjectAiProviders,
} from "./hooks";
import { euros } from "./hooks";
import { logEntries } from "./logEntries";
import { OrgAiProviderPanel, requestTicket } from "./OrgAiProviderPanel";
import { modelNames, ProviderIdentity } from "./ProviderIdentity";

vi.mock("posthog-js", () => ({ default: { capture: () => {} } }));

let org: OrgAiProviders;
let project: ProjectAiProviders;
const mutate = vi.fn();
const openTicket = vi.fn();

vi.mock("@/features/accounts/api/hooks", () => ({
	useAccountsMutation: () => ({ mutate: openTicket }),
}));

vi.mock("./hooks", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./hooks")>();
	return {
		...actual,
		useOrgAiProvidersQuery: () => ({ data: org, isLoading: false }),
		useProjectAiProviderQuery: () => ({ data: project }),
		useSetProjectAiProviderMutation: () => ({ isPending: false, mutate }),
	};
});

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	Element.prototype.scrollIntoView = () => {};
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
	if (!globalThis.ResizeObserver) {
		globalThis.ResizeObserver = class {
			disconnect() {}
			observe() {}
			unobserve() {}
		} as unknown as typeof ResizeObserver;
	}
});

afterEach(() => {
	cleanup();
	mutate.mockReset();
	openTicket.mockReset();
});

const tree = (ui: React.ReactNode) => (
	<MemoryRouter>
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>{ui}</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>
	</MemoryRouter>
);
const wrap = (ui: React.ReactNode) => render(tree(ui));
const wrapAs = (variant: CostVariant, ui: React.ReactNode) =>
	render(
		tree(
			<CostVariantContext.Provider value={variant}>
				{ui}
			</CostVariantContext.Provider>,
		),
	);

/** 41 hours of audio and 480 questions at Google's prices. */
const USED = {
	analysis: { monthly_eur: 24, volume: 480 },
	transcription: { monthly_eur: 79.95, per_hour_eur: 1.95, volume: 147_600 },
};

const MODELS = {
	scaleway: {
		analysis: ["glm-5.3"],
		transcription: ["whisper-large-v3"],
	},
};

it("a provider reads as its name, region and the models of its job", () => {
	wrap(
		<>
			<ProviderIdentity
				provider="scaleway"
				models={MODELS.scaleway.transcription}
			/>
			<ProviderIdentity provider="scaleway" models={MODELS.scaleway.analysis} />
			<ProviderIdentity provider="google" inUse />
		</>,
	);
	for (const line of [
		"Scaleway, Paris · Whisper",
		"Scaleway, Paris · GLM 5.3",
		"Google Vertex AI, EU · Gemini",
	])
		expect(screen.getByText(line)).toBeTruthy();
	expect(screen.getAllByText("In use")).toHaveLength(1);
	expect(screen.getAllByTestId("provider-logo-scaleway")).toHaveLength(2);
	expect(screen.getByTestId("provider-logo-google")).toBeTruthy();
});

it("amounts are written in the reader's locale with the euro sign", () => {
	expect(euros(12, "en-US", "estimate")).toBe("€12");
	expect(euros(12.4, "en-GB")).toBe("€12.40");
	expect(euros(12, "nl-NL", "estimate")).toBe("€\u00a012");
	// Below one euro an estimate keeps its cents.
	expect(euros(0.5, "en-US", "estimate")).toBe("€0.50");
});

it("a model the map does not know shows as its id, and one name is shown once", () => {
	expect(
		modelNames(["whisper-large-v3", "whisper-large-v3-turbo", "glm-5.3"]),
	).toEqual(["Whisper", "GLM 5.3"]);
	expect(modelNames(["some-new-model"])).toEqual(["some-new-model"]);
	wrap(
		<ProviderIdentity
			provider="scaleway"
			models={["whisper-large-v3", "some-new-model"]}
		/>,
	);
	expect(
		screen.getByText("Scaleway, Paris · Whisper, some-new-model"),
	).toBeTruthy();
});

const BOTH_JOBS = ["transcription", "analysis"] as const;
const SERVES = {
	google: [...BOTH_JOBS],
	scaleway: [...BOTH_JOBS],
};

const line = (
	provider: AiProvider,
	job: "transcription" | "analysis",
	over: Partial<CostLine> = {},
): CostLine => ({
	billing: provider === "scaleway" ? "included" : "on_top",
	job,
	monthly_eur: null,
	per_100_calls_eur: null,
	per_hour_eur: null,
	provider,
	volume: 0,
	...over,
});

const orgBase = (over: Partial<OrgAiProviders> = {}): OrgAiProviders => ({
	available: ["scaleway", "google"],
	cost: {
		analysis: {
			google: line("google", "analysis", { per_100_calls_eur: 2.5 }),
			scaleway: line("scaleway", "analysis"),
		},
		transcription: {
			google: line("google", "transcription", { per_hour_eur: 1.8 }),
			scaleway: line("scaleway", "transcription"),
		},
	},
	defaults: { analysis: "scaleway", transcription: "scaleway" },
	enabled: { analysis: ["scaleway"], transcription: ["scaleway"] },
	environment_default: "scaleway",
	history: [],
	jobs: [...BOTH_JOBS],
	models: MODELS,
	month: {
		from: "2026-12-01T00:00:00Z",
		spent: { google: 0, scaleway: 0 },
	},
	serves: SERVES,
	...over,
});

const job = (id: string) => within(screen.getByTestId(id));

it("an account with only Scaleway shows a row per job with Scaleway in use and a Request button", () => {
	org = orgBase();
	wrap(<OrgAiProviderPanel orgId="o" />);
	for (const [name, line] of [
		["transcription", "Scaleway, Paris · Whisper"],
		["analysis", "Scaleway, Paris · GLM 5.3"],
	] as const) {
		const row = job(`org-job-${name}`);
		expect(row.getByText(line)).toBeTruthy();
		expect(row.getByText("In use")).toBeTruthy();
		expect(row.getByText("Included in your plan")).toBeTruthy();
		expect(row.getByText("Request Google")).toBeTruthy();
	}
	expect(screen.getByText("Who hears your audio")).toBeTruthy();
	expect(
		screen.getByText(
			"Who reads your transcripts: chat, summaries, reports, the map",
		),
	).toBeTruthy();
	expect(screen.queryByText(/Google Vertex AI,/)).toBeNull();
	expect(screen.queryByText("Change log")).toBeNull();
	expect(screen.queryByTestId("ai-provider-month")).toBeNull();
});

it("the explainer has a place beside each job's title", () => {
	org = orgBase();
	wrap(
		<OrgAiProviderPanel
			orgId="o"
			explainers={{
				analysis: <span data-testid="x-analysis" />,
				transcription: <span data-testid="x-transcription" />,
			}}
		/>,
	);
	expect(screen.getByTestId("x-transcription")).toBeTruthy();
	expect(screen.getByTestId("x-analysis")).toBeTruthy();
});

it("Request opens a ticket that names the provider and the job, once", () => {
	org = orgBase();
	wrap(<OrgAiProviderPanel orgId="o" />);
	fireEvent.click(screen.getByTestId("request-analysis-google"));
	expect(openTicket).toHaveBeenCalledOnce();
	expect(openTicket.mock.calls[0]?.[0]).toEqual({
		body: {
			body: "Please enable Google Vertex AI for Analysis on our account.",
			subject: "Google Vertex AI for Analysis",
		},
	});
	expect(requestTicket("google", "transcription").subject).toBe(
		"Google Vertex AI for Transcription",
	);
	// The other job's button is untouched.
	expect(
		(screen.getByTestId("request-transcription-google") as HTMLButtonElement)
			.disabled,
	).toBe(false);
});

it("a request that went through shows as sent and rests", () => {
	org = orgBase();
	openTicket.mockImplementation((_input, o) => o.onSuccess());
	wrap(<OrgAiProviderPanel orgId="o" />);
	fireEvent.click(screen.getByTestId("request-analysis-google"));
	expect(screen.getByText("Request sent")).toBeTruthy();
	expect(
		(screen.getByTestId("request-analysis-google") as HTMLButtonElement)
			.disabled,
	).toBe(true);
});

const enabledGoogle = () =>
	orgBase({
		enabled: {
			analysis: ["scaleway", "google"],
			transcription: ["scaleway"],
		},
		history: [
			{
				at: "2026-12-03T10:00:00Z",
				job: "analysis",
				kind: "enabled",
				provider: "google",
				request_at: "2026-12-02T09:00:00Z",
			},
		],
		month: {
			from: "2026-12-01T00:00:00Z",
			spent: { google: 12.4, scaleway: 3 },
		},
	});

it("Google enabled for analysis: no Request there, the log entry and the month", () => {
	org = enabledGoogle();
	wrap(<OrgAiProviderPanel orgId="o" />);
	const analysis = job("org-job-analysis");
	expect(analysis.queryByText("Request Google")).toBeNull();
	expect(
		analysis.getByText(
			"Also enabled: Google Vertex AI. Each project chooses under Advanced.",
		),
	).toBeTruthy();
	expect(job("org-job-transcription").getByText("Request Google")).toBeTruthy();
	const log = job("ai-provider-history");
	expect(log.getByText("Change log")).toBeTruthy();
	expect(screen.getByTestId("ai-provider-history").textContent).toContain(
		"Analysis enabled: Scaleway → Scaleway and Google Vertex AI",
	);
	expect(log.getByText(/dembrane · Request of 2 Dec 2026/)).toBeTruthy();
	expect(screen.getByText("Google this month: €12.40")).toBeTruthy();
});

it("a receipt writes the use, the price and the month as one calculation", () => {
	org = orgBase({
		cost: {
			analysis: {
				google: line("google", "analysis", USED.analysis),
				scaleway: line("scaleway", "analysis"),
			},
			transcription: {
				google: line("google", "transcription", USED.transcription),
				scaleway: line("scaleway", "transcription"),
			},
		},
		defaults: { analysis: "google", transcription: "google" },
		enabled: { analysis: ["google"], transcription: ["google"] },
	});
	wrap(<OrgAiProviderPanel orgId="o" />);
	expect(
		screen.getByText("Your last 30 days: 41 h of audio × €1.95 = €80 a month"),
	).toBeTruthy();
	expect(
		screen.getByText("Your last 30 days: 480 questions × €0.05 = €24 a month"),
	).toBeTruthy();
	expect(screen.getAllByText("Billed on top of your plan")).toHaveLength(2);
});

const choice = (over: object = {}) => ({
	account_default: "scaleway" as const,
	current: null,
	effective: "scaleway" as const,
	options: ["scaleway", "google"] as ("scaleway" | "google")[],
	...over,
});

const projectBase = (
	over: Partial<ProjectAiProviders> = {},
): ProjectAiProviders => ({
	can_change: true,
	cost: {
		analysis: {
			google: line("google", "analysis", USED.analysis),
			scaleway: line("scaleway", "analysis", { volume: 480 }),
		},
		transcription: {
			google: line("google", "transcription", { per_hour_eur: 1.95 }),
			scaleway: line("scaleway", "transcription"),
		},
	},
	jobs: { analysis: choice(), transcription: choice() },
	models: MODELS,
	...over,
});

it("the project section is not there for an account with one provider or for a member", () => {
	const one = choice({ options: ["scaleway"] });
	project = projectBase({ jobs: { analysis: one, transcription: one } });
	const { rerender } = wrap(<ProjectAiProvider projectId="p" />);
	expect(screen.queryByText("AI provider")).toBeNull();
	project = projectBase({ can_change: false });
	rerender(tree(<ProjectAiProvider projectId="p" />));
	expect(screen.queryByText("AI provider")).toBeNull();
});

it("both jobs show, and only the one with a choice offers Change", () => {
	project = projectBase({
		jobs: {
			analysis: choice(),
			transcription: choice({ options: ["scaleway"] }),
		},
	});
	wrap(<ProjectAiProvider projectId="p" />);
	expect(job("project-job-analysis").getByText("Change")).toBeTruthy();
	expect(job("project-job-transcription").queryByText("Change")).toBeNull();
	expect(screen.getAllByText("In use")).toHaveLength(2);
});

const openAnalysis = async () => {
	fireEvent.click(screen.getByTestId("change-analysis"));
	return within(await screen.findByRole("dialog"));
};

it("Change compares the allowed providers, and Save waits for another one", async () => {
	project = projectBase();
	wrap(<ProjectAiProvider projectId="p" />);
	const dialog = await openAnalysis();
	expect(dialog.getByText("Who reads your transcripts")).toBeTruthy();
	expect(dialog.getAllByRole("radio")).toHaveLength(2);
	expect(dialog.getByText("Open model: GLM 5.3")).toBeTruthy();
	expect(
		dialog.getByText("Closed model: Gemini, slightly better quality"),
	).toBeTruthy();
	expect(
		dialog.getByText(
			"This project's last 30 days: 480 questions × €0.05 = €24 a month",
		),
	).toBeTruthy();
	expect(dialog.getAllByText("In use")).toHaveLength(1);
	expect(
		(dialog.getByTestId("choose-provider-save") as HTMLButtonElement).disabled,
	).toBe(true);
});

it("saving Google asks once, with the cost, and saves only that job", async () => {
	project = projectBase();
	wrap(<ProjectAiProvider projectId="p" />);
	const dialog = await openAnalysis();
	fireEvent.click(dialog.getByTestId("choose-analysis-google"));
	fireEvent.click(dialog.getByTestId("choose-provider-save"));
	expect(
		await screen.findByText("Use Google Vertex AI for Analysis?"),
	).toBeTruthy();
	expect(
		screen.getByText("Analysis in this project goes to Google in the EU."),
	).toBeTruthy();
	expect(mutate).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("Use Google"));
	expect(mutate).toHaveBeenCalledWith(
		{ job: "analysis", provider: "google" },
		expect.anything(),
	);
});

it("cancelling the dialog saves nothing", async () => {
	project = projectBase();
	wrap(<ProjectAiProvider projectId="p" />);
	const dialog = await openAnalysis();
	fireEvent.click(dialog.getByTestId("choose-analysis-google"));
	fireEvent.click(dialog.getByText("Cancel"));
	expect(mutate).not.toHaveBeenCalled();
});

it("going back to the account default saves at once and asks nothing", async () => {
	project = projectBase({
		jobs: {
			analysis: choice({ current: "google", effective: "google" }),
			transcription: choice(),
		},
	});
	wrap(<ProjectAiProvider projectId="p" />);
	const dialog = await openAnalysis();
	fireEvent.click(dialog.getByTestId("choose-analysis-scaleway"));
	fireEvent.click(dialog.getByTestId("choose-provider-save"));
	expect(mutate).toHaveBeenCalledWith(
		{ job: "analysis", provider: null },
		expect.anything(),
	);
	expect(screen.queryByText(/^Use Google Vertex AI for/)).toBeNull();
});

it("the large figure says what the month's amount is worked out from", async () => {
	project = projectBase();
	wrapAs("big", <ProjectAiProvider projectId="p" />);
	const dialog = await openAnalysis();
	expect(dialog.getByText("€24 a month")).toBeTruthy();
	expect(
		dialog.getByText("for this project's 480 questions in the last 30 days"),
	).toBeTruthy();
	expect(
		dialog.getByText("€0.05 per question, billed on top of your plan"),
	).toBeTruthy();
});

it("the comparison puts both providers on the same use", async () => {
	project = projectBase();
	wrapAs("compare", <ProjectAiProvider projectId="p" />);
	const dialog = await openAnalysis();
	expect(
		dialog.getByText("This project's use in the last 30 days: 480 questions"),
	).toBeTruthy();
	expect(dialog.getByText("Included")).toBeTruthy();
	expect(dialog.getByText("€24 a month")).toBeTruthy();
});

it("the log works back what each change replaced, newest first", () => {
	const at = (day: number) => `2026-11-${day}T10:00:00Z`;
	const entries = logEntries(
		[
			{
				at: at(20),
				job: "analysis",
				kind: "enabled",
				provider: "google",
				request_at: null,
			},
			{
				at: at(22),
				job: "analysis",
				kind: "default",
				provider: "google",
				request_at: null,
			},
			{
				at: at(24),
				job: "analysis",
				kind: "disabled",
				provider: "scaleway",
				request_at: null,
			},
		],
		{
			enabled: { analysis: ["google"], transcription: ["scaleway"] },
			environment_default: "scaleway",
		},
	);
	expect(entries.map((e) => [e.at, e.kind, e.from, e.to])).toEqual([
		[at(24), "enabled", ["google", "scaleway"], ["google"]],
		[at(22), "default", ["scaleway"], ["google"]],
		[at(20), "enabled", ["scaleway"], ["google", "scaleway"]],
	]);
});

const ORDER = ["scaleway", "google"] as const;
const draftOf = (over: Partial<ProviderDraft> = {}): ProviderDraft => ({
	defaults: { analysis: "scaleway", transcription: "scaleway" },
	enabled: {
		analysis: ["scaleway", "google"],
		transcription: ["scaleway", "google"],
	},
	...over,
});
const serves: Serves = SERVES;

it("staff: the default cannot be switched off for its job and one provider always stays", () => {
	const draft = draftOf();
	expect(setEnabled(draft, "analysis", "scaleway", false, ORDER, serves)).toBe(
		draft,
	);
	const afterOff = setEnabled(
		draft,
		"analysis",
		"google",
		false,
		ORDER,
		serves,
	);
	expect(afterOff.enabled.analysis).toEqual(["scaleway"]);
	// The other job is untouched.
	expect(afterOff.enabled.transcription).toEqual(["scaleway", "google"]);
	expect(
		setEnabled(afterOff, "analysis", "scaleway", false, ORDER, serves),
	).toBe(afterOff);
	const googleDefault = draftOf({
		defaults: { analysis: "google", transcription: "scaleway" },
	});
	expect(
		setEnabled(googleDefault, "analysis", "google", false, ORDER, serves),
	).toBe(googleDefault);
	// Google is not the default of transcription, so it can go there.
	expect(
		setEnabled(googleDefault, "transcription", "google", false, ORDER, serves)
			.enabled.transcription,
	).toEqual(["scaleway"]);
});

it("staff: the default's switch reads as on and locked, and only it", () => {
	const draft = draftOf({
		defaults: { analysis: "google", transcription: "scaleway" },
	});
	expect(isLocked(draft, "analysis", "google")).toBe(true);
	expect(isLocked(draft, "analysis", "scaleway")).toBe(false);
	expect(isLocked(draft, "transcription", "scaleway")).toBe(true);
	expect(isLocked(draft, "transcription", "google")).toBe(false);
});

it("staff: only an enabled provider that serves the job can be its default or be switched on for it", () => {
	const draft = draftOf({
		enabled: { analysis: ["scaleway"], transcription: ["scaleway"] },
	});
	expect(makeDefault(draft, "analysis", "google")).toBe(draft);
	const on = setEnabled(draft, "analysis", "google", true, ORDER, serves);
	expect(on.enabled.analysis).toEqual(["scaleway", "google"]);
	expect(on.enabled.transcription).toEqual(["scaleway"]);
	expect(makeDefault(on, "analysis", "google").defaults.analysis).toBe(
		"google",
	);
	expect(isChanged(on, draft)).toBe(true);
	expect(isChanged(draft, { ...draft })).toBe(false);
	// A provider that serves transcription only (the shape Orai will have) never goes on for analysis.
	const speechOnly: Serves = {
		google: ["transcription"],
		scaleway: [...BOTH_JOBS],
	};
	expect(setEnabled(draft, "analysis", "google", true, ORDER, speechOnly)).toBe(
		draft,
	);
	expect(
		setEnabled(draft, "transcription", "google", true, ORDER, speechOnly)
			.enabled.transcription,
	).toEqual(["scaleway", "google"]);
});
