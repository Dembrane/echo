// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { apiNoAuth, type SharedReceiptView } from "@/lib/api";
import {
	clearAllParticipantTokens,
	setParticipantToken,
} from "@/lib/participantToken";
import { ParticipantSharedReceipt } from "./ParticipantSharedReceipt";

vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: { id: "p-1", is_conversation_allowed: true },
		isLoading: false,
	}),
}));

const shared: SharedReceiptView = {
	checked_at: "2026-12-03T10:00:00.000Z",
	items: [
		{ block: "title", id: "title", text: "Market day" },
		{
			block: "summary",
			id: "summary",
			label: "Summary",
			text: "- We spoke about the market.",
		},
		{
			block: "popcorn",
			id: "p1",
			kind: "need",
			phrase: "More benches",
			quote: "We need somewhere to sit",
		},
	],
	language: "en",
	markdown: "# Market day",
};

/** Every request the page sends, answered from `answer`. */
const requests: InternalAxiosRequestConfig[] = [];
let answer: { status: number; data: unknown } = { data: shared, status: 200 };
const adapter: AxiosAdapter = async (config) => {
	requests.push(config);
	const response = {
		config,
		data: answer.data,
		headers: {},
		status: answer.status,
		statusText: "",
	};
	if (answer.status >= 400)
		throw Object.assign(new Error("failed"), { config, response });
	return response;
};

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	apiNoAuth.defaults.adapter = adapter;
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
});

afterEach(() => {
	cleanup();
	requests.length = 0;
	answer = { data: shared, status: 200 };
	clearAllParticipantTokens();
});

const renderShared = (path = "/p-1/receipt?k=r1.token") =>
	render(
		<QueryClientProvider
			client={
				new QueryClient({ defaultOptions: { queries: { retry: false } } })
			}
		>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={[path]}>
						<Routes>
							<Route
								path="/:projectId/receipt"
								element={<ParticipantSharedReceipt />}
							/>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);

it("renders the approved items with the read-only badge", async () => {
	renderShared();
	expect(await screen.findByText("Market day")).toBeTruthy();
	expect(screen.getByText("Summary")).toBeTruthy();
	expect(screen.getByText("We spoke about the market.")).toBeTruthy();
	expect(screen.getByText("Popcorns")).toBeTruthy();
	expect(screen.getByText("More benches")).toBeTruthy();
	expect(screen.getByText("“We need somewhere to sit”")).toBeTruthy();
	expect(screen.getByText("Checked by table · Read-only")).toBeTruthy();
});

it("names a popcorn by its kind, and starts its quote where the phrase's text starts", async () => {
	renderShared();
	const phrase = await screen.findByText("More benches");
	expect(screen.getByText("Need")).toBeTruthy();
	expect(screen.queryByText(/Popcorn ·/)).toBeNull();
	expect(phrase.className).toContain("px-2");
	expect(screen.getByText("“We need somewhere to sit”").className).toContain(
		"ps-2",
	);
});

it("offers no control that changes the receipt", async () => {
	renderShared();
	await screen.findByText("Market day");
	const names = [
		...screen.queryAllByRole("button"),
		...screen.queryAllByRole("link"),
	].map((el) => el.textContent ?? "");
	expect(names.length).toBeGreaterThan(0);
	for (const name of names)
		expect(name).not.toMatch(/edit|keep|leave out|put back|revise|skip/i);
	expect(screen.getByTestId("portal-receipt-shared-save-button")).toBeTruthy();
	expect(
		screen
			.getByTestId("portal-receipt-shared-record-button")
			.getAttribute("href"),
	).toContain("/p-1/start");
});

it("sends the share token in its own header and no participant token", async () => {
	setParticipantToken("c-1", "p1.some.sig");
	renderShared();
	await screen.findByText("Market day");
	expect(requests).toHaveLength(1);
	const [request] = requests;
	expect(request.url).toBe("/verify/receipt/shared");
	expect(request.headers.get("X-Receipt-Share")).toBe("r1.token");
	expect(request.headers.has("X-Participant-Token")).toBe(false);
	expect(request.url).not.toContain("r1.token");
	expect(request.params).toEqual({ project_id: "p-1" });
});

it("reads the share under the project in its link", async () => {
	renderShared("/p-2/receipt?k=r1.token");
	await screen.findByText("Market day");
	expect(requests.map((r) => r.params)).toEqual([{ project_id: "p-2" }]);
});

it("shows the unavailable view when the server does not know the token", async () => {
	answer = {
		data: { code: "verify.receipt_not_found" },
		status: 404,
	};
	renderShared();
	expect(
		await screen.findByTestId("portal-receipt-shared-unavailable"),
	).toBeTruthy();
	expect(screen.queryByText("Market day")).toBeNull();
});

it("shows the unavailable view, and asks nothing, without a token", async () => {
	renderShared("/p-1/receipt");
	expect(
		await screen.findByText("This receipt is not available."),
	).toBeTruthy();
	expect(requests).toHaveLength(0);
});

it("reads a popcorn of a kind this build does not know as a plain popcorn", async () => {
	answer = {
		data: {
			...shared,
			items: [
				...shared.items,
				{
					block: "popcorn",
					id: "p2",
					kind: "worry",
					phrase: "Too much traffic",
					quote: null,
				},
			],
		},
		status: 200,
	};
	renderShared();
	expect(await screen.findByText("Too much traffic")).toBeTruthy();
	expect(screen.getByText("Need")).toBeTruthy();
	expect(screen.getByText("Popcorn")).toBeTruthy();
	expect(screen.queryByText(/undefined/)).toBeNull();
});
