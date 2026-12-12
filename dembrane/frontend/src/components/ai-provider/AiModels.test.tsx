// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { aiEventLines } from "@/features/accounts/staff/AiProviderSection";
import {
	memberView,
	orgAllowed,
	orgAsked,
	orgChosen,
	orgDefault,
	orgNeon,
	orgNoUse,
} from "../../e2e/aiProviderFixtures";
import { changesCsv } from "./changes";
import {
	type AiPart,
	aiPartOf,
	aiPartOfSlot,
	aiPartPath,
	modelName,
	type OrgAiProviders,
} from "./hooks";
import { OrgAiProviderPanel } from "./OrgAiProviderPanel";

vi.mock("posthog-js", () => ({ default: { capture: () => {} } }));

let org: OrgAiProviders;
const mutate = vi.fn();

vi.mock("./hooks", async (importOriginal) => ({
	...(await importOriginal<typeof import("./hooks")>()),
	useChooseAiModelsMutation: () => ({ isPending: false, mutate }),
	useOrgAiProvidersQuery: () => ({ data: org, isLoading: false }),
}));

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
	window.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});

afterEach(() => {
	cleanup();
	mutate.mockReset();
});

const show = (part: AiPart = "overview") =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<QueryClientProvider client={new QueryClient()}>
					<MemoryRouter>
						<OrgAiProviderPanel orgId="o" part={part} />
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);

const card = (id: string) => screen.getByTestId(id) as HTMLButtonElement;
const checked = (id: string) => card(id).hasAttribute("data-checked");

it("the overview says what each model runs on and which provider is in use", () => {
	org = orgDefault;
	show();
	expect(screen.getByTestId("in-use-transcription").textContent).toContain(
		"TranscriptionScalewayChangeModelWhisper large v3",
	);
	expect(screen.getByTestId("in-use-analysis").textContent).toBe(
		"AnalysisScalewayChangeFast modelDeepSeek V4.1 FlashSmart modelGLM 5.3",
	);
	expect(screen.getByTestId("in-use-fast").textContent).toBe(
		"Fast modelDeepSeek V4.1 Flash",
	);
	expect(screen.getByTestId("in-use-smart").textContent).toBe(
		"Smart modelGLM 5.3",
	);
	expect(screen.getByTestId("ai-provider-scaleway").textContent).toContain(
		"In use",
	);
	expect(screen.getByTestId("ai-provider-google").textContent).toContain(
		"Not turned on",
	);
	expect(screen.getByTestId("ask-google").textContent).toBe(
		"Ask about Google Cloud",
	);
});

it("a provider that is allowed and unused says it is turned on", () => {
	org = orgAllowed;
	show();
	expect(screen.getByTestId("ai-provider-google").textContent).toContain(
		"Turned on",
	);
	expect(screen.queryByTestId("ask-google")).toBeNull();
});

it("after asking, the link says when", () => {
	org = orgAsked;
	show();
	expect(screen.queryByTestId("ask-google")).toBeNull();
	expect(screen.getByTestId("asked-google").textContent).toBe(
		"Asked on 14 Dec",
	);
});

it("a page marks the chosen provider and model, and offers the ask for the rest", () => {
	org = orgDefault;
	show("transcription");
	expect(checked("provider-transcription-scaleway")).toBe(true);
	expect(checked("model-transcription-whisper-large-v3")).toBe(true);
	expect(
		screen.getByTestId("provider-transcription-google").textContent,
	).toContain("Not turned on for your organisation.Ask about Google Cloud");
	// Nothing changed, nothing to save.
	expect(card("ai-save").disabled).toBe(true);
});

it("analysis is one page: the provider, then each tier with the features it runs", () => {
	org = orgDefault;
	show("analysis");
	const headings = screen.getAllByRole("heading").map((h) => h.textContent);
	expect(headings).toEqual([
		"Analysis",
		"Provider",
		"Fast model",
		"Smart model",
	]);
	// Both tiers share one provider: one list of providers, two of models.
	expect(screen.getAllByTestId(/^provider-fast-/)).toHaveLength(2);
	expect(screen.queryByTestId("provider-smart-google")).toBeNull();
	expect(screen.getAllByTestId("ai-save")).toHaveLength(1);
	expect(text("ai-features-fast")).toBe(
		"Used for Popcorn, Map and fact-checks, Canvas and host guide, conversation titles and tags, chat titles and suggestions, project setup suggestions",
	);
	expect(text("ai-features-smart")).toBe(
		"Used for Ask, conversation summaries, reports, Explore in the portal, Verify",
	);
});

