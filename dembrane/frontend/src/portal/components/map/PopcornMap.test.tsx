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
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CanvasMapEngine } from "@/features/report-v2/engine/MapEngine";
import { computeLayouts } from "@/features/report-v2/layout/compute";
import { buildIndex } from "@/features/report-v2/model/index";
import { apiNoAuth } from "@/lib/api";
import { PopcornMap } from "./PopcornMap";
import { receiptMapIndex } from "./receiptMapIndex";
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
			matches: query.includes("reduce"),
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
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
		recordAnother?: boolean;
	} = {},
) => {
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
	answer = { data: opts.view ?? mixed, status: opts.status ?? 200 };
	project = {
		id: PROJECT,
		is_conversation_allowed: true,
		is_project_invite_enabled: opts.offer ?? true,
		portal_card_plan: { journey: { recordAnother: opts.recordAnother } },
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
		await screen.findByTestId("portal-map-stage");
		expect(requests[0]?.url).toBe("/verify/receipt/shared/map");
		expect(requests[0]?.headers?.["X-Receipt-Share"]).toBe(TOKEN);
		expect(requests[0]?.params).toEqual({ project_id: PROJECT });
	});

	it("keeps the beta canvas mounted when moving the same points between views", async () => {
		const setView = vi.spyOn(CanvasMapEngine.prototype, "setView");
		renderMap({ own: true });
		const stage = await screen.findByTestId("portal-map-stage");
		const canvas = within(stage).getByRole("img");
		expect(canvas.tagName).toBe("CANVAS");
		expect(screen.queryByTestId("portal-map-next")).toBeNull();
		expect(screen.queryByTestId("portal-map-zoom-in")).toBeNull();
		for (const [name, viewId] of [
			["Timeline", "timeline"],
			["Categories", "kinds"],
			["Map", "mst"],
		]) {
			const button = screen.getByRole("button", { name });
			fireEvent.click(button);
			expect(button.getAttribute("aria-pressed")).toBe("true");
			expect(within(stage).getByRole("img")).toBe(canvas);
			const call = setView.mock.calls.at(-1);
			if (!call) throw Error("The shared map did not receive a view");
			const [view, opts] = call;
			expect(view.viewId).toBe(viewId);
			expect(view.markers).toEqual(new Set(["a"]));
			expect(opts?.camera?.type).toBe("fit_all");
			expect(opts?.animate).toBe(true);
		}
		expect(requests).toHaveLength(1);
	});

	it("uses the report layout worker input without identifying a conversation or sending quotes", () => {
		const source = receiptMapIndex({
			...mixed,
			nodes: [
				{ ...node("a", true), date: "2026-12-03", kind: "need" },
				{ ...node("b", false), date: "2026-12-01" },
				{ ...node("c", false), date: "2026-12-01", kind: "need" },
			],
		});
		expect(source.byCode.size).toBe(0);
		expect(source.conversations.size).toBe(0);
		expect(JSON.stringify(source.artifact)).not.toContain("Quote a");
		expect(source.popcornEdges).toEqual([
			{ a: "a", b: "b", distance: 0.2 },
			{ a: "b", b: "c", distance: 0.4 },
		]);
		const layouts = computeLayouts(
			buildIndex(structuredClone(source.artifact)),
		);
		expect(layouts.get("mst")?.popcorns?.showEdges).toBe(true);
		const point = (view: string, id: string) => {
			const node = layouts.get(view)?.popcorns?.nodes.get(id);
			if (!node) throw Error(`Missing ${id} in ${view}`);
			return node;
		};
		expect(point("timeline", "a").x).toBeGreaterThan(point("timeline", "b").x);
		expect(point("timeline", "c").x).toBe(point("timeline", "b").x);
		expect(point("kinds", "a").x).toBe(point("kinds", "c").x);
		expect(point("kinds", "a").x).not.toBe(point("kinds", "b").x);
		expect(point("kinds", "a").y).not.toBe(point("kinds", "c").y);
	});

	it("reconnects matches by their own distances and removes empty days and categories", async () => {
		// The server's receipt-map test packs four points whose full tree is
		// a star around b. Removing b must connect a and c via d.
		const view: PopcornMapView = {
			...mixed,
			edges: [
				{ distance: 0.1853, source: "b", target: "d" },
				{ distance: 0.4226, source: "a", target: "b" },
				{ distance: 0.4226, source: "b", target: "c" },
			],
			nodes: [
				{ ...node("a", true), date: "2026-12-01", phrase: "Bus stops" },
				{
					...node("b", false),
					date: "2026-12-02",
					kind: "need",
					phrase: "Bikes",
				},
				{ ...node("c", false), date: "2026-12-03", phrase: "Bus routes" },
				{ ...node("d", true), date: "2026-12-03", phrase: "Bus seats" },
			],
			pairs: "AQb0HAACCEIBBAhCAAYocAIG3H4ABECc",
		};
		const data = vi.spyOn(CanvasMapEngine.prototype, "setData");
		renderMap({ view });
		const input = await screen.findByRole("searchbox");
		fireEvent.change(input, { target: { value: "bus" } });
		const shown = data.mock.calls.at(-1);
		if (!shown) throw new Error("Missing filtered map");
		const [index, layouts] = shown;
		expect([...index.popcorns.keys()]).toEqual(["a", "c", "d"]);
		expect(index.popcornEdges).toEqual([
			{ a: "a", b: "d", distance: 0.7178 },
			{ a: "c", b: "d", distance: 0.8119 },
		]);
		expect(layouts.get("timeline")?.popcorns?.guides).toMatchObject([
			{ timeKey: "2026-12-01" },
			{ timeKey: "2026-12-03" },
		]);
		expect(layouts.get("kinds")?.popcorns?.guides).toHaveLength(1);
		expect(JSON.stringify(index.artifact)).not.toContain(view.pairs);
		fireEvent.click(screen.getByTestId("portal-map-mine"));
		expect(data.mock.calls.at(-1)?.[0].popcornEdges).toEqual([
			{ a: "a", b: "d", distance: 0.7178 },
		]);
		fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
		expect(data.mock.calls.at(-1)?.[0].popcorns.size).toBe(4);
		expect(requests).toHaveLength(1);
	});

	it("keeps older maps connected across a removed bridge, without assigning a similarity", () => {
		const subset = receiptMapIndex(mixed, [mixed.nodes[0], mixed.nodes[2]]);
		expect(subset.popcornEdges).toEqual([{ a: "a", b: "c", distance: 1 }]);
		expect(receiptMapIndex(mixed, [mixed.nodes[1]]).popcornEdges).toEqual([]);
	});

	it("gives a busy event day more space without inventing time bins", () => {
		const nodes = Array.from({ length: 300 }, (_, i) => node(`n${i}`, false));
		const index = receiptMapIndex({ ...mixed, edges: [], focus: null, nodes });
		const day = computeLayouts(index).get("timeline")?.popcorns;
		if (!day) throw Error("Timeline unavailable");
		expect(day.guides).toHaveLength(1);
		expect(day.nodes.size).toBe(300);
		expect(
			new Set([...day.nodes.values()].map((point) => point.y)).size,
		).toBeLessThanOrEqual(24);
		expect(
			new Set([...day.nodes.values()].map(({ x, y }) => `${x},${y}`)).size,
		).toBe(300);
	});

	it("keeps points without a date in the timeline without inventing timestamps", () => {
		const index = receiptMapIndex({
			...mixed,
			nodes: mixed.nodes.map((n) => ({ ...n, date: null })),
		});
		const layout = computeLayouts(index).get("timeline")?.popcorns;
		expect(layout?.nodes.size).toBe(3);
		expect(layout?.guides).toMatchObject([{ groupKey: "_none" }]);
	});

	it("keeps a recognisable fallback for a new category", async () => {
		renderMap({
			view: {
				...mixed,
				nodes: mixed.nodes.map((n) =>
					n.id === "c" ? { ...n, kind: "future" as typeof n.kind } : n,
				),
			},
		});
		fireEvent.click(await screen.findByTestId("portal-category-view"));
		expect(screen.getAllByRole("listitem")).toHaveLength(3);
		expect(screen.getByText(/Popcorn · Phrase c/)).toBeTruthy();
	});

	it("filters phrases and local quotes, ignores accents and clears an empty result", async () => {
		renderMap({
			own: true,
			view: {
				...mixed,
				nodes: mixed.nodes.map((n) => ({
					...n,
					phrase: n.mine ? "Visit the café" : n.phrase,
				})),
			},
		});
		const input = await screen.findByRole("searchbox");
		fireEvent.change(input, { target: { value: "CAFE quote" } });
		expect(screen.getAllByRole("listitem")).toHaveLength(1);
		expect(screen.getByText(/Visit the café/)).toBeTruthy();
		fireEvent.click(screen.getByTestId("portal-timeline-view"));
		expect(screen.getAllByRole("listitem")).toHaveLength(1);
		fireEvent.change(input, { target: { value: "absent" } });
		expect(screen.getByText("No matching contributions")).toBeTruthy();
		expect(screen.queryByTestId("portal-map-mine")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
		expect(screen.getAllByRole("listitem")).toHaveLength(3);
		expect(requests).toHaveLength(1);
	});

	it("cycles from the whole map to this receipt and back, and recenters after a gesture", async () => {
		const setView = vi.spyOn(CanvasMapEngine.prototype, "setView");
		renderMap({ own: true });
		const stage = await screen.findByTestId("portal-map-stage");
		const canvas = within(stage).getByRole("img");
		const filter = screen.getByTestId("portal-map-mine");
		const fit = screen.getByRole("button", { name: "Find my contributions" });
		fireEvent.click(fit);
		expect(filter.getAttribute("aria-pressed")).toBe("true");
		expect(screen.getAllByRole("listitem")).toHaveLength(1);
		expect(setView.mock.calls.at(-1)?.[1]?.camera?.type).toBe("fit_all");
		fireEvent.click(
			screen.getByRole("button", { name: "Show all contributions" }),
		);
		expect(screen.getAllByRole("listitem")).toHaveLength(3);
		fireEvent.keyDown(canvas, { key: "ArrowRight" });
		expect(setView.mock.calls.at(-1)?.[1]?.camera).toBeUndefined();
		fireEvent.click(screen.getByRole("button", { name: "Recenter" }));
		expect(setView.mock.calls.at(-1)?.[1]?.camera?.type).toBe("fit_all");
		expect(filter.getAttribute("aria-pressed")).toBe("false");
	});

	it("handles taps and dismisses the point details when the user pans", async () => {
		const hit = vi
			.spyOn(CanvasMapEngine.prototype, "hitTestAtScreen")
			.mockReturnValue("a");
		renderMap({ own: true });
		const canvas = within(
			await screen.findByTestId("portal-map-stage"),
		).getByRole("img");
		const tap = () => {
			fireEvent.pointerDown(canvas, { clientX: 21, clientY: 45, pointerId: 1 });
			fireEvent.pointerUp(canvas, { clientX: 21, clientY: 45, pointerId: 1 });
		};
		tap();
		const detail = await screen.findByTestId("portal-map-detail");
		expect(within(detail).getByText("Quote a")).toBeTruthy();
		fireEvent.click(within(detail).getByRole("button", { name: "Close" }));
		hit.mockReturnValue("b");
		tap();
		expect(
			screen.getByTestId("portal-map-detail").querySelector("blockquote"),
		).toBeNull();
		fireEvent.wheel(canvas, { clientX: 80, clientY: 25, deltaY: -12 });
		expect(screen.queryByTestId("portal-map-detail")).toBeNull();
	});

	it("uses neutral language for a reader and does not infer a participant identity", async () => {
		renderMap();
		expect(
			(await screen.findByTestId("portal-map-mine")).textContent,
		).toContain("This receipt");
		expect(screen.queryByText(/your contributions/i)).toBeNull();
		expect(screen.queryByText(/yours/i)).toBeNull();
	});

	it("can focus the lead point when the map contains only this receipt", async () => {
		const setView = vi.spyOn(CanvasMapEngine.prototype, "setView");
		renderMap({
			own: true,
			view: {
				...mixed,
				nodes: mixed.nodes.map((n) => ({ ...n, mine: true })),
				scope: "own",
			},
		});
		fireEvent.click(await screen.findByTestId("portal-map-fit"));
		expect(setView.mock.calls.at(-1)?.[1]?.camera).toEqual({
			id: "a",
			type: "closeup",
		});
		fireEvent.click(screen.getByTestId("portal-map-fit"));
		expect(setView.mock.calls.at(-1)?.[1]?.camera?.type).toBe("fit_all");
		expect(requests).toHaveLength(1);
	});

	it("offers one next action for a host who invites participants to make a portal", async () => {
		renderMap({ own: true });
		const start = await screen.findByTestId("portal-map-start-project");
		expect(start.textContent).toBe("Create a dembrane portal");
		fireEvent.click(start);
		expect(startProjectFromReceipt).toHaveBeenCalledWith(
			expect.objectContaining({
				projectId: PROJECT,
				surface: "map",
				token: TOKEN,
			}),
		);
		expect(screen.getByTestId("portal-map-back-to-receipt").textContent).toBe(
			"Back",
		);
	});

	it("says when the map is capped", async () => {
		renderMap({ view: { ...mixed, capped: true } });
		expect(
			await screen.findByText(
				"Map and search are limited to 300 contributions.",
			),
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

	it.each([true, false])(
		"ends on the map when invitations are off, regardless of record another (%s)",
		async (recordAnother) => {
			renderMap({ offer: false, own: true, recordAnother });
			await screen.findByTestId("portal-map-stage");
			expect(screen.queryByTestId("portal-map-start-project")).toBeNull();
			expect(screen.queryByTestId("portal-map-record")).toBeNull();
			expect(screen.getByTestId("portal-map-back-to-receipt")).toBeTruthy();
		},
	);

	it("never puts the token in an href", async () => {
		const { container } = renderMap({ own: true });
		await screen.findByTestId("portal-map-stage");
		expect(container.querySelectorAll("a").length).toBe(0);
		expect(container.innerHTML).not.toContain(TOKEN);
	});

	it("lists every node as text for a screen reader", async () => {
		renderMap({ own: true });
		await screen.findByTestId("portal-map-stage");
		expect(screen.getByText(/Phrase a, yours/)).toBeTruthy();
		expect(screen.getByText(/^Idea · Phrase b/)).toBeTruthy();
	});
});
