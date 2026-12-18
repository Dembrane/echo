import { describe, expect, it } from "vitest";
import type { ReportV2Artifact } from "../contract/contract.gen";
import { tinyArtifact, tinyPublicArtifact } from "../contract/tiny.gen";
import { availableFilterFacets, EMPTY_FILTERS, matchFilters } from "./filters";
import { buildIndex } from "./index";

describe("filters", () => {
	const hostIndex = buildIndex(tinyArtifact);
	const publicIndex = buildIndex(tinyPublicArtifact);

	it("returns null when no filters are active", () => {
		expect(matchFilters(hostIndex, EMPTY_FILTERS)).toBeNull();
		expect(
			matchFilters(hostIndex, { ...EMPTY_FILTERS, query: "   " }),
		).toBeNull();
	});

	it("applies OR within a facet and AND across facets", () => {
		const byKinds = matchFilters(hostIndex, {
			...EMPTY_FILTERS,
			kinds: ["need", "objection"],
		});
		expect(byKinds).not.toBeNull();
		// tinyArtifact has need (101) and objection (202); 201 is practice, 102 is observation.
		expect(byKinds?.popcorns.has("tiny-pop-101")).toBe(true);
		expect(byKinds?.popcorns.has("tiny-pop-202")).toBe(true);
		expect(byKinds?.popcorns.has("tiny-pop-201")).toBe(false);
		expect(byKinds?.popcorns.has("tiny-pop-102")).toBe(false);

		// Narrowing to theme t1 AND (need OR objection) keeps only t1's need.
		const combined = matchFilters(hostIndex, {
			...EMPTY_FILTERS,
			kinds: ["need", "objection"],
			themeIds: ["t1"],
		});
		expect(combined?.popcorns.has("tiny-pop-101")).toBe(true);
		expect(combined?.popcorns.has("tiny-pop-202")).toBe(false);
		expect(combined?.conversations.has("tiny-conv-01")).toBe(true);
		expect(combined?.conversations.has("tiny-conv-02")).toBe(false);
	});

	it("matches Filters.buckets with OR within a categories measure and AND across measures", () => {
		const clone: ReportV2Artifact = structuredClone(tinyArtifact);
		clone.measures.push(
			{
				assignments: {
					"tiny-conv-01": "b1",
					"tiny-conv-02": "b2",
					"tiny-conv-03": null,
					"tiny-pop-101": "b1",
					"tiny-pop-102": "b2",
					"tiny-pop-103": "b3",
					"tiny-pop-201": "b1",
					"tiny-pop-202": "b2",
					"tiny-pop-203": null,
					"tiny-pop-301": "b3",
					"tiny-pop-302": null,
				},
				buckets: [
					{ description: "A", id: "b1", label: "Alpha" },
					{ description: "B", id: "b2", label: "Beta" },
					{ description: "C", id: "b3", label: "Gamma" },
				],
				id: "m2",
				title: "Lens A",
				type: "categories",
			},
			{
				assignments: {
					"tiny-conv-01": "b1",
					"tiny-conv-02": "b2",
					"tiny-conv-03": "b1",
					"tiny-pop-101": "b1",
					"tiny-pop-102": "b2",
					"tiny-pop-103": "b1",
					"tiny-pop-201": "b2",
					"tiny-pop-202": "b1",
					"tiny-pop-203": "b1",
					"tiny-pop-301": "b1",
					"tiny-pop-302": "b2",
				},
				buckets: [
					{ description: "X", id: "b1", label: "X" },
					{ description: "Y", id: "b2", label: "Y" },
					{ description: "Z", id: "b3", label: "Z" },
				],
				id: "m3",
				title: "Lens B",
				type: "categories",
			},
		);

		const idx = buildIndex(clone);

		// Single measure OR: m2 in {b1, b2}.
		const orMatch = matchFilters(idx, {
			...EMPTY_FILTERS,
			buckets: [
				{ bucketId: "b1", measureId: "m2" },
				{ bucketId: "b2", measureId: "m2" },
			],
		});
		expect(orMatch?.popcorns.has("tiny-pop-101")).toBe(true);
		expect(orMatch?.popcorns.has("tiny-pop-102")).toBe(true);
		expect(orMatch?.popcorns.has("tiny-pop-103")).toBe(false);
		expect(orMatch?.popcorns.has("tiny-pop-203")).toBe(false);
		expect(orMatch?.conversations.has("tiny-conv-01")).toBe(true);
		expect(orMatch?.conversations.has("tiny-conv-02")).toBe(true);
		expect(orMatch?.conversations.has("tiny-conv-03")).toBe(false);

		// Cross measure AND: m2 == b1 AND m3 == b1.
		const andMatch = matchFilters(idx, {
			...EMPTY_FILTERS,
			buckets: [
				{ bucketId: "b1", measureId: "m2" },
				{ bucketId: "b1", measureId: "m3" },
			],
		});
		expect(andMatch?.popcorns.has("tiny-pop-101")).toBe(true);
		expect(andMatch?.popcorns.has("tiny-pop-201")).toBe(false);
		expect(andMatch?.conversations.has("tiny-conv-01")).toBe(true);
		expect(andMatch?.conversations.has("tiny-conv-02")).toBe(false);
	});

	it("matches host quotes in host view but never in public view", () => {
		// "eleven" appears only in tiny-pop-101's quote.
		const hostMatch = matchFilters(hostIndex, {
			...EMPTY_FILTERS,
			query: "eleven",
		});
		expect(hostMatch?.popcorns.has("tiny-pop-101")).toBe(true);

		const publicMatch = matchFilters(publicIndex, {
			...EMPTY_FILTERS,
			query: "eleven",
		});
		expect(publicMatch?.popcorns.size).toBe(0);
	});

	it("hides facets that have nothing to choose", () => {
		const singleTheme = {
			...tinyArtifact,
			conversations: tinyArtifact.conversations.map((c) => ({
				...c,
				tags: [],
			})),
			popcorns: tinyArtifact.popcorns.map((p) => ({
				...p,
				kind: "need" as const,
				tags: [],
				themeId: "t1",
			})),
			themes: tinyArtifact.themes.slice(0, 1),
		};
		const facets = availableFilterFacets(buildIndex(singleTheme));
		expect(facets.themes).toHaveLength(0);
		expect(facets.kinds).toHaveLength(0);
		expect(facets.tags).toHaveLength(0);
		expect(facets.conversations.length).toBeGreaterThan(1);
	});
});
