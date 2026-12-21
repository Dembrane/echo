import { assert, describe, expect, it } from "vitest";
import { tinyPublicArtifact } from "@/features/report-v2/contract/tiny.gen";
import { matchFilters } from "@/features/report-v2/model/filters";
import { buildIndex } from "@/features/report-v2/model/index";
import { initialViewState, reportReducer } from "@/features/report-v2/ui/state";
import { programSelection, withSources } from "../presentation/sequence";
import { MapPosition, mapPosition, readPosition } from "./position";

const index = buildIndex(tinyPublicArtifact);
const point = tinyPublicArtifact.popcorns[0];
if (!point) throw new Error("An example point is required.");
const state = initialViewState(tinyPublicArtifact, { initialViewId: "mst" });
const input = {
	chapter: 0,
	index,
	matches: new Set([point.id]),
	picked: true,
	state: {
		...state,
		arranged: true,
		filters: {
			...state.filters,
			query: "do not project this",
			tags: ["a private tag"],
		},
	},
	viewId: state.viewId,
};
describe("Sharing the presenter's place on the Map", () => {
	it("carries a manual centre and relative zoom with no free text or arbitrary coordinates", () => {
		const camera = {
			anchor: point.id,
			type: "manual" as const,
			x: -40,
			y: 120,
			zoom: 2,
		};
		const wire = MapPosition.parse(mapPosition({ ...input, camera }));
		expect(readPosition(index, wire)?.camera).toEqual(camera);
		for (const change of [
			{ x: Number.NaN },
			{ y: Number.POSITIVE_INFINITY },
			{ zoom: -3 },
			{ anchor: "private" },
			{ note: "secret" },
		]) {
			expect(
				MapPosition.safeParse({ ...wire, camera: { ...camera, ...change } })
					.success,
			).toBe(false);
		}
		expect(
			readPosition(index, {
				...wire,
				camera: { ...camera, anchor: "unknown-id01" },
			})?.camera,
		).toEqual({ type: "fit_all" });
	});
	it("keeps the matched objects, layers and arrangement without the host's search", () => {
		const wire = MapPosition.parse(mapPosition(input));
		expect(JSON.stringify(wire)).not.toContain("do not project");
		expect(JSON.stringify(wire)).not.toContain("private tag");
		const restore = readPosition(index, wire);
		assert(restore);
		expect(restore.state.arranged).toBe(true);
		expect(restore.state.layers).toEqual(input.state.layers);
		expect(matchFilters(index, restore.state.filters)?.all).toEqual(
			new Set([point.id]),
		);
		const mine = reportReducer(restore.state, {
			patch: { query: "new search" },
			type: "UPDATE_FILTERS",
		});
		expect(mine.filters.resultIds).toBeUndefined();
		expect(mine.filters.query).toBe("new search");
	});
	it("keeps an empty selection empty and releases it on Show all", () => {
		const rest = readPosition(
			index,
			mapPosition({ ...input, matches: new Set() }),
		);
		assert(rest);
		expect(matchFilters(index, rest.state.filters)?.all.size).toBe(0);
		expect(
			matchFilters(
				index,
				reportReducer(rest.state, { type: "CLEAR_FILTERS" }).filters,
			),
		).toBeNull();
	});
	it("does not turn a phrase or a search into an audience command", () => {
		const wire = mapPosition(input);
		expect(
			MapPosition.safeParse({ ...wire, query: "a typed search" }).success,
		).toBe(false);
		expect(
			MapPosition.safeParse({
				...wire,
				selection: { id: "someone's words", type: "popcorn" },
			}).success,
		).toBe(false);
		expect(
			MapPosition.safeParse({
				...wire,
				selection: { id: "private", type: "theme" },
			}).success,
		).toBe(false);
		expect(readPosition(index, { ...wire, chapter: 40 })).toBeNull();
		expect(readPosition(index, { ...wire, view: 40 })).toBeNull();
	});
	it("shows the right source conversation without adding its other points", () => {
		expect(withSources(index, input.matches)).toEqual(
			new Set([point.id, point.conversationId]),
		);
	});
	it("keeps the presenter's crop when moving between a phrase and its source", () => {
		const members = index.conversationMembers.get(point.conversationId);
		assert(members?.length);
		const one = new Set([point.conversationId, point.id]);
		expect(programSelection(index, null, [point.id])).toEqual(one);
		expect(
			programSelection(index, input.matches, [point.conversationId]),
		).toEqual(one);
		expect(programSelection(index, null, [point.conversationId])).toEqual(
			new Set([point.conversationId, ...members]),
		);
		expect(programSelection(index, input.matches, [])).toEqual(new Set());
		expect(programSelection(index, null, ["withdrawn"])).toEqual(new Set());
		expect(programSelection(index, new Set(), [point.id])).toEqual(new Set());
	});
	it("drops unknown selections and camera targets instead of carrying stale details", () => {
		const wire = mapPosition(input);
		const selection = { id: "z12345678901", type: "popcorn" } as const;
		const rest = readPosition(index, {
			...wire,
			camera: { id: selection.id, type: "closeup" },
			selection,
		});
		assert(rest);
		expect(rest.state.selection).toEqual({ type: "none" });
		expect(rest.camera).toEqual({ type: "fit_all" });
	});
});
