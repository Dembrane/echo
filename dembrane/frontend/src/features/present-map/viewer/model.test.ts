import { i18n } from "@lingui/core";
import { describe, expect, it } from "vitest";
import type {
	PilotPoint,
	PilotSnapshot,
} from "@/features/report-v2/contract/present-map.gen";
import { axisLabelPlace, fitLayout } from "@/features/report-v2/engine/camera";
import {
	CARD_BOXES,
	computeLayouts,
} from "@/features/report-v2/layout/compute";
import { buildIndex } from "@/features/report-v2/model/index";
import { SCREEN_ITEM_MAX } from "@/features/report-v2/model/screen";
import type { EntityMode, Guide } from "@/features/report-v2/types";
import {
	initialPilotView,
	type PilotView,
	pilotIndex,
	playOrder,
	viewIdOf,
	visiblePointIds,
} from "./model";

// The index names its groups, so a language is active before the first one is built.
i18n.load("en", {});
i18n.activate("en");

const point = (
	id: string,
	conversationId: string,
	extra: Partial<PilotPoint> = {},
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

/** Every fallback at once: no kind, a newer kind, no date, an unreadable date, no points, no conversation. */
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
		{ id: "c7", number: 7, recordedAt: null, title: " " },
		{ id: "c9", number: 9, recordedAt: "2026-13-45", title: null },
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
		point("d", "c12", { kind: "newer", phrase: "Later buses" }),
		point("e", "c7", {
			origin: "present",
			phrase: "Open the gate",
			verified: false,
		}),
		point("x", "gone", { phrase: "Orphan" }),
	],
	truncated: false,
};

const search = (query: string, view: Partial<PilotView> = {}) =>
	visiblePointIds(snapshot, { ...initialPilotView, ...view, query });

const columns = (guides: readonly Guide[] = []) =>
	guides.flatMap((guide) => (guide.type === "column" ? guide : []));

describe("visiblePointIds", () => {
	it("lists every point that stands beside a conversation, in the snapshot's order", () => {
		expect(search("")).toEqual(["a", "b", "c", "d", "e"]);
	});

	it("matches words, an approved title and a conversation number, without accents or case", () => {
		expect(search("CAFE")).toEqual(["a", "b", "c"]);
		expect(search("  benches   square ")).toEqual(["a"]);
		expect(search("12")).toEqual(["c", "d"]);
		expect(search("absent")).toEqual([]);
	});

	it("never matches on evidence, so the host and the room get the same result", () => {
		expect(search("private passage")).toEqual([]);
	});

	it("depends on the search alone", () => {
		expect(
			search("cafe", {
				entity: "conversations",
				layout: "timeline",
				playback: true,
				selectedId: "e",
			}),
		).toEqual(search("cafe"));
	});

	it("limits what the map draws but searches the full snapshot", () => {
		const keys = Array.from({ length: SCREEN_ITEM_MAX + 2 }, (_, i) => i);
		const large: PilotSnapshot = {
			...snapshot,
			conversations: keys.map((i) => ({
				id: `c${i}`,
				number: i + 1,
				recordedAt: null,
				title: null,
			})),
			points: keys.map((i) => point(`p${i}`, "c0")),
		};
		const index = pilotIndex(large, "", "en");
		expect(index.conversations.size).toBe(SCREEN_ITEM_MAX);
		expect(index.popcorns.size).toBe(SCREEN_ITEM_MAX);
		expect(visiblePointIds(large, initialPilotView)).toEqual([
			...index.popcorns.keys(),
		]);
		// A matching point past the initial screen limit is still reachable.
		expect(
			visiblePointIds(large, {
				...initialPilotView,
				query: `p${SCREEN_ITEM_MAX}`,
			}),
		).toEqual([`p${SCREEN_ITEM_MAX}`]);
		const overflow = pilotIndex(
			{
				...large,
				points: large.points.map((p, i) =>
					i >= SCREEN_ITEM_MAX ? { ...p, conversationId: "c1" } : p,
				),
			},
			"",
			"en",
		);
		expect(overflow.conversations.has("c1")).toBe(false);
		const layouts = computeLayouts(index);
		expect(layouts.get("kinds")?.popcorns?.nodes.has("p0")).toBe(true);
		expect(layouts.get("status")?.conversations?.nodes.has("c0")).toBe(true);
	});
});

