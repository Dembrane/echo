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
	waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { portalDefaults } from "@/components/project/portal-editor/portalForm";
import { buildPreviewMessage } from "@/components/project/portal-editor/preview/buildPreviewMessage";
import type { PreviewHighlight } from "@/lib/portalPreview/protocol";
import { DEFAULT_RECEIPT_TEMPLATE } from "@/lib/receiptTemplate";
import { ReceiptDeck } from "../components/verify/ReceiptDeck";
import {
	answerRequests,
	PREVIEW_CONVERSATION_ID,
	previewReceipt,
	seedPreview,
} from "./fixtures";
import {
	RecordingScreen,
	VerifyDeckContext,
	VerifyDeckScreen,
} from "./PreviewScreens";

vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));

type Tried = Parameters<typeof buildPreviewMessage>[0]["tried"];

const message = (highlight: PreviewHighlight | null, tried?: Tried) =>
	buildPreviewMessage({
		highlight,
		legal: null,
		screen: "verify-deck",
		tags: [],
		topics: {
			available_topics: [
				{ is_custom: false, key: "agreements", translations: {} },
				{ is_custom: false, key: "actions", translations: {} },
			],
			selected_topics: ["agreements", "actions"],
		} as never,
		tried,
		values: {
			...portalDefaults({ id: "p1", language: "en" } as Project, [
				"agreements",
				"actions",
			]),
			is_verify_enabled: true,
			receipt_template: {
				...DEFAULT_RECEIPT_TEMPLATE,
				demographics: { fields: [{ key: "age", label: "Age" }], on: true },
				// Popcorns are off by default; these tests cover every block.
				popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
			},
		},
	});

let undo: (() => void) | null = null;
afterEach(() => {
	cleanup();
	undo?.();
	undo = null;
});

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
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
	if (!globalThis.ResizeObserver)
		globalThis.ResizeObserver = class {
			disconnect() {}
			observe() {}
			unobserve() {}
		};
});

const renderDeck = (highlight: PreviewHighlight | null, tried?: Tried) => {
	const client = new QueryClient({
		defaultOptions: {
			queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
		},
	});
	const m = message(highlight, tried);
	seedPreview(client, "p1", m);
	undo = answerRequests(client, "p1");
	render(
		<QueryClientProvider client={client}>
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<VerifyDeckContext.Provider value={{ key: String(highlight) }}>
						<MemoryRouter
							initialEntries={[
								`/en-US/p1/conversation/${PREVIEW_CONVERSATION_ID}/verify`,
							]}
						>
							<Routes>
								<Route
									path="/:language/:projectId/conversation/:conversationId/verify"
									element={<VerifyDeckScreen />}
								>
									<Route index element={<ReceiptDeck />} />
								</Route>
							</Routes>
						</MemoryRouter>
					</VerifyDeckContext.Provider>
				</I18nProvider>
			</MantineProvider>
		</QueryClientProvider>,
	);
	return client;
};

it("builds the deck from the template: title, one summary, who took part, three popcorns", () => {
	const view = previewReceipt(message(null));
	expect(view.plan.map((p) => p.id)).toEqual([
		"title",
		"summary",
		"demographics",
		"popcorns",
	]);
	expect(view.items.map((i) => i.id)).toEqual([
		"title",
		"summary",
		"demographics",
		"p1",
		"p2",
		"p3",
	]);
	expect(view.items.every((i) => i.shown_at && i.status === "pending")).toBe(
		true,
	);
	// The example or tried result is the one summary, whatever the number of topics.
	const summary = view.items.find((i) => i.block === "summary");
	expect(summary).toMatchObject({
		label: "Summary",
		text: message(null).verify?.text,
		topic_key: "",
	});
});

it("by default the deck is the title and the summary", () => {
	const m = message(null);
	const view = previewReceipt({
		...m,
		project: { ...m.project, receipt_template: DEFAULT_RECEIPT_TEMPLATE },
	});
	expect(view.plan.map((p) => p.id)).toEqual(["title", "summary"]);
});

it("puts the card the open option changes first", () => {
	expect(previewReceipt(message("verify-who")).items[0]?.id).toBe(
		"demographics",
	);
	expect(previewReceipt(message("verify-moments")).items[0]?.block).toBe(
		"popcorn",
	);
});