it("the old fast and smart addresses are the analysis page", () => {
	expect(aiPartOf("fast")).toBe("analysis");
	expect(aiPartOf("smart")).toBe("analysis");
	expect(aiPartOf("analysis")).toBe("analysis");
	expect(aiPartOf(undefined)).toBe("overview");
	expect(aiPartPath("o", aiPartOfSlot("fast"))).toBe(
		"/o/o/settings/ai-models/analysis",
	);
	expect(aiPartPath("o", aiPartOfSlot("transcription"))).toBe(
		"/o/o/settings/ai-models/transcription",
	);
});

it("on Scaleway the fast tier has DeepSeek chosen and the smart tier GLM", () => {
	org = orgDefault;
	show("analysis");
	expect(checked("provider-fast-scaleway")).toBe(true);
	expect(checked("model-fast-deepseek-v4.1-flash-1017")).toBe(true);
	expect(checked("model-smart-glm-5.3")).toBe(true);
	expect(checked("model-smart-deepseek-v4.1-flash-1017")).toBe(false);
});

it("a member sees the cards, disabled, with nothing to save or ask", () => {
	org = memberView;
	show("analysis");
	expect(checked("provider-fast-google")).toBe(true);
	expect(checked("model-fast-gemini-3.8-flash")).toBe(true);
	expect(card("provider-fast-google").disabled).toBe(true);
	expect(screen.queryByTestId("ai-save")).toBeNull();
	expect(screen.queryByTestId("ask-google")).toBeNull();
});

it("the change log is a page of its own, and a member may download it", () => {
	org = memberView;
	show("changes");
	expect(screen.getByTestId("ai-changes-csv")).toBeTruthy();
	expect(screen.getByRole("heading", { name: "Change log" })).toBeTruthy();
});

it("choosing a paid provider asks once before saving, and keeps the reason", async () => {
	org = orgAllowed;
	show("analysis");
	fireEvent.click(card("provider-fast-google"));
	expect(checked("provider-fast-google")).toBe(true);
	expect(checked("model-fast-gemini-3.8-flash")).toBe(true);
	fireEvent.click(screen.getByTestId("ai-save"));
	expect(
		await screen.findByText("Use Google Cloud for analysis?"),
	).toBeTruthy();
	expect(mutate).not.toHaveBeenCalled();
	fireEvent.change(screen.getByTestId("ai-confirm-why"), {
		target: { value: "Pilot" },
	});
	fireEvent.click(screen.getByTestId("ai-confirm-confirm"));
	// A provider is shared by both tiers: both move, each on its first model.
	expect(mutate.mock.calls[0]?.[0]).toEqual({
		fast: { model: "gemini-3.8-flash", provider: "google" },
		smart: { model: "gemini-3.8-flash", provider: "google" },
		transcription: { model: "whisper-large-v3", provider: "scaleway" },
		why: "Pilot",
	});
});

it("the model cards list the tier's whole catalog, and a provider switch resets the pick", () => {
	org = orgAllowed;
	show("analysis");
	for (const id of [
		"glm-5.3",
		"deepseek-v4.1-flash-1017",
		"qwen3.5-397b-a17b",
		"mistral-medium-3.5-128b",
	])
		expect(screen.getByTestId(`model-fast-${id}`)).toBeTruthy();
	fireEvent.click(card("model-fast-qwen3.5-397b-a17b"));
	expect(checked("model-fast-qwen3.5-397b-a17b")).toBe(true);
	fireEvent.click(card("provider-fast-google"));
	expect(screen.queryByTestId("model-fast-glm-5.3")).toBeNull();
	for (const id of [
		"gemini-3.8-flash",
		"gemini-4-hydrogen",
		"gemini-4-neon",
		"gemini-4-carbon",
	])
		expect(screen.getByTestId(`model-fast-${id}`)).toBeTruthy();
	expect(checked("model-fast-gemini-3.8-flash")).toBe(true);
});

