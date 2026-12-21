// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { bff } from "@/lib/bff";
import { ApiRequestError } from "@/lib/errors/read";
import { openConfirm } from "@/lib/openConfirm";
import { PilotInvitation } from "./PilotInvitation";
import { PilotRoute } from "./PilotRoute";
// Compile the lazy player with the test module. The first navigation should
// exercise Suspense and the request, without timing the test runner's bundler.
import "./PilotSession";

vi.mock("@/lib/bff", () => ({ bff: { get: vi.fn(), post: vi.fn() } }));
// Exercise the real invitation link without asking jsdom to draw its canvas.
vi.mock("react-qrcode-logo", () => ({ QRCode: () => null }));
vi.mock("./i18n", () => ({ usePilotCatalog: () => true }));
vi.mock("@/features/report-v2/i18n", () => ({
	useReportV2Catalog: () => true,
}));
vi.mock("@/components/common/BeautifulLoading", () => ({
	BeautifulLoading: () => null,
}));
vi.mock("@/lib/openConfirm", () => ({ openConfirm: vi.fn() }));

const data: PilotSnapshot = {
	audience: "host",
	conversations: [
		{ id: "convABC12345", number: 4, recordedAt: null, title: null },
	],
	points: [
		{
			conversationId: "convABC12345",
			evidence: null,
			id: "p123456789ab",
			kind: null,
			origin: "present",
			phrase: "Keep the benches",
			revision: "v1",
			roomEligible: true,
			verbatim: false,
			verified: false,
		},
	],
	truncated: false,
};

beforeAll(() => {
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
	globalThis.ResizeObserver ||= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver;
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia = vi.fn().mockImplementation((media) => ({
		addEventListener() {},
		matches: false,
		media,
		removeEventListener() {},
	}));
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	vi.mocked(bff.get).mockReset();
});

const origin = "/en-US/w/room/projects/demo/present?results=tensions";
const pilot = "/en-US/w/room/projects/demo/present/map";

function show(entry = origin) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const router = createMemoryRouter(
		[
			{
				children: [
					{ element: <PilotInvitation projectId="demo" />, path: "present" },
					{ element: <div>Ask home</div>, path: "chats/new" },
					{ element: <PilotRoute />, path: "present/map" },
				],
				path: "/:language/w/:workspaceId/projects/:projectId",
			},
		],
		{ initialEntries: [entry] },
	);
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<QueryClientProvider client={client}>
					<RouterProvider router={router} />
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
	return { client, router };
}