it("opens on the highlighted card, and checking it works inside the frame", async () => {
	const send = vi.spyOn(window, "fetch");
	const client = renderDeck("verify-who");
	const card = await screen.findByTestId("portal-receipt-card-demographics");
	expect(card.getAttribute("data-item")).toBe("demographics");
	fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
	await waitFor(() => {
		const view = client.getQueryData<{
			items: { id: string; status: string }[];
		}>(["verify", "receipt", PREVIEW_CONVERSATION_ID]);
		expect(view?.items.find((i) => i.id === "demographics")?.status).toBe(
			"approved",
		);
	});
	expect(send).not.toHaveBeenCalled();
});

it("opens directly on the title without a highlight", async () => {
	renderDeck(null);
	expect(await screen.findByTestId("portal-receipt-card-title")).toBeTruthy();
	expect(screen.queryByTestId("portal-receipt-start-button")).toBeNull();
});

// The deck's example wording is hand-written; only a Try it result is the model's.
it("tags no example summary as Generated", async () => {
	renderDeck("verify-summary");
	const summary = await screen.findByTestId("portal-receipt-card-summary");
	expect(summary.querySelector("[data-model-label]")).toBeNull();
});

it("tags no example title as Generated", async () => {
	renderDeck("verify-title");
	const title = await screen.findByTestId("portal-receipt-card-title");
	expect(title.querySelector("[data-model-label]")).toBeNull();
});

it("tags the summary a Try it run wrote as Generated", async () => {
	renderDeck("verify-summary", {
		kind: "verify",
		result: { key: "agreements", source: "model", text: "Run the late bus." },
	});
	const summary = await screen.findByTestId("portal-receipt-card-summary");
	expect(summary.querySelector("[data-model-label]")?.textContent).toBe(
		"Generated",
	);
});

it("draws the recording screen's frame on the Verify lens", async () => {
	renderDeck("verify-title");
	await screen.findByTestId("portal-receipt-card-title");
	expect(screen.getByTestId("portal-audio-stop-button")).toBeTruthy();
	expect(
		screen.getByTestId("portal-lens-verify").getAttribute("aria-selected"),
	).toBe("true");
	expect(screen.queryByTestId("portal-lens-verify-chip")).toBeNull();
});

// Talk starts on the host's first question. Back opens the recording instructions.
const renderTalk = (
	description: string,
	verify: boolean,
	followUp?: string,
	explore = !!followUp,
) => {
	const client = new QueryClient({
		defaultOptions: {
			queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
		},
	});
	const m = buildPreviewMessage({
		highlight: null,
		legal: null,
		screen: "recording",
		tags: [],
		topics: undefined,
		values: {
			...portalDefaults({ id: "p1", language: "en" } as Project),
			default_conversation_description: description,
			is_get_reply_enabled: explore,
			is_verify_enabled: verify,
			is_verify_on_finish_enabled: verify,
		},
	});
	seedPreview(client, "p1", m);
	undo = answerRequests(client, "p1");
	render(
		<QueryClientProvider client={client}>
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<MemoryRouter
						initialEntries={[
							`/en-US/p1/conversation/${PREVIEW_CONVERSATION_ID}`,
						]}
					>
						<Routes>
							<Route
								path="/:language/:projectId/conversation/:conversationId"
								element={<RecordingScreen followUp={followUp} />}
							/>
							<Route
								path="/:language/:projectId/conversation/:conversationId/verify"
								element={<div data-testid="landed-verify" />}
							/>
							<Route
								path="/:language/:projectId/conversation/:conversationId/finish"
								element={<div data-testid="landed-finish" />}
							/>
						</Routes>
					</MemoryRouter>
				</I18nProvider>
			</MantineProvider>
		</QueryClientProvider>,
	);
};

