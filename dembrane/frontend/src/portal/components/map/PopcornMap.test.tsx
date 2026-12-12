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
} from "@testing-library/react";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { apiNoAuth } from "@/lib/api";
import { fitTransform } from "./camera";
import { settleLayout } from "./layout";
import { PopcornMap } from "./PopcornMap";
import type { PopcornMapView } from "./types";

const startProjectFromReceipt = vi.fn();
vi.mock("./paths", () => ({
	startProjectFromReceipt: (o: unknown) => startProjectFromReceipt(o),
}));

let project: Record<string, unknown> | undefined;
vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({ data: project, isLoading: !project }),
}));

const PROJECT = "0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c";
const TOKEN = `r1.${"A1b2-C3d4_".repeat(5)}xyz`;

const node = (id: string, mine: boolean) => ({
	date: "2026-11-27",
	id,
	kind: "idea" as const,
	mine,
	phrase: `Phrase ${id}`,
	quote: mine ? `Quote ${id}` : null,
});

const mixed: PopcornMapView = {
	capped: false,
	edges: [
		{ distance: 0.2, source: "a", target: "b" },
		{ distance: 0.4, source: "b", target: "c" },
	],
	focus: "a",
	nodes: [node("a", true), node("b", false), node("c", false)],
	scope: "project",
};

const requests: InternalAxiosRequestConfig[] = [];
let answer: { status: number; data: unknown } = { data: mixed, status: 200 };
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

/** The stage's size as jsdom reports it, and a ResizeObserver the test can fire. */
let box = { h: 640, w: 360 };
const observers = new Set<() => void>();
const resize = (next: { h: number; w: number }) => {
	box = next;
	act(() => {
		for (const fire of observers) fire();
	});
};

beforeAll(() => {
	Object.defineProperty(HTMLElement.prototype, "clientWidth", {
		configurable: true,
		get: () => box.w,
	});
	Object.defineProperty(HTMLElement.prototype, "clientHeight", {
		configurable: true,
		get: () => box.h,
	});
	window.ResizeObserver = class {
		private fire: () => void;
		constructor(callback: () => void) {
			this.fire = () => callback();
		}
		observe() {
			observers.add(this.fire);
		}
		unobserve() {}
		disconnect() {
			observers.delete(this.fire);
		}
	} as unknown as typeof ResizeObserver;
	i18n.load("en", {});
	i18n.activate("en");
	apiNoAuth.defaults.adapter = adapter;
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: query.includes("reduce"),
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
});

afterEach(() => {
	cleanup();
	box = { h: 640, w: 360 };
	requests.length = 0;
	startProjectFromReceipt.mockClear();
});

/** Where the page navigated to, rendered on the target route. */
const Landed = () => {
	const location = useLocation();
	return (
		<div data-testid="landed">{`${location.pathname}${location.search}`}</div>
	);
};

const renderMap = (
	opts: {
		view?: PopcornMapView;
		status?: number;
		own?: boolean;
		offer?: boolean;
	} = {},
) => {
	answer = { data: opts.view ?? mixed, status: opts.status ?? 200 };
	project = {
		id: PROJECT,
		is_conversation_allowed: true,
		is_dembrane_event_cta_enabled: opts.offer ?? true,
	};
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<MantineProvider>
			<I18nProvider i18n={i18n}>
				<QueryClientProvider client={client}>
					<MemoryRouter
						initialEntries={[
							{
								pathname: `/${PROJECT}/receipt`,
								search: `?k=${TOKEN}&view=map`,
								state: opts.own ? { own: true } : null,
							},
						]}
					>
						<Routes>
							<Route
								path="/:projectId/receipt"
								element={<PopcornMap projectId={PROJECT} token={TOKEN} />}
							/>
							<Route path="*" element={<Landed />} />
						</Routes>
					</MemoryRouter>
				</QueryClientProvider>
			</I18nProvider>
		</MantineProvider>,
	);
};