describe("pilotIndex", () => {
	const index = pilotIndex(snapshot, "", "en");

	it("numbers conversations and points, and gives an unknown kind a place", () => {
		expect(
			[...index.popcorns.values()].map((p) => [p.id, p.code, p.kind]),
		).toEqual([
			["a", "04.1", "need"],
			["b", "04.2", "idea"],
			["c", "12.1", "popcorn"],
			["d", "12.2", "popcorn"],
			["e", "07.1", "idea"],
		]);
	});

	it("shows a conversation with its approved title or its number, and a real phrase", () => {
		expect(
			[...index.conversations.values()].map((c) => [
				c.code,
				c.title,
				c.summary,
				c.provenance,
			]),
		).toEqual([
			["04", "Café on the square", "More benches", "verified"],
			// The map names a conversation without a title "Conversation 12".
			["12", "", "Later buses", "verified"],
			["07", "", "Open the gate", "host"],
			["09", "", null, "verified"],
		]);
	});

	it("tells verified points from unverified ones and marks word-for-word phrases", () => {
		expect(index.isHost).toBe(true);
		expect(index.popcorns.get("c")?.verified).toBe(false);
		expect(index.popcorns.get("b")?.phrase).toBe("“We need shade in summer”");
		expect(index.popcorns.get("a")?.phrase).toBe("More benches");
	});

	it("keeps evidence out of what the layout worker receives", () => {
		expect(JSON.stringify(index.artifact)).not.toContain("private passage");
	});

	it("lays out every view in both building blocks, also without kinds and dates", () => {
		// The layout worker receives a copy, as structured data.
		const layouts = computeLayouts(buildIndex(structuredClone(index.artifact)));
		const laid = (viewId: string, mode: EntityMode) => {
			const layout = layouts.get(viewId)?.[mode];
			if (!layout) throw Error(`No layout for ${viewId} ${mode}`);
			return layout;
		};
		for (const [viewId, mode] of [
			["kinds", "popcorns"],
			["status", "conversations"],
			["days", "popcorns"],
			["days", "conversations"],
		] as const)
			for (const id of index[mode].keys())
				expect(laid(viewId, mode).nodes.has(id)).toBe(true);
		expect(
			columns(laid("kinds", "popcorns").guides).map((g) => g.kind),
		).toEqual(["need", "idea", "popcorn"]);
		expect(
			columns(laid("status", "conversations").guides).map((g) => g.label),
		).toEqual([
			"With verified points",
			"Not verified yet",
			"No key points yet",
		]);
		for (const mode of ["popcorns", "conversations"] as const)
			expect(columns(laid("days", mode).guides).map((g) => g.label)).toEqual([
				"Dec 1",
				"Dec 3",
				"No date",
			]);
	});

	it("keeps key points in one row of columns, however many kinds and days", () => {
		const kinds = [
			"need",
			"idea",
			"observation",
			"question",
			"objection",
			"decision",
			"practice",
			"distinction",
			"todo",
			null,
		];
		const many = pilotIndex(
			{
				...snapshot,
				conversations: kinds.map((_, i) => ({
					id: `c${i}`,
					number: i + 1,
					recordedAt: `2026-12-${String(i + 1).padStart(2, "0")}T09:00:00Z`,
					title: null,
				})),
				points: kinds.map((kind, i) => point(`p${i}`, `c${i}`, { kind })),
			},
			"",
			"en",
		);
		const layouts = computeLayouts(many);
		for (const layout of [
			layouts.get("kinds")?.popcorns,
			layouts.get("days")?.popcorns,
			layouts.get("days")?.conversations,
		]) {
			if (!layout) throw Error("missing layout");
			const boxes = columns(layout.guides);
			expect(boxes).toHaveLength(10);
			expect(new Set(boxes.map((box) => box.y)).size).toBe(1);
			const camera = fitLayout(layout, CARD_BOXES, false, { h: 320, w: 300 });
			let edge = 0;
			for (const box of boxes) {
				const label = axisLabelPlace(box, layout.guides, camera);
				if (!label) throw Error("missing title");
				expect(label.place).toBe("vertical");
				expect(label.rect.left).toBeGreaterThanOrEqual(edge);
				expect(label.rect.top).toBeGreaterThanOrEqual(0);
				edge = label.rect.right;
				expect(edge).toBeLessThan(300);
			}
		}
	});

	it("shows the year when the conversations span more than one", () => {
		const later = pilotIndex(
			{
				...snapshot,
				conversations: snapshot.conversations.map((c) =>
					c.id === "c12" ? { ...c, recordedAt: "2027-01-02T08:00:00Z" } : c,
				),
			},
			"",
			"en",
		);
		const guides = computeLayouts(later).get("days")?.conversations?.guides;
		expect(columns(guides).map((g) => g.label)).toEqual([
			"Dec 3, 2026",
			"Jan 2, 2027",
			"No date",
		]);
	});

	it("draws only what the search leaves", () => {
		const found = pilotIndex(snapshot, "cafe", "en");
		expect([...found.popcorns.keys()]).toEqual(
			visiblePointIds(snapshot, { ...initialPilotView, query: "cafe" }),
		);
		expect([...found.conversations.keys()]).toEqual(["c4", "c12"]);
		// A point keeps its number when the points before it are filtered out.
		expect(pilotIndex(snapshot, "shade", "en").popcorns.get("b")?.code).toBe(
			"04.2",
		);
	});

	it("keeps the original point number when a step shows one point on its own", () => {
		const step = { ...snapshot, points: [point("b", "c4", { number: 2 })] };
		expect(pilotIndex(step, "", "en").popcorns.get("b")?.code).toBe("04.2");
	});
});