it("the saved choice is the stored model, not the catalog's first", () => {
	org = orgNeon;
	show("analysis");
	expect(checked("model-smart-gemini-4-neon")).toBe(true);
	expect(card("ai-save").disabled).toBe(true);
	expect(checked("model-fast-gemini-3.8-flash")).toBe(true);
	cleanup();
	show();
	expect(screen.getByTestId("in-use-analysis").textContent).toContain(
		"Google Cloud",
	);
	expect(screen.getByTestId("in-use-smart").textContent).toContain(
		"Gemini 4 Neon",
	);
	expect(screen.getByTestId("in-use-fast").textContent).toContain(
		"Gemini 3.8 Flash",
	);
});

it("one save sends the provider and both tiers' picks together", () => {
	org = orgAllowed;
	show("analysis");
	fireEvent.click(card("model-fast-qwen3.5-397b-a17b"));
	fireEvent.click(card("model-smart-mistral-medium-3.5-128b"));
	fireEvent.click(screen.getByTestId("ai-save"));
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate.mock.calls[0]?.[0]).toEqual({
		fast: { model: "qwen3.5-397b-a17b", provider: "scaleway" },
		smart: { model: "mistral-medium-3.5-128b", provider: "scaleway" },
		transcription: { model: "whisper-large-v3", provider: "scaleway" },
	});
});

it("a model-only change of one tier enables save and sends the other tier as saved, without asking", () => {
	org = orgChosen;
	show("analysis");
	expect(card("ai-save").disabled).toBe(true);
	fireEvent.click(card("model-smart-gemini-4-neon"));
	expect(card("ai-save").disabled).toBe(false);
	fireEvent.click(screen.getByTestId("ai-save"));
	expect(screen.queryByText(/^Use Google Cloud for/)).toBeNull();
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate.mock.calls[0]?.[0]).toEqual({
		fast: { model: "gemini-3.8-flash", provider: "google" },
		smart: { model: "gemini-4-neon", provider: "google" },
		transcription: { model: "whisper-large-v3", provider: "scaleway" },
	});
});

it("a model-only change reads in the log with the tier and both sides", () => {
	expect(
		changesCsv(
			[
				{
					at: "2026-12-15T09:00:00.000Z",
					by: "Alex Example",
					from: { model: "gemini-3.8-flash", provider: "google" },
					kind: "changed",
					slot: "smart",
					staff: false,
					to: { model: "gemini-4-neon", provider: "google" },
					why: null,
				},
			],
			"en-GB",
		),
	).toContain(
		"Smart model: Google Cloud, Gemini 3.8 Flash → Google Cloud, Gemini 4 Neon",
	);
});

it("going back to Scaleway saves without asking, both tiers on their own defaults", () => {
	org = orgChosen;
	show("analysis");
	fireEvent.click(card("provider-fast-scaleway"));
	expect(checked("model-fast-deepseek-v4.1-flash-1017")).toBe(true);
	fireEvent.click(screen.getByTestId("ai-save"));
	expect(mutate).toHaveBeenCalledOnce();
	expect(mutate.mock.calls[0]?.[0]).toMatchObject({
		fast: { model: "deepseek-v4.1-flash-1017", provider: "scaleway" },
		smart: { model: "glm-5.3", provider: "scaleway" },
		transcription: { model: "whisper-large-v3", provider: "scaleway" },
	});
});

it("the download carries the log's lines and keeps a formula as text", () => {
	const allowed = orgChosen.history.find((c) => c.kind === "allowed");
	const csv = changesCsv(
		allowed ? [{ ...allowed, why: '=HYPERLINK("x")' }] : [],
		"en-US",
	);
	expect(csv.split("\r\n")[0]).toBe('"When","Change","By","Why"');
	expect(csv).toContain('"Google Cloud allowed","dembrane"');
	expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
});

it("the change log names the tier that changed, one line each", () => {
	org = orgChosen;
	show("changes");
	const text = screen.getByTestId("ai-changes").textContent ?? "";
	expect(text).toContain(
		"Fast model: Scaleway, DeepSeek V4.1 Flash → Google Cloud, Gemini 3.8 Flash",
	);
	expect(text).toContain(
		"Smart model: Scaleway, GLM 5.3 → Google Cloud, Gemini 3.8 Flash",
	);
});

