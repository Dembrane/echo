import { describe, expect, it } from "vitest";
import { largeArtifact, largePublicArtifact } from "../contract/large.gen";
import { multiArtifact } from "../contract/multi.gen";
import type { EntityMode, ReportIndex } from "../types";
import { EMPTY_FILTERS, matchFilters } from "./filters";
import { buildIndex } from "./index";
import {
	keepPopcorns,
	type LayerCounts,
	layerCounts,
	MODE_LAYERS,
	mapPopcornIds,
	modeFor,
	offeredLayers,
	onMap,
	overLimitLayers,
	SCREEN_ITEM_MAX,
	shownLayers,
	toggleLayer,
} from "./screen";

const ALL: EntityMode[] = ["popcorns", "conversations", "both", "projects"];
const P = "popcorn" as const;
const C = "conversation" as const;
const Pr = "project" as const;
const counts = (popcorn: number, conversation = 0, project = 0) =>
	({ conversation, popcorn, project }) satisfies LayerCounts;

describe("the types of card that fit within SCREEN_ITEM_MAX", () => {
	it("shows Popcorns up to 1000, then conversations", () => {
		expect(SCREEN_ITEM_MAX).toBe(1000);
		expect(shownLayers(ALL, [P], counts(999, 1))).toEqual([P]);
		expect(shownLayers(ALL, [P], counts(1000, 1))).toEqual([P]);
		expect(shownLayers(ALL, [P], counts(1001, 1))).toEqual([C]);
	});

	it("shows conversations up to 1000, then projects, then nothing", () => {
		expect(shownLayers(ALL, [C], counts(3000, 999, 2))).toEqual([C]);
		expect(shownLayers(ALL, [C], counts(3000, 1000, 2))).toEqual([C]);
		expect(shownLayers(ALL, [C], counts(3000, 1001, 2))).toEqual([Pr]);
		expect(shownLayers(ALL, [Pr], counts(3000, 1001, 1000))).toEqual([Pr]);
		expect(shownLayers(ALL, [Pr], counts(3000, 1001, 1001))).toBeNull();
		expect(shownLayers(["popcorns"], [P], counts(1001))).toBeNull();
	});

	it("adds up every type that is on and drops the finest first", () => {
		expect(shownLayers(ALL, [P, C], counts(900, 100))).toEqual([P, C]);
		expect(shownLayers(ALL, [P, C], counts(900, 101))).toEqual([C]);
		expect(shownLayers(ALL, [P, C, Pr], counts(900, 98, 2))).toEqual([
			P,
			C,
			Pr,
		]);
		expect(shownLayers(ALL, [P, C, Pr], counts(900, 99, 2))).toEqual([C, Pr]);
		expect(shownLayers(ALL, [P, C, Pr], counts(3000, 450, 2))).toEqual([C, Pr]);
	});

	it("keeps to what the view offers", () => {
		expect(
			shownLayers(["popcorns", "conversations"], [P, C], counts(10, 10)),
		).toEqual([C]);
		expect(
			shownLayers(["conversations", "both"], [Pr], counts(10, 10)),
		).toEqual([P]);
		expect(modeFor(ALL, [C, Pr])).toBe("projects");
		expect(modeFor(["both"], [P])).toBe("both");
		expect(modeFor(["popcorns", "conversations"], [P, C])).toBeNull();
		expect(offeredLayers(["popcorns", "both"])).toEqual([P, C]);
	});

	it("switches a type on or off, never the last one, alone where no block has the set", () => {
		expect(toggleLayer(ALL, [P], C)).toEqual([P, C]);
		expect(toggleLayer(ALL, [P, C], Pr)).toEqual([P, C, Pr]);
		expect(toggleLayer(ALL, [P, C], P)).toEqual([C]);
		expect(toggleLayer(ALL, [C], C)).toEqual([C]);
		expect(toggleLayer(["popcorns", "conversations"], [P], C)).toEqual([C]);
		// Stored modes map to the same sets.
		expect(MODE_LAYERS.both).toEqual([P, C]);
		expect(MODE_LAYERS.projects).toEqual([P, C, Pr]);
	});

	it("counts after the filters, a project by its matching conversations", () => {
		const index = buildIndex(multiArtifact);
		const all = layerCounts(index, null);
		expect(all).toEqual({
			conversation: index.conversations.size,
			popcorn: index.popcorns.size,
			project: 3,
		});
		const [p1] = [...index.projects.keys()];
		const match = matchFilters(index, {
			...EMPTY_FILTERS,
			projectIds: [p1 as string],
		});
		const filtered = layerCounts(index, match);
		expect(filtered.project).toBe(1);
		expect(filtered.conversation).toBe(6);
		expect(filtered.popcorn).toBe(match?.popcorns.size);
		expect(filtered.popcorn).toBeLessThan(all.popcorn);
	});

	it("lays out only the filter's Popcorns of a big report, and none while they are off", () => {
		const big = { popcorns: { size: 1001 } } as unknown as ReportIndex;
		const small = { popcorns: { size: 1000 } } as unknown as ReportIndex;
		const match = {
			all: new Set(["a"]),
			conversations: new Set<string>(),
			popcorns: new Set(["a"]),
		};
		expect(mapPopcornIds(small, match, [P])).toBeNull();
		expect(mapPopcornIds(big, match, [P])).toBe(match.popcorns);
		expect(mapPopcornIds(big, match, [P, C])).toBe(match.popcorns);
		expect(mapPopcornIds(big, match, [C])?.size).toBe(0);
		expect(mapPopcornIds(big, null, null)?.size).toBe(0);
	});

	it("keeps the kept Popcorns in one tree", () => {
		const ids = multiArtifact.popcorns.map((p) => p.id);
		const keep = new Set(ids.filter((_, i) => i % 3 === 0));
		const trimmed = keepPopcorns(multiArtifact, keep);
		expect(trimmed.popcorns.map((p) => p.id)).toEqual([...keep]);
		const index = buildIndex(trimmed);
		expect(index.popcornEdges).toHaveLength(keep.size - 1);
		for (const e of index.popcornEdges) {
			expect(e.distance).toBeGreaterThanOrEqual(0);
			expect(e.distance).toBeLessThanOrEqual(1);
		}
		// Connected: a walk from one kept Popcorn reaches all of them.
		const reached = new Set([trimmed.popcorns[0]?.id as string]);
		for (let grew = true; grew; ) {
			grew = false;
			for (const e of index.popcornEdges) {
				if (reached.has(e.a) !== reached.has(e.b)) {
					reached.add(e.a);
					reached.add(e.b);
					grew = true;
				}
			}
		}
		expect(reached.size).toBe(keep.size);
	});

	it("a conversation's own Popcorn list matches the map's, so its card counts them all", () => {
		for (const artifact of [
			multiArtifact,
			largeArtifact,
			largePublicArtifact,
		]) {
			const index = buildIndex(artifact);
			for (const c of artifact.conversations) {
				expect(c.popcornIds.length).toBe(
					index.conversationMembers.get(c.id)?.length,
				);
			}
		}
	});

	it("says which types that are off would go over, alone or together", () => {
		expect([...overLimitLayers(ALL, [C], counts(1000, 1))]).toEqual([
			[P, "together"],
		]);
		expect([...overLimitLayers(ALL, [C], counts(999, 1))]).toEqual([]);
		expect([...overLimitLayers(ALL, [C], counts(1001, 1))]).toEqual([
			[P, "alone"],
		]);
		expect([...overLimitLayers(ALL, [P], counts(10, 1001, 2))]).toEqual([
			[C, "alone"],
		]);
		expect([...overLimitLayers(ALL, [P], counts(999, 1, 1))]).toEqual([]);
		expect([...overLimitLayers(ALL, [P], counts(1000, 1, 1))]).toEqual([
			[C, "together"],
			[Pr, "together"],
		]);
	});

	it("puts a Popcorn the map does not hold on its conversation", () => {
		const full = buildIndex(multiArtifact);
		const first = multiArtifact.popcorns[0];
		const map = buildIndex(keepPopcorns(multiArtifact, new Set()));
		const at = onMap(full, map);
		expect(at(first?.id as string)).toBe(first?.conversationId);
		expect(at(first?.conversationId as string)).toBe(first?.conversationId);
		expect(onMap(full, full)(first?.id as string)).toBe(first?.id);
	});
});
