import { describe, expect, it } from "vitest";
import {
	GROUP_NONE,
	GROUP_SMALL,
	type ReportV2Artifact,
} from "../contract/contract.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import { resolveGroups, resolveScore } from "./dimensions";
import { buildIndex } from "./index";

function makeExtendedArtifact(): ReportV2Artifact {
	const clone: ReportV2Artifact = structuredClone(tinyArtifact);
	// Give conversations distinct tags (including multi-tag and untagged) and demographics.
	clone.conversations[0].tags = ["night", "commuter"];
	clone.conversations[1].tags = ["commuter", "rare_a"];
	clone.conversations[2].tags = [];

	clone.conversations[0].demographics = [
		{ key: "area", label: "Area", value: "North" },
	];
	clone.conversations[1].demographics = [
		{ key: "area", label: "Area", value: "South" },
	];
	clone.conversations[2].demographics = [];

	// Add a categories measure m2.
	clone.measures.push({
		assignments: {
			"tiny-conv-01": "b1",
			"tiny-conv-02": "b2",
			"tiny-conv-03": null,
			"tiny-pop-101": "b1",
			"tiny-pop-102": "b1",
			"tiny-pop-103": "b2",
			"tiny-pop-201": "b2",
			"tiny-pop-202": "b3",
			"tiny-pop-203": null,
			"tiny-pop-301": "b1",
			"tiny-pop-302": null,
		},
		buckets: [
			{ description: "Routes and hours", id: "b1", label: "Transit" },
			{ description: "Street lights and safety", id: "b2", label: "Safety" },
			{ description: "Local shops", id: "b3", label: "Shops" },
		],
		id: "m2",
		title: "Topic lens",
		type: "categories",
	});

	return clone;
}

describe("resolveGroups", () => {
	const artifact = makeExtendedArtifact();
	const index = buildIndex(artifact);

	it("resolves theme groups with conversations grouped by primaryThemeId and explicit order", () => {
		const groups = resolveGroups(index, {
			by: "theme",
			kind: "group",
			order: ["t2", "t1"],
		});
		expect(groups.map((g) => g.key)).toEqual(["t2", "t1"]);
		expect(groups[0].themeId).toBe("t2");
		expect(groups[0].label).toBeNull();

		for (const conv of artifact.conversations) {
			const group = groups.find((g) => g.key === conv.primaryThemeId);
			expect(group?.conversationIds).toContain(conv.id);
		}
	});

	it("resolves kind groups with Popcorns only in RECEIPT_KINDS natural order", () => {
		const groups = resolveGroups(index, {
			by: "kind",
			kind: "group",
		});
		expect(groups.length).toBeGreaterThan(0);
		for (const g of groups) {
			expect(g.conversationIds).toEqual([]);
			expect(g.kind).toBe(g.key);
			expect(g.label).toBeNull();
		}
	});

	it("resolves tag groups from the parent conversation, includes multi-tag members in each group, folds merged into _small, and puts untagged in _none last", () => {
		const groups = resolveGroups(index, {
			by: "tag",
			kind: "group",
			merged: ["rare_a"],
			order: ["night", "commuter"],
		});
		expect(groups.map((g) => g.key)).toEqual([
			"night",
			"commuter",
			GROUP_SMALL,
			GROUP_NONE,
		]);

		// Conversation 01 has both "night" and "commuter", so it and its Popcorns appear in both.
		const night = groups[0];
		const commuter = groups[1];
		expect(night.conversationIds).toEqual(["tiny-conv-01"]);
		expect(night.popcornIds).toContain("tiny-pop-101");
		expect(commuter.conversationIds).toEqual(["tiny-conv-01", "tiny-conv-02"]);
		expect(commuter.popcornIds).toContain("tiny-pop-101");
		expect(commuter.popcornIds).toContain("tiny-pop-201");

		// Merged key "rare_a" folded into _small.
		const small = groups[2];
		expect(small.key).toBe(GROUP_SMALL);
		expect(small.label).toBeNull();
		expect(small.conversationIds).toEqual(["tiny-conv-02"]);

		// Untagged conversation 03 and its Popcorns go to _none last.
		const none = groups[3];
		expect(none.key).toBe(GROUP_NONE);
		expect(none.label).toBeNull();
		expect(none.conversationIds).toEqual(["tiny-conv-03"]);
		expect(none.popcornIds).toEqual(["tiny-pop-301", "tiny-pop-302"]);
	});

	it("resolves demographic groups from the parent conversation with missing values in _none", () => {
		const groups = resolveGroups(index, {
			by: "demographic",
			key: "area",
			kind: "group",
		});
		expect(groups.map((g) => g.key)).toEqual(["North", "South", GROUP_NONE]);
		expect(groups[0].label).toBe("North");
		expect(groups[0].popcornIds).toContain("tiny-pop-101");
		expect(groups[1].popcornIds).toContain("tiny-pop-201");
		expect(groups[2].conversationIds).toEqual(["tiny-conv-03"]);
	});

	it("resolves category groups by bucket id and puts unassigned nodes in _none", () => {
		const groups = resolveGroups(index, {
			by: "category",
			kind: "group",
			measureId: "m2",
			order: ["b2", "b1"],
		});
		expect(groups.map((g) => g.key)).toEqual(["b2", "b1", "b3", GROUP_NONE]);
		expect(groups[0].label).toBe("Safety");
		expect(groups[1].label).toBe("Transit");
		expect(groups[2].label).toBe("Shops");
		expect(groups[3].popcornIds).toEqual(["tiny-pop-203", "tiny-pop-302"]);
		expect(groups[3].conversationIds).toEqual(["tiny-conv-03"]);
	});

	it("resolves time bins in stored order and appends _none for unbinned nodes", () => {
		const groups = resolveGroups(index, {
			bin: "day",
			bins: [
				{ conversationIds: ["tiny-conv-02"], key: "2026-11-18" },
				{ conversationIds: ["tiny-conv-01"], key: "2026-11-20" },
			],
			kind: "time",
		});
		expect(groups.map((g) => g.key)).toEqual([
			"2026-11-18",
			"2026-11-20",
			GROUP_NONE,
		]);
		expect(groups[0].timeKey).toBe("2026-11-18");
		expect(groups[0].popcornIds).toEqual([
			"tiny-pop-201",
			"tiny-pop-202",
			"tiny-pop-203",
		]);
		expect(groups[2].conversationIds).toEqual(["tiny-conv-03"]);
	});
});

describe("resolveScore", () => {
	it("returns the scale measure scores record or empty object for missing/wrong measure", () => {
		const index = buildIndex(tinyArtifact);
		const scores = resolveScore(index, { kind: "score", measureId: "m1" });
		expect(scores["tiny-pop-101"]).toBe(1);
		expect(scores["tiny-pop-203"]).toBeNull();
		expect(resolveScore(index, { kind: "score", measureId: "m9" })).toEqual({});
	});
});
