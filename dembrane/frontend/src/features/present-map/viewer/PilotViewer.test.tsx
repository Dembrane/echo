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
	within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type {
	PilotPoint,
	PilotSnapshot,
} from "@/features/report-v2/contract/present-map.gen";
import { CanvasMapEngine } from "@/features/report-v2/engine/MapEngine";
import {
	initialPilotView,
	type PilotView,
	PilotViewer,
	visiblePointIds,
} from "./index";

const point = (
	id: string,
	conversationId: string,
	extra: Partial<PilotPoint>,
): PilotPoint => ({
	conversationId,
	evidence: null,
	id,
	kind: "idea",
	origin: "receipt",
	phrase: `Phrase ${id}`,
	revision: "1",
	roomEligible: true,
	verbatim: false,
	verified: true,
	...extra,
});

/** A verified point, a word-for-word point with evidence, and a live phrase in a conversation without a title. */
const snapshot: PilotSnapshot = {
	audience: "host",
	conversations: [
		{
			id: "c4",
			number: 4,
			recordedAt: "2026-12-03T09:00:00.000Z",
			title: "Café on the square",
		},
		{
			id: "c12",
			number: 12,
			recordedAt: "2026-12-01T18:30:00.000Z",
			title: null,
		},
	],
	points: [
		point("a", "c4", { kind: "need", phrase: "More benches" }),
		point("b", "c4", {
			evidence: "A private passage about shade",
			phrase: "We need shade in summer",
			verbatim: true,
		}),
		point("c", "c12", {
			kind: null,
			origin: "present",
			phrase: "Visit the café",
			roomEligible: false,
			verified: false,
		}),
	],
	truncated: false,
};

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	// Mantine's segmented control measures its options.
	globalThis.ResizeObserver ||= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver;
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
	vi.unstubAllGlobals();
});

interface Options {
	snapshot?: PilotSnapshot;
	view?: Partial<PilotView>;
	readOnly?: boolean;
	linksOf?: string;
}

/** The viewer as a page uses it: the page keeps the view. */
const open = async (options: Options = {}) => {
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
	const setView = vi.spyOn(CanvasMapEngine.prototype, "setView");
	const onChange = vi.fn<(view: PilotView) => void>();
	const Page = () => {
		const [view, keep] = useState({ ...initialPilotView, ...options.view });
		return (
			<PilotViewer
				snapshot={options.snapshot ?? snapshot}
				view={view}
				readOnly={options.readOnly}
				linksOf={options.linksOf}
				onChange={(next) => {
					onChange(next);
					keep(next);
				}}
			/>
		);
	};
	render(
		<QueryClientProvider client={new QueryClient()}>
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<Page />
				</I18nProvider>
			</MantineProvider>
		</QueryClientProvider>,
	);
	await screen.findByTestId("present-map-viewer");
	return {
		/** What the map was last asked to show: its view and its camera. */
		map: () => {
			const call = setView.mock.calls.at(-1);
			if (!call) throw Error("The map did not receive a view");
			return { camera: call[1]?.camera, view: call[0] };
		},
		onChange,
		view: () => {
			const view = onChange.mock.calls.at(-1)?.[0];
			if (!view) throw Error("The view did not change");
			return view;
		},
	};
};

const canvas = () =>
	within(screen.getByTestId("present-map-stage")).getByRole("img");
const detail = () => screen.getByTestId("present-map-detail");
const tap = () => {
	fireEvent.pointerDown(canvas(), { clientX: 21, clientY: 45, pointerId: 1 });
	fireEvent.pointerUp(canvas(), { clientX: 21, clientY: 45, pointerId: 1 });
};
const choose = (name: string) =>
	fireEvent.click(screen.getByRole("radio", { name }));
const button = (name: string) =>
	screen.getByRole<HTMLButtonElement>("button", { name });
/** Unavailable, and still able to hold the focus: a disabled button would drop the next key. */
const rests = (name: string) =>
	button(name).getAttribute("aria-disabled") === "true" &&
	!button(name).disabled;