describe("the private Map", () => {
	it("keeps an uninvited project on the existing page without fetching results", async () => {
		vi.mocked(bff.get).mockResolvedValue({ enabled: false });
		const { client } = show();
		await waitFor(() => expect(client.isFetching()).toBe(0));
		expect(screen.queryByRole("link")).toBeNull();
		expect(bff.get).toHaveBeenCalledTimes(1);
		expect(bff.get).toHaveBeenCalledWith(
			"/present/projects/demo/map-pilot/access",
		);
	});

	it("offers Map and Popcorn next to the preview without starting analysis or changing the screen", async () => {
		vi.mocked(bff.get).mockResolvedValue({ enabled: true });
		const { router } = show();
		const play = await screen.findByRole("link", { name: "Play Popcorn" });
		expect(play.getAttribute("href")).toBe(`${pilot}?view=popcorn`);
		const link = await screen.findByRole("link", { name: "Private Map" });
		expect(link.getAttribute("href")).toBe(pilot);
		expect(screen.queryByText("Try the Map privately")).toBeNull();
		expect(router.state.location.search).toBe("?results=tensions");
		expect(bff.get).toHaveBeenCalledTimes(1);
		expect(bff.post).not.toHaveBeenCalled();
	});

	it("keeps a private draft when the host changes from Map to Present and back", async () => {
		vi.mocked(bff.get).mockResolvedValue(data);
		const { router } = show(pilot);
		fireEvent.click(
			await screen.findByRole("button", { name: "Add this view to story" }),
		);
		await act(() => router.navigate(`${pilot}?view=popcorn`));
		expect(await screen.findByTestId("map-popcorn")).toBeTruthy();
		await act(() => router.navigate(pilot));
		await waitFor(() => expect(screen.queryByTestId("map-popcorn")).toBeNull());
		fireEvent.click(screen.getByRole("button", { name: "Story" }));
		expect(
			screen.getByRole("button", { name: "Rehearse from start" }),
		).toBeTruthy();
		expect(openConfirm).not.toHaveBeenCalled();
		expect(bff.post).not.toHaveBeenCalled();
	});

	it("keeps the modes in one header and carries the content choice through each mode", async () => {
		vi.mocked(bff.get).mockResolvedValue(data);
		show(pilot);
		const settings = await screen.findByRole("button", {
			name: "View settings",
		});
		const head = screen.getByTestId("presentation-map").closest("header");
		expect(head).toBeTruthy();
		expect(head?.contains(settings)).toBe(false);
		expect(screen.queryByTestId("presentation-conversations")).toBeNull();
		fireEvent.click(settings);
		expect(
			await screen.findByRole("menuitem", { name: "Local Map" }),
		).toBeTruthy();
		expect(screen.getByRole("menuitem", { name: "Arguments" })).toBeTruthy();
		fireEvent.click(screen.getByRole("menuitem", { name: "Conversations" }));
		for (const mode of ["popcorn", "slides", "map"]) {
			const switcher = screen.getByTestId(`presentation-${mode}`);
			expect(head?.contains(switcher)).toBe(true);
			fireEvent.click(switcher);
			await waitFor(() => {
				expect(switcher.getAttribute("aria-pressed")).toBe("true");
				expect(
					screen
						.getByTestId("presentation-content")
						.getAttribute("data-content"),
				).toBe("conversations");
			});
		}
		expect(bff.post).not.toHaveBeenCalled();
	});

	it("opens only the host projection and restores the previous results tab", async () => {
		vi.mocked(bff.get).mockImplementation(async (path) =>
			path.endsWith("/access") ? { enabled: true } : data,
		);
		const { router } = show();
		fireEvent.click(await screen.findByRole("link", { name: "Private Map" }));
		expect(await screen.findByText(/Keep the benches/)).toBeTruthy();
		expect(router.state.location.pathname).toBe(pilot);
		expect(bff.get).toHaveBeenCalledWith(
			"/present/projects/demo/map-pilot/host",
		);
		fireEvent.click(screen.getByRole("button", { name: "Back to Present" }));
		await waitFor(() =>
			expect(router.state.location.search).toBe("?results=tensions"),
		);
		expect(bff.post).not.toHaveBeenCalled();
	});

	it("keeps a return to Ask available when a draft opened the rehearsal in another tab", async () => {
		vi.mocked(bff.get).mockResolvedValue(data);
		const { router } = show(`${pilot}?from=ask`);
		fireEvent.click(await screen.findByRole("button", { name: "Back to Ask" }));
		expect(await screen.findByText("Ask home")).toBeTruthy();
		expect(router.state.location.pathname).toBe(
			"/en-US/w/room/projects/demo/chats/new",
		);
	});

	it("erases private content after a failed access recheck", async () => {
		vi.mocked(bff.get)
			.mockResolvedValueOnce(data)
			.mockRejectedValue(new ApiRequestError(403, {}));
		const { client } = show(pilot);
		expect(await screen.findByText(/Keep the benches/)).toBeTruthy();
		await client.invalidateQueries({
			queryKey: ["project", "demo", "map-pilot"],
		});
		expect(
			await screen.findByText(/unavailable for this project/),
		).toBeTruthy();
		expect(screen.queryByText(/Keep the benches/)).toBeNull();
	});

	it("explains why the previous phrases disappeared without starting a new analysis", async () => {
		vi.mocked(bff.get).mockResolvedValue({ ...data, staleConversations: 2 });
		show(pilot);
		expect(await screen.findByText(/2 conversations changed/)).toBeTruthy();
		expect(bff.post).not.toHaveBeenCalled();
	});
	it("rehearses without writes and warns before leaving", async () => {
		vi.mocked(bff.get).mockImplementation(async (path) =>
			path.endsWith("/access") ? { enabled: true } : data,
		);
		const { router } = show();
		fireEvent.click(await screen.findByRole("link", { name: "Private Map" }));
		fireEvent.click(
			await screen.findByRole("button", { name: "Add this view to story" }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Rehearse from start" }),
		);
		expect(screen.getByText("1 / 1")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Hide story" }));
		expect(screen.getByText(/Keep the benches/)).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Resume" }));
		expect(screen.getByText("1 / 1")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Back to Present" }));
		await waitFor(() => expect(openConfirm).toHaveBeenCalledTimes(1));
		expect(router.state.location.pathname).toBe(pilot);
		vi.mocked(openConfirm).mock.calls.at(-1)?.[0].onCancel?.();
		await waitFor(() =>
			expect(
				[...router.state.blockers.values()].every((b) => b.state !== "blocked"),
			).toBe(true),
		);
		expect(screen.getByText("1 / 1")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Back to Present" }));
		await waitFor(() => expect(openConfirm).toHaveBeenCalledTimes(2));
		vi.mocked(openConfirm).mock.calls.at(-1)?.[0].onConfirm?.();
		await waitFor(() =>
			expect(router.state.location.search).toBe("?results=tensions"),
		);
		expect(bff.post).not.toHaveBeenCalled();
	});
	it("starts with approved conversation text and picks up the first points without asking for analysis", async () => {
		const summary = "A seat where the first bus stops.";
		vi.mocked(bff.get).mockResolvedValue({
			...data,
			canOpenConversations: true,
			conversations: [{ ...data.conversations[0], summary }],
			points: [],
		});
		const { client } = show(`${pilot}?view=popcorn`);
		expect(await screen.findByTestId("map-popcorn")).toBeTruthy();
		expect(
			screen.getByTestId("presentation-content").getAttribute("data-content"),
		).toBe("conversations");
		expect(screen.queryByTestId("presentation-points")).toBeNull();
		expect(screen.getByTestId("map-present")).toBeTruthy();
		expect(screen.getAllByText(summary).length).toBeGreaterThan(0);
		expect(bff.get).toHaveBeenCalledTimes(1);
		vi.mocked(bff.get).mockResolvedValue(data);
		await act(async () => {
			await client.invalidateQueries({
				queryKey: ["project", "demo", "map-pilot"],
			});
		});
		await waitFor(() =>
			expect(
				screen.getByTestId("presentation-content").getAttribute("data-content"),
			).toBe("points"),
		);
		expect(screen.queryByText(summary)).toBeNull();
		expect(screen.getAllByText("Keep the benches").length).toBeGreaterThan(0);
		expect(bff.post).not.toHaveBeenCalled();
	});

	it("shows the host a way to join only while invited and waiting for the first contribution", async () => {
		vi.mocked(bff.get).mockResolvedValue({
			...data,
			conversations: [],
			joinUrl: "https://portal.example.test/hello",
			points: [],
		});
		const { client } = show(`${pilot}?view=popcorn`);
		expect(
			(
				await screen.findByRole("link", { name: "Open participant portal" })
			).getAttribute("href"),
		).toBe("https://portal.example.test/hello");
		vi.mocked(bff.get).mockResolvedValue(data);
		await act(async () => {
			await client.invalidateQueries({
				queryKey: ["project", "demo", "map-pilot"],
			});
		});
		expect(await screen.findByTestId("map-popcorn")).toBeTruthy();
		expect(
			screen.queryByRole("link", { name: "Open participant portal" }),
		).toBeNull();
		expect(bff.post).not.toHaveBeenCalled();
	});

	it("withholds a selected step when its last point is withdrawn", async () => {
		vi.mocked(bff.get).mockResolvedValue(data);
		const { client } = show(pilot);
		fireEvent.click(
			await screen.findByRole("button", { name: "Add this view to story" }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Rehearse from start" }),
		);
		vi.mocked(bff.get).mockResolvedValue({
			...data,
			conversations: [],
			points: [],
		});
		await client.invalidateQueries({
			queryKey: ["project", "demo", "map-pilot"],
		});
		expect(
			await screen.findByText(/source changed or was removed/),
		).toBeTruthy();
		expect(screen.queryByText(/Keep the benches/)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Step 1 options" }));
		expect(
			await screen.findByRole("menuitem", { name: "Remove step 1" }),
		).toBeTruthy();
	});

	it("leaves an empty project unchanged", async () => {
		vi.mocked(bff.get).mockResolvedValue({
			...data,
			conversations: [],
			points: [],
		});
		show(pilot);
		expect(
			await screen.findByText(/Approved titles, summaries and key points/),
		).toBeTruthy();
		expect(
			screen.getByRole("link", { name: "Arguments" }).getAttribute("href"),
		).toBe("/en-US/w/room/projects/demo/present/map?view=arguments");
		expect(bff.post).not.toHaveBeenCalled();
	});
});
