// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { apiNoAuth, type SharedReceiptView } from "@/lib/api";
import {
	clearAllParticipantTokens,
	setParticipantToken,
} from "@/lib/participantToken";
import { ParticipantSharedReceipt } from "./ParticipantSharedReceipt";

const project = vi.hoisted(() => ({
	data: {
		id: "p-1",
		is_conversation_allowed: true,
		is_project_invite_enabled: true,
	},
}));

vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({ data: project.data, isLoading: false }),
}));

// The map is slice B's; here only what the route hands it matters.
vi.mock("@/portal/components/map/PopcornMap", () => ({
	PopcornMap: (props: { projectId: string; token: string }) => (
		<div
			data-testid="popcorn-map"
			data-project={props.projectId}
			data-token={props.token}
		/>
	),
}));

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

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
	project.data = {
		id: "p-1",
		is_conversation_allowed: true,
		is_project_invite_enabled: true,
	};
});

/** Where a navigation lands, with what it carried. */
const Probe = () => {
	const location = useLocation();
	return (
		<div
			data-testid="probe"
			data-path={`${location.pathname}${location.search}`}
			data-own={String((location.state as { own?: boolean } | null)?.own)}
		/>
	);
};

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
							{/* useI18nNavigate puts the language in front. */}
							<Route path="*" element={<Probe />} />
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
	expect(screen.queryByText(/somewhere to sit/)).toBeNull();
	expect(screen.getByText("Read-only copy")).toBeTruthy();
	const stamp = screen.getByTestId("portal-receipt-checked");
	expect(stamp.textContent).toContain("Verified by participants");
	expect(screen.queryByText(/\d+ of \d+ verified|Unverified/i)).toBeNull();
	expect(screen.queryByTestId("portal-receipt-keep-button")).toBeNull();
	expect(stamp.querySelector("time")?.dateTime).toBe(
		"2026-12-03T10:00:00.000Z",
	);
});

it("gives the popcorn icon its accessible kind without repeating a quote", async () => {
	renderShared();
	const phrase = await screen.findByText("More benches");
	expect(screen.getByText("Need")).toBeTruthy();
	expect(screen.queryByText(/Popcorn ·/)).toBeNull();
	expect(phrase.querySelector("svg")).toBeTruthy();
	const toggle = screen.getByRole("button", { name: /More benches/ });
	fireEvent.click(toggle);
	expect(screen.getByText("“We need somewhere to sit”")).toBeTruthy();
	fireEvent.click(toggle);
	expect(screen.queryByText(/somewhere to sit/)).toBeNull();
	expect(
		screen.getByText("Need").parentElement?.querySelector("svg"),
	).toBeTruthy();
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

const withoutPopcorns = () => ({
	data: { ...shared, items: shared.items.filter((i) => i.block !== "popcorn") },
	status: 200,
});

it("with a Popcorn, the pill opens the map, as a reader's and not as the participant's own", async () => {
	renderShared();
	const pill = await screen.findByTestId("portal-map-entry-button");
	expect(pill.textContent).toBe("See the map");
	expect(pill.tagName).toBe("BUTTON");
	expect(pill.getAttribute("href")).toBeNull();
	const record = screen.getByTestId("portal-receipt-shared-record-button");
	expect(record.dataset.variant).toBe("default");
	expect(screen.queryByTestId("portal-start-project-link")).toBeNull();

	fireEvent.click(pill);
	const probe = await screen.findByTestId("probe");
	expect(probe.dataset.path).toMatch(
		/^(\/[a-z]{2}(-[A-Z]{2})?)?\/p-1\/receipt\?k=r1\.token&view=map$/,
	);
	expect(probe.dataset.own).toBe("false");
});

it("?view=map mounts the map with the share token and spends no receipt read", async () => {
	renderShared("/p-1/receipt?k=r1.token&view=map");
	const map = await screen.findByTestId("popcorn-map");
	expect(map.dataset.project).toBe("p-1");
	expect(map.dataset.token).toBe("r1.token");
	expect(requests).toHaveLength(0);
	expect(screen.queryByText("Market day")).toBeNull();
});

it("?view=map without a token is the receipt page's unavailable view", async () => {
	renderShared("/p-1/receipt?view=map");
	expect(
		await screen.findByTestId("portal-receipt-shared-unavailable"),
	).toBeTruthy();
	expect(screen.queryByTestId("popcorn-map")).toBeNull();
});

it("without a Popcorn, the invitation is the next step", async () => {
	answer = withoutPopcorns();
	renderShared();
	const link = await screen.findByTestId("portal-start-project-link");
	expect(link.tagName).toBe("BUTTON");
	expect(link.getAttribute("href")).toBeNull();
	expect(link.textContent).toBe("Create a dembrane portal");
	expect(
		screen.getByTestId("portal-receipt-shared-record-button").dataset.variant,
	).toBe("default");
	expect(screen.queryByTestId("portal-map-entry-button")).toBeNull();
});

it("the final invitation follows the host's dembrane offer switch", async () => {
	answer = withoutPopcorns();
	project.data.is_project_invite_enabled = false;
	renderShared();
	await screen.findByText("Market day");
	await new Promise((r) => setTimeout(r, 0));
	expect(screen.queryByTestId("portal-start-project-link")).toBeNull();
});