describe("PilotViewer", () => {
	it("moves one canvas between key points and conversations, columns and a timeline", async () => {
		const { map, view } = await open();
		const first = canvas();
		expect(first.tagName).toBe("CANVAS");
		const showing = () => [map().view.viewId, map().view.entityMode];
		expect(showing()).toEqual(["kinds", "popcorns"]);
		choose("Conversations");
		expect(view()).toMatchObject({
			entity: "conversations",
			layout: "columns",
		});
		expect(showing()).toEqual(["status", "conversations"]);
		choose("Timeline");
		expect(view()).toMatchObject({
			entity: "conversations",
			layout: "timeline",
		});
		expect(showing()).toEqual(["days", "conversations"]);
		choose("Key points");
		expect(showing()).toEqual(["days", "popcorns"]);
		expect(canvas()).toBe(first);
	});

	it("selects on a tap, tells a live phrase from a verified point and clears the selection", async () => {
		const hit = vi
			.spyOn(CanvasMapEngine.prototype, "hitTestAtScreen")
			.mockReturnValue("c");
		const { map, view } = await open();
		expect(detail().textContent).toBe("Select a key point to read it.");
		tap();
		expect(view().selectedId).toBe("c");
		expect(map().view.selectedId).toBe("c");
		// An old project: the numbered label, a real phrase and what is known about it.
		expect(within(detail()).getByText("12.1 · Key point")).toBeTruthy();
		expect(
			within(detail()).getByText("Conversation 12 · Dec 1, 2026"),
		).toBeTruthy();
		expect(within(detail()).getByText("Visit the café")).toBeTruthy();
		expect(within(detail()).getByText("Not verified")).toBeTruthy();
		expect(within(detail()).getByText("Live phrase")).toBeTruthy();
		expect(within(detail()).getByText("Not shown in the room")).toBeTruthy();
		expect(within(detail()).queryByText("Word for word")).toBeNull();

		hit.mockReturnValue("b");
		tap();
		expect(within(detail()).getByText("04.2 · Idea")).toBeTruthy();
		expect(
			within(detail()).getByText("Café on the square · Dec 3, 2026"),
		).toBeTruthy();
		expect(
			within(detail()).getByText("“We need shade in summer”"),
		).toBeTruthy();
		expect(
			within(detail()).getByText("Verified by the participant"),
		).toBeTruthy();
		expect(within(detail()).getByText("Word for word")).toBeTruthy();
		expect(within(detail()).queryByText("Live phrase")).toBeNull();
		expect(within(detail()).queryByText("Not shown in the room")).toBeNull();

		fireEvent.click(button("Clear selection"));
		expect(view().selectedId).toBeNull();
		expect(detail().textContent).toBe("Select a key point to read it.");
	});

	it("shows the host the evidence within two taps, and never to a room", async () => {
		vi.spyOn(CanvasMapEngine.prototype, "hitTestAtScreen").mockReturnValue("b");
		await open();
		tap();
		expect(screen.queryByTestId("present-map-evidence")).toBeNull();
		fireEvent.click(screen.getByTestId("present-map-evidence-toggle"));
		expect(screen.getByTestId("present-map-evidence").textContent).toBe(
			"A private passage about shade",
		);

		for (const room of [
			{ readOnly: true },
			{ snapshot: { ...snapshot, audience: "room" as const } },
		]) {
			cleanup();
			const { onChange } = await open({ ...room, view: { selectedId: "b" } });
			expect(within(detail()).getByText(/We need shade/)).toBeTruthy();
			expect(screen.queryByTestId("present-map-evidence-toggle")).toBeNull();
			expect(screen.queryByTestId("present-map-search")).toBeNull();
			expect(screen.queryByTestId("present-map-playback")).toBeNull();
			expect(screen.queryByLabelText("Clear selection")).toBeNull();
			expect(screen.queryByTestId("present-map-stage")).toBeNull();
			expect(screen.getAllByText("Verified by the participant")).toHaveLength(
				1,
			);
			fireEvent.click(detail());
			expect(onChange).not.toHaveBeenCalled();
			expect(document.body.textContent).not.toContain("private passage");
			expect(document.body.textContent).not.toContain("Not shown in the room");
		}
	});

	it("rejects a host snapshot on a projector even if the caller asks for a read-only view", () => {
		const { container } = render(
			<I18nProvider i18n={i18n}>
				<PilotViewer
					snapshot={snapshot}
					view={initialPilotView}
					readOnly
					projector
					onChange={vi.fn()}
				/>
			</I18nProvider>,
		);
		expect(container.childElementCount).toBe(0);
	});

	it("keeps the Map for an overview and leaves control with the presenter", async () => {
		const { onChange, map } = await open({ readOnly: true });
		expect(canvas()).toBeTruthy();
		expect(map().view.compactPoints).toBe(true);
		expect(map().view.refitOnResize).toBe(true);
		vi.spyOn(CanvasMapEngine.prototype, "hitTestAtScreen").mockReturnValue("b");
		tap();
		expect(onChange).not.toHaveBeenCalled();
	});

	it("keeps the reader's place between key points and conversations", async () => {
		const { view } = await open({ view: { selectedId: "b" } });
		choose("Conversations");
		expect(view().selectedId).toBe("c4");
		expect(detail().textContent).toContain("04 · Dec 3, 2026 · 2 key points");
		expect(within(detail()).getByText("Café on the square")).toBeTruthy();
		expect(within(detail()).getAllByRole("listitem")).toHaveLength(2);
		// Back on the conversation's lead point: the first one a participant verified.
		choose("Key points");
		expect(view().selectedId).toBe("a");
	});

	it("searches words and titles, counts what is left and offers a way back from nothing", async () => {
		const data = vi.spyOn(CanvasMapEngine.prototype, "setData");
		const { view } = await open();
		const drawn = () => [
			...(data.mock.calls.at(-1)?.[0].popcorns.keys() ?? []),
		];
		const search = screen.getByRole("searchbox", { name: "Search the map" });
		expect(screen.getAllByRole("listitem")).toHaveLength(3);

		fireEvent.change(search, { target: { value: "SQUARE" } });
		expect(view().query).toBe("SQUARE");
		expect(screen.getByText("2 / 3")).toBeTruthy();
		expect(screen.getAllByRole("listitem")).toHaveLength(2);
		expect(drawn()).toEqual(["a", "b"]);
		expect(visiblePointIds(snapshot, view())).toEqual(drawn());

		fireEvent.change(search, { target: { value: "absent" } });
		expect(screen.getByText("Nothing matches this search.")).toBeTruthy();
		expect(
			within(screen.getByTestId("present-map-stage")).queryByRole("img"),
		).toBeNull();
		expect(button("One at a time").disabled).toBe(true);
		expect(visiblePointIds(snapshot, view())).toEqual([]);

		fireEvent.click(button("Clear search"));
		expect(view().query).toBe("");
		expect(screen.getAllByRole("listitem")).toHaveLength(3);
		expect(drawn()).toEqual(["a", "b", "c"]);
	});

	it("starts a new search on the matching overview, without carrying a hidden selection into a step", async () => {
		const { view } = await open({ view: { playback: true, selectedId: "c" } });
		fireEvent.change(screen.getByRole("searchbox"), {
			target: { value: "square" },
		});
		expect(view()).toMatchObject({ playback: false, selectedId: null });
		expect(visiblePointIds(snapshot, view())).toEqual(["a", "b"]);
		expect(screen.queryByTestId("present-map-position")).toBeNull();
	});

	it("steps through one item at a time with buttons and keys", async () => {
		const hit = vi
			.spyOn(CanvasMapEngine.prototype, "hitTestAtScreen")
			.mockReturnValue(null);
		const { map, onChange, view } = await open();
		const position = () =>
			screen.getByTestId("present-map-position").textContent;
		fireEvent.click(button("One at a time"));
		expect(document.activeElement).toBe(button("One at a time"));
		// The view names the first item: a room that follows it shows the same one.
		expect(view()).toMatchObject({ playback: true, selectedId: "a" });
		expect(position()).toBe("1 / 3");
		expect(within(detail()).getByText("More benches")).toBeTruthy();
		expect(map().camera).toEqual({ id: "a", type: "closeup" });
		expect(map().view.focusIds).toEqual(new Set(["a"]));
		expect(rests("Previous")).toBe(true);
		expect(
			screen.queryByRole("button", { name: "Clear selection" }),
		).toBeNull();

		fireEvent.click(button("Next"));
		expect(view().selectedId).toBe("b");
		fireEvent.keyDown(canvas(), { key: "ArrowRight" });
		expect(view().selectedId).toBe("c");
		expect(position()).toBe("3 / 3");
		expect(rests("Next")).toBe(true);
		fireEvent.click(button("Next"));
		expect(view().selectedId).toBe("c");
		fireEvent.keyDown(canvas(), { key: "Home" });
		expect(view().selectedId).toBe("a");
		fireEvent.keyDown(button("Next"), { key: "End" });
		expect(view().selectedId).toBe("c");
		fireEvent.keyDown(canvas(), { key: "PageUp" });
		expect(view().selectedId).toBe("b");
		expect(map().camera).toEqual({ id: "b", type: "closeup" });

		// Keys typed in the search field, and a tap beside the cards, leave the item where it is.
		const calls = onChange.mock.calls.length;
		fireEvent.keyDown(screen.getByRole("searchbox"), { key: "ArrowRight" });
		fireEvent.keyDown(canvas(), { ctrlKey: true, key: "ArrowRight" });
		tap();
		expect(hit).toHaveBeenCalled();
		expect(onChange).toHaveBeenCalledTimes(calls);

		fireEvent.keyDown(canvas(), { key: "Escape" });
		expect(view()).toMatchObject({ playback: false, selectedId: "b" });
		expect(screen.queryByTestId("present-map-position")).toBeNull();
		expect(map().view.focusIds).toBeNull();
	});

	it("treats a selection that is not on the map as none", async () => {
		const { map, onChange } = await open({
			view: { entity: "conversations", selectedId: "a" },
		});
		expect(map().view.selectedId).toBeNull();
		expect(map().camera).toEqual({ type: "fit_all" });
		expect(detail().textContent).toBe(
			"Select a conversation to read its key points.",
		);
		expect(onChange).not.toHaveBeenCalled();
	});

	it("lets the reader move the map and recenter it", async () => {
		const { map } = await open();
		expect(rests("Recenter")).toBe(true);
		fireEvent.keyDown(canvas(), { key: "ArrowRight" });
		expect(map().camera).toBeUndefined();
		expect(rests("Recenter")).toBe(false);
		fireEvent.click(button("Recenter"));
		expect(map().camera).toEqual({ type: "fit_all" });
		expect(rests("Recenter")).toBe(true);
	});

	it("fits a conversation card on a stage too narrow for a close-up", async () => {
		const watched: [ResizeObserverCallback, Element][] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(private report: ResizeObserverCallback) {}
				observe(element: Element) {
					watched.push([this.report, element]);
				}
				unobserve() {}
				disconnect() {}
			},
		);
		const { map } = await open({
			view: { entity: "conversations", selectedId: "c4" },
		});
		expect(map().camera).toEqual({ id: "c4", type: "closeup" });
		expect(map().view.focusIds).toBeNull();
		// A phone: the stage reports its width.
		const stage = screen.getByTestId("present-map-stage");
		const narrow = [{ contentRect: { height: 380, width: 320 } }];
		act(() => {
			for (const [report, element] of watched)
				if (element === stage)
					report(narrow as ResizeObserverEntry[], {} as ResizeObserver);
		});
		await waitFor(() => expect(map().camera).toEqual({ type: "fit_focus" }));
		expect(map().view.focusIds).toEqual(new Set(["c4"]));
		// A key point's card is narrower: it keeps the close-up.
		choose("Key points");
		expect(map().camera).toEqual({ id: "a", type: "closeup" });
		act(() => {
			for (const [report, element] of watched)
				if (element === stage)
					report(
						[
							{ contentRect: { height: 380, width: 270 } },
						] as ResizeObserverEntry[],
						{} as ResizeObserver,
					);
		});
		await waitFor(() => expect(map().camera).toEqual({ type: "fit_focus" }));
	});

	it("says what is missing on an empty or partial map", async () => {
		const partial = () =>
			screen.queryByText(/Only part of this project fits on the Map/);
		await open();
		expect(partial()).toBeNull();
		cleanup();
		// The map holds fewer points than the snapshot: one has no conversation to stand beside.
		await open({
			snapshot: {
				...snapshot,
				points: [...snapshot.points, point("x", "gone", {})],
			},
		});
		expect(partial()).toBeTruthy();
		expect(screen.getAllByRole("listitem")).toHaveLength(3);
		cleanup();
		await open({
			snapshot: { ...snapshot, conversations: [], points: [], truncated: true },
		});
		expect(screen.getByText("No key points to show yet.")).toBeTruthy();
		expect(partial()).toBeTruthy();
		expect(button("One at a time").disabled).toBe(true);
		expect(detail().textContent).toBe("");
		choose("Conversations");
		expect(screen.getByText("No conversations to show yet.")).toBeTruthy();
	});
});