describe("PopcornMap", () => {
	it("reads the map with the share token in a header, not the address", async () => {
		renderMap({ own: true });
		await screen.findByTestId("portal-map-world");
		expect(requests[0]?.url).toBe("/verify/receipt/shared/map");
		expect(requests[0]?.headers?.["X-Receipt-Share"]).toBe(TOKEN);
		expect(requests[0]?.params).toEqual({ project_id: PROJECT });
	});

	it("opens on the overview: icons only, the own copy, and Next", async () => {
		renderMap({ own: true });
		const world = await screen.findByTestId("portal-map-world");
		expect(world.dataset.tier).toBe("icon");
		expect(world.dataset.step).toBe("overview");
		expect(screen.getByTestId("portal-map-copy").textContent).toBe(
			"Here you can see your contributions and how they relate to others.",
		);
		expect(screen.getByTestId("portal-map-next")).toBeTruthy();
		expect(screen.queryByTestId("portal-map-start-project")).toBeNull();
		expect(screen.queryByTestId("portal-map-zoom-in")).toBeNull();
		// The mine node is marked for the coloured chip; the others are not.
		expect(world.querySelectorAll("[data-mine]").length).toBeGreaterThan(0);
		expect(
			world.querySelector('[data-node="b"]')?.hasAttribute("data-mine"),
		).toBe(false);
	});

	it("fits the whole map, re-fits on the overview, and keeps a later camera through a resize", async () => {
		renderMap({ own: true });
		const world = await screen.findByTestId("portal-map-world");
		const positions = settleLayout(mixed.nodes, mixed.edges);
		const fitK = (size: { h: number; w: number }) =>
			fitTransform(positions.values(), size, 24).k;
		const k = () => Number(world.style.getPropertyValue("--k"));
		expect(k()).toBeCloseTo(fitK({ h: 640, w: 360 }));
		resize({ h: 360, w: 640 });
		expect(k()).toBeCloseTo(fitK({ h: 360, w: 640 }));

		fireEvent.click(screen.getByTestId("portal-map-next"));
		fireEvent.wheel(screen.getByTestId("portal-map-stage"), {
			clientX: 10,
			clientY: 10,
			deltaY: -100,
		});
		const moved = world.style.transform;
		resize({ h: 640, w: 360 });
		expect(world.style.transform).toBe(moved);
	});

	it("reads the neutral copy without state.own", async () => {
		renderMap();
		expect((await screen.findByTestId("portal-map-copy")).textContent).toBe(
			"Here you can see this receipt's contributions and how they relate to others.",
		);
	});

	it("walks Next, See everyone, then Start your own project", async () => {
		renderMap({ own: true });
		fireEvent.click(await screen.findByTestId("portal-map-next"));
		const world = screen.getByTestId("portal-map-world");
		const k = () => Number(world.style.getPropertyValue("--k"));
		const fitK = fitTransform(
			settleLayout(mixed.nodes, mixed.edges).values(),
			box,
			24,
		).k;

		// Focus: zoomed to a card, with the controls, and See everyone instead of the start.
		expect(world.dataset.step).toBe("focus");
		expect(world.dataset.tier).toBe("phrase");
		expect(screen.getByTestId("portal-map-copy").textContent).toBe(
			"Zoom in further for the quote and date, or pan around your neighbours.",
		);
		expect(screen.getByTestId("portal-map-zoom-in")).toBeTruthy();
		expect(screen.getByTestId("portal-map-back-to-receipt")).toBeTruthy();
		expect(screen.queryByTestId("portal-map-start-project")).toBeNull();
		expect(k()).not.toBeCloseTo(fitK);

		// Everyone: back out to the whole map, everyone lit, gestures still on.
		fireEvent.click(screen.getByTestId("portal-map-see-everyone"));
		expect(world.dataset.step).toBe("everyone");
		expect(k()).toBeCloseTo(fitK);
		expect(screen.getByTestId("portal-map-copy").textContent).toBe(
			"This is everyone in the room so far. Pinch and pan to explore, or start your own.",
		);
		expect(screen.getByTestId("portal-map-stage").dataset.gestures).toBe("on");
		expect(screen.getByTestId("portal-map-zoom-in")).toBeTruthy();
		expect(screen.queryByTestId("portal-map-see-everyone")).toBeNull();
		expect(
			world.querySelector('[data-node="a"]')?.hasAttribute("data-mine"),
		).toBe(true);

		const start = screen.getByTestId("portal-map-start-project");
		expect(start.textContent).toBe("Start your own project");
		fireEvent.click(start);
		expect(startProjectFromReceipt).toHaveBeenCalledWith(
			expect.objectContaining({
				projectId: PROJECT,
				surface: "map",
				token: TOKEN,
			}),
		);
	});

	it("goes from the focus straight to the start when every Popcorn is mine", async () => {
		renderMap({
			own: true,
			view: { ...mixed, nodes: mixed.nodes.map((n) => ({ ...n, mine: true })) },
		});
		fireEvent.click(await screen.findByTestId("portal-map-next"));
		expect(screen.getByTestId("portal-map-world").dataset.step).toBe("focus");
		expect(screen.queryByTestId("portal-map-see-everyone")).toBeNull();
		expect(screen.getByTestId("portal-map-start-project").textContent).toBe(
			"Start your own project",
		);
	});

	it("skips the everyone step when the host keeps tables apart", async () => {
		renderMap({ own: true, view: { ...mixed, scope: "own" } });
		fireEvent.click(await screen.findByTestId("portal-map-next"));
		expect(screen.queryByTestId("portal-map-see-everyone")).toBeNull();
		expect(screen.getByTestId("portal-map-start-project")).toBeTruthy();
	});

	it("offers a reader the same start label", async () => {
		renderMap();
		fireEvent.click(await screen.findByTestId("portal-map-next"));
		fireEvent.click(screen.getByTestId("portal-map-see-everyone"));
		expect(screen.getByTestId("portal-map-start-project").textContent).toBe(
			"Start your own project",
		);
	});

	it("shows the first-on-the-map copy when every node is mine", async () => {
		renderMap({
			own: true,
			view: { ...mixed, nodes: mixed.nodes.map((n) => ({ ...n, mine: true })) },
		});
		expect((await screen.findByTestId("portal-map-copy")).textContent).toBe(
			"You are the first on this map. Others appear here as they add theirs.",
		);
	});

	it("shows the each-other copy when the host keeps tables apart", async () => {
		renderMap({ own: true, view: { ...mixed, scope: "own" } });
		expect((await screen.findByTestId("portal-map-copy")).textContent).toBe(
			"Here you can see your contributions and how they relate to each other.",
		);
	});

	it("says when the map is capped", async () => {
		renderMap({ view: { ...mixed, capped: true } });
		expect(
			await screen.findByText("Showing the 300 newest Popcorns."),
		).toBeTruthy();
	});

	it("shows the empty state with the start button when there are no nodes", async () => {
		renderMap({
			own: true,
			view: { ...mixed, edges: [], focus: null, nodes: [] },
		});
		expect(await screen.findByTestId("portal-map-empty")).toBeTruthy();
		expect(screen.getByTestId("portal-map-start-project")).toBeTruthy();
	});

	it("shows the unavailable state on a 404, with the way back to the receipt", async () => {
		renderMap({ status: 404 });
		expect(await screen.findByTestId("portal-map-unavailable")).toBeTruthy();
		fireEvent.click(screen.getByTestId("portal-map-back-to-receipt"));
		const landed = await screen.findByTestId("landed");
		expect(landed.textContent).toMatch(
			new RegExp(`/${PROJECT}/receipt\\?k=${TOKEN.replace(".", "\\.")}$`),
		);
	});

	it("records another instead of the start button when the host's offer is off", async () => {
		renderMap({ offer: false, own: true });
		fireEvent.click(await screen.findByTestId("portal-map-next"));
		fireEvent.click(screen.getByTestId("portal-map-see-everyone"));
		expect(screen.queryByTestId("portal-map-start-project")).toBeNull();
		expect(screen.getByTestId("portal-map-record").textContent).toContain(
			"Record another",
		);
	});

	it("never puts the token in an href", async () => {
		const { container } = renderMap({ own: true });
		fireEvent.click(await screen.findByTestId("portal-map-next"));
		fireEvent.click(screen.getByTestId("portal-map-see-everyone"));
		expect(container.querySelectorAll("a").length).toBe(0);
		expect(container.innerHTML).not.toContain(TOKEN);
	});

	it("lists every node as text for a screen reader", async () => {
		renderMap({ own: true });
		await screen.findByTestId("portal-map-world");
		expect(screen.getByText(/Phrase a, yours/)).toBeTruthy();
		expect(screen.getByText(/^Idea: Phrase b$/)).toBeTruthy();
	});
});