describe("playOrder", () => {
	const index = pilotIndex(snapshot, "", "en");
	const order = (view: Pick<PilotView, "layout" | "entity">) =>
		playOrder(index, viewIdOf(view), view.entity);

	it("steps through the map column by column", () => {
		expect(order({ entity: "points", layout: "columns" })).toEqual([
			"a",
			"b",
			"e",
			"c",
			"d",
		]);
		expect(order({ entity: "points", layout: "timeline" })).toEqual([
			"c",
			"d",
			"a",
			"b",
			"e",
		]);
		// Within a column the map puts the earliest conversation first.
		expect(order({ entity: "conversations", layout: "columns" })).toEqual([
			"c12",
			"c4",
			"c7",
			"c9",
		]);
		expect(order({ entity: "conversations", layout: "timeline" })).toEqual([
			"c12",
			"c4",
			"c7",
			"c9",
		]);
	});

	it("follows the positions the layout gives, also in a column several cards wide", () => {
		const wide = pilotIndex(
			{
				...snapshot,
				points: [
					...snapshot.points,
					...Array.from({ length: 12 }, (_, i) => point(`w${i}`, "c4")),
				],
			},
			"",
			"en",
		);
		const layouts = computeLayouts(wide);
		for (const entity of ["points", "conversations"] as const)
			for (const layout of ["columns", "timeline"] as const) {
				const viewId = viewIdOf({ entity, layout });
				const mode = entity === "points" ? "popcorns" : "conversations";
				const laid = layouts.get(viewId)?.[mode];
				const boxes = columns(laid?.guides);
				const places = playOrder(wide, viewId, entity).map((id) => {
					const node = laid?.nodes.get(id);
					if (!node) throw Error(`${id} has no place in ${viewId}`);
					const column = boxes.findIndex(
						(box) => node.x > box.x && node.x < box.x + box.w,
					);
					return { column, x: node.x, y: node.y };
				});
				expect(places.length).toBe(wide[mode].size);
				// Never back to an earlier column. Within one: along a row, then down.
				for (let i = 1; i < places.length; i++) {
					const [before, after] = [places[i - 1], places[i]];
					expect(
						after.column > before.column ||
							(after.column === before.column &&
								(after.y > before.y ||
									(after.y === before.y && after.x > before.x))),
					).toBe(true);
				}
			}
		// Three kinds and more lanes than that: one column is several cards wide.
		const lanes = new Set(
			playOrder(wide, "kinds", "points").map(
				(id) => layouts.get("kinds")?.popcorns?.nodes.get(id)?.x,
			),
		);
		expect(lanes.size).toBeGreaterThan(3);
	});
});