describe("what the links stand for", () => {
	const shade: PilotSnapshot = {
		...snapshot,
		points: [
			point("aaaaaaaaaaaa", "c4", { phrase: "Benches need shade" }),
			point("bbbbbbbbbbbb", "c12", { phrase: "Benches need no shade" }),
		],
	};
	const answer = (body: unknown) => {
		const read = vi.fn<typeof fetch>(
			async () =>
				new Response(JSON.stringify(body), {
					headers: { "Content-Type": "application/json" },
				}),
		);
		vi.stubGlobal("fetch", read);
		return read;
	};

	it("marks opposites on the host's Map, names them in words and sends ids only", async () => {
		const read = answer({ kinds: ["negation"], more: false });
		const page = await open({
			linksOf: "p1",
			snapshot: shade,
			view: { layout: "connections" },
		});
		await waitFor(() =>
			expect([...(page.map().view.linkKinds ?? [])]).toEqual([
				["aaaaaaaaaaaa\0bbbbbbbbbbbb", "negation"],
			]),
		);
		expect(screen.getAllByText(/Opposites: 12\.1/)).toHaveLength(1);
		expect(read).toHaveBeenCalledTimes(1);
		const [path, init] = read.mock.calls[0];
		expect(String(path)).toContain("/projects/p1/map-pilot/links");
		expect(JSON.parse(String(init?.body))).toEqual({
			entity: "points",
			pairs: [["aaaaaaaaaaaa", "bbbbbbbbbbbb"]],
		});
	});

	it.each([
		["a reader's Map", { linksOf: "p1", readOnly: true }],
		["the room", { linksOf: "p1", snapshot: { ...shade, audience: "room" } }],
		["a stage", {}],
		[
			"another arrangement",
			{ linksOf: "p1", view: { layout: "columns" as const } },
		],
	] as [string, Options][])("never asks for %s", async (_, options) => {
		const read = answer({ kinds: ["negation"], more: false });
		const page = await open({
			snapshot: shade,
			view: { layout: "connections" },
			...options,
		});
		expect(page.map().view.linkKinds?.size).toBe(0);
		expect(read).not.toHaveBeenCalled();
	});

	it("keeps plain lines when the check fails", async () => {
		const read = vi.fn<typeof fetch>(
			async () => new Response("{}", { status: 500 }),
		);
		vi.stubGlobal("fetch", read);
		const page = await open({
			linksOf: "p1",
			snapshot: shade,
			view: { layout: "connections" },
		});
		await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
		expect(page.map().view.linkKinds?.size).toBe(0);
		expect(screen.getByTestId("present-map-viewer")).toBeTruthy();
	});
});