it("the staff timeline says a change as the log does, one line for each tier", () => {
	const setting = (analysis: string, enabled: string[]) => ({
		defaults: { analysis, transcription: "scaleway" },
		enabled: { analysis: enabled, transcription: enabled },
	});
	expect(
		aiEventLines({
			detail: {
				after: setting("google", ["scaleway", "google"]),
				before: setting("scaleway", ["scaleway"]),
				models: {
					after: { fast: "gemini-3.8-flash", smart: "gemini-4-neon" },
					before: { fast: "deepseek-v4.1-flash-1017", smart: "glm-5.3" },
				},
			},
			type: "ai_providers.changed",
		}),
	).toEqual([
		"Fast model: Scaleway, DeepSeek V4.1 Flash → Google Cloud, Gemini 3.8 Flash",
		"Smart model: Scaleway, GLM 5.3 → Google Cloud, Gemini 4 Neon",
		"Google Cloud allowed",
	]);
	// A line from before the split names one analysis model for both tiers.
	expect(
		aiEventLines({
			detail: {
				after: setting("scaleway", ["scaleway"]),
				before: setting("scaleway", ["scaleway"]),
				models: {
					after: { analysis: "qwen3.5-397b-a17b" },
					before: { analysis: "glm-5.3" },
				},
			},
			type: "ai_providers.changed",
		}),
	).toEqual([
		"Fast model: Scaleway, GLM 5.3 → Scaleway, Qwen3.5 397B",
		"Smart model: Scaleway, GLM 5.3 → Scaleway, Qwen3.5 397B",
	]);
	expect(modelName("gemini-4-neon")).toBe("Gemini 4 Neon");
	expect(modelName("some-new-model")).toBe("some-new-model");
});

const text = (id: string) => screen.queryByTestId(id)?.textContent ?? null;

it("a Google transcription model says its price for an hour and what last month would have cost", () => {
	org = orgAllowed;
	show("transcription");
	// Scaleway is included in the plan.
	expect(text("cost-transcription-whisper-large-v3")).toBe("Included");
	fireEvent.click(card("provider-transcription-google"));
	expect(text("cost-transcription-gemini-3.8-flash")).toBe(
		"€0.33 / hr~€28 at last month's usage",
	);
	expect(text("cost-transcription-gemini-4-carbon")).toBe(
		"€1.78 / hr~€149 at last month's usage",
	);
});

it("a Google tier model says only the estimate for its own tier, and Scaleway's say Included", () => {
	org = orgAllowed;
	show("analysis");
	for (const id of ["glm-5.3", "qwen3.5-397b-a17b"])
		expect(text(`cost-fast-${id}`)).toBe("Included");
	fireEvent.click(card("provider-fast-google"));
	expect(text("cost-fast-gemini-3.8-flash")).toBe("~€17 at last month's usage");
	expect(text("cost-fast-gemini-4-neon")).toBe("~€67 at last month's usage");
	// The smart tier is priced on its own tokens, on the same page and provider.
	expect(text("cost-smart-gemini-3.8-flash")).toBe("~€5 at last month's usage");
	expect(text("cost-smart-gemini-4-neon")).not.toBeNull();
});

it("with no use last month there is no estimate, and the rate stays", () => {
	org = orgNoUse;
	show("transcription");
	fireEvent.click(card("provider-transcription-google"));
	expect(text("cost-transcription-gemini-3.8-flash")).toBe("€0.33 / hr");
	cleanup();
	show("analysis");
	expect(screen.queryByTestId("cost-fast-gemini-3.8-flash")).toBeNull();
});

it("less than a euro reads as under a euro", () => {
	org = {
		...orgChosen,
		model_costs: {
			fast: {
				"gemini-3.8-flash": {
					month_micro_eur: 640_000,
					per_hour_micro_eur: null,
				},
			},
		},
	};
	show("analysis");
	expect(text("cost-fast-gemini-3.8-flash")).toBe(
		"Under €1 at last month's usage",
	);
});
