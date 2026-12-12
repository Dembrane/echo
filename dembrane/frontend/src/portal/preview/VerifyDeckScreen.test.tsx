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
import { VerifyDeckContext, VerifyDeckScreen } from "./PreviewScreens";

vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));

const message = (highlight: PreviewHighlight | null) =>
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

const renderDeck = (highlight: PreviewHighlight | null) => {
	const client = new QueryClient({
		defaultOptions: {
			queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
		},
	});
	const m = message(highlight);
	seedPreview(client, "p1", m);
	undo = answerRequests(client, "p1");
	render(
		<QueryClientProvider client={client}>
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<VerifyDeckContext.Provider
						value={{ key: String(highlight), open: !!highlight }}
					>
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
	fireEvent.click(await screen.findByRole("button", { name: /looks right/i }));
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

it("without a highlight the deck opens on Start checking", async () => {
	renderDeck(null);
	expect(await screen.findByTestId("portal-receipt-start-button")).toBeTruthy();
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