it("opens on the first question and offers Agenda, Talk and Verify", async () => {
	renderTalk("1. What works well?\n\n---\n\nThink of a place you like.", true);
	expect((await screen.findByTestId("portal-talk-question")).textContent).toBe(
		"What works well?",
	);
	expect(screen.queryByText(/Swipe right/)).toBeNull();
	const lenses = screen
		.getByTestId("portal-lens-rail")
		.querySelectorAll('[role="tab"]');
	expect([...lenses].map((l) => l.getAttribute("data-testid"))).toEqual([
		"portal-lens-agenda",
		"portal-lens-talk",
		"portal-lens-verify",
	]);
	expect(screen.getByTestId("portal-talk-count").textContent).toBe(
		"Host question",
	);
	expect(screen.getByTestId("portal-talk-kicker").textContent).toBe(
		"From your host",
	);

	fireEvent.click(screen.getByTestId("portal-talk-next-button"));
	expect(screen.queryByText(/Swipe right/)).toBeNull();
	expect(screen.getByTestId("portal-talk-question").textContent).toBe(
		"Think of a place you like.",
	);
	expect(screen.getByTestId("portal-talk-kicker").textContent).toBe(
		"From your host",
	);
	fireEvent.click(screen.getByTestId("portal-talk-previous-button"));
	fireEvent.click(screen.getByTestId("portal-talk-previous-button"));
	expect(screen.getByTestId("portal-talk-instructions").textContent).toContain(
		"Please record your response",
	);
	expect(screen.queryByTestId("portal-talk-good-button")).toBeNull();
	// The Dock's pill leads on, Back beside it; the rail is progress only.
	expect(screen.getByTestId("portal-talk-next-button").textContent).toBe(
		"Next question",
	);
	expect(
		screen.getByTestId("portal-talk-rail").querySelectorAll("button"),
	).toHaveLength(0);
	fireEvent.click(screen.getByTestId("portal-talk-next-button"));
	expect(screen.getByTestId("portal-talk-question").textContent).toBe(
		"What works well?",
	);
	// Back on Card 1 undoes starting to record: the Now paused menu, as Stop opens it.
	fireEvent.click(screen.getByTestId("portal-talk-previous-button"));
	expect(screen.getByTestId("portal-talk-instructions")).toBeTruthy();
	fireEvent.click(screen.getByTestId("portal-talk-previous-button"));
	expect(
		(await screen.findByTestId("portal-audio-verify-button")).textContent,
	).toBe("Review what you shared");
	fireEvent.click(screen.getByTestId("portal-audio-verify-button"));
	expect(await screen.findByTestId("landed-verify")).toBeTruthy();
});

it("can return from Agenda to the instructions without Verify or host questions", async () => {
	renderTalk("", false);
	const instructions = await screen.findByTestId("portal-talk-instructions");
	expect(screen.queryByTestId("portal-lens-verify")).toBeNull();
	fireEvent.click(screen.getByRole("tab", { name: "Agenda" }));
	const agenda = screen.getByTestId("portal-agenda");
	await waitFor(() => expect(agenda.textContent).toContain("Receipt"));
	expect(agenda.textContent).not.toContain("Verify");
	fireEvent.click(screen.getByRole("button", { name: /Continue talking/ }));
	expect(screen.queryByTestId("portal-agenda")).toBeNull();
	expect(screen.getByTestId("portal-talk-instructions")).toBe(instructions);
	expect(screen.queryByTestId("portal-talk-rail")).toBeNull();
	expect(screen.queryByTestId("portal-talk-check-receipt-button")).toBeNull();
	expect(screen.getByTestId("portal-talk-finish-button")).toBeTruthy();
});

it("lets the host preview the finish screen without rating a question", async () => {
	renderTalk("5. What would help?\n---", false);
	await screen.findByTestId("portal-talk-finish-button");
	expect(screen.queryByTestId("portal-talk-good-button")).toBeNull();
	expect(screen.queryByTestId("portal-talk-next-button")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Finish recording" }));
	expect(await screen.findByTestId("landed-finish")).toBeTruthy();
});

it("previews the configured follow-up and ends with Finish recording", async () => {
	renderTalk("What would help?", false, undefined, true);
	fireEvent.click(await screen.findByTestId("portal-talk-next-button"));
	expect(screen.getByTestId("portal-talk-finish-button")).toBeTruthy();
	expect(screen.queryByTestId("portal-talk-next-button")).toBeNull();
});

it("shows a sample AI follow-up after the host's cards, marked apart from them", async () => {
	renderTalk(
		"What works well?\n\n---\n\nThink of a place you like.",
		true,
		"Why there?",
	);
	expect(await screen.findByTestId("portal-talk-count")).toBeTruthy();
	const kicker = () => screen.getByTestId("portal-talk-kicker");
	const card = () => screen.getByTestId("portal-conversation-description");
	expect(kicker().textContent).toBe("From your host");
	expect(card().getAttribute("data-source")).toBe("starter");
	fireEvent.click(screen.getByTestId("portal-talk-next-button"));
	expect(kicker().textContent).toBe("From your host");
	expect(screen.getByTestId("portal-talk-next-button").textContent).toBe(
		"Next question",
	);
	fireEvent.click(screen.getByTestId("portal-talk-next-button"));
	expect(screen.getByTestId("portal-talk-question").textContent).toBe(
		"Why there?",
	);
	expect(screen.getByTestId("portal-talk-count").textContent).toBe("Explore");
	expect(kicker().textContent).toBe("SuggestedGenerated");
	expect(kicker().querySelector("[data-model-label]")?.textContent).toBe(
		"Generated",
	);
	expect(kicker().getAttribute("data-source")).toBe("ai");
	expect(card().getAttribute("data-source")).toBe("ai");
});
