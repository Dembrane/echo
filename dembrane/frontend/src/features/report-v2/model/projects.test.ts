import { describe, expect, it } from "vitest";
import { multiArtifact } from "../contract/multi.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import { computeLayouts } from "../layout/compute";
import { resolveNodeColorSpec } from "./colors";
import { resolveGroups } from "./dimensions";
import { EMPTY_FILTERS, matchFilters } from "./filters";
import { buildIndex } from "./index";

// Decision B: a map of several projects shows projects as a third kind of node.
describe("a map of several projects", () => {
	const index = buildIndex(multiArtifact);
	const [p1, p2] = [...index.projects.keys()];

	it("indexes each project with its conversations and one edge to each", () => {
		expect([...index.projects.values()].map((p) => p.code)).toEqual([
			"P1",
			"P2",
			"P3",
		]);
		expect(index.typeOf.get(p1 as string)).toBe("project");
		expect(index.projectMembers.get(p2 as string)).toHaveLength(6);
		expect(index.projectEdges).toHaveLength(18);
	});

	it("groups by project, and a one-project map has no projects", () => {
		const groups = resolveGroups(index, {
			by: "project",
			kind: "group",
			order: [...index.projects.keys()],
		});
		expect(groups.map((g) => [g.label, g.conversationIds.length])).toEqual([
			["Westbrook library hours", 6],
			["Millpond park renewal", 6],
			["Hilltop school grounds", 6],
		]);
		expect(buildIndex(tinyArtifact).projects.size).toBe(0);
	});

	it("filters by project and keeps the project node lit", () => {
		const match = matchFilters(index, {
			...EMPTY_FILTERS,
			projectIds: [p2 as string],
		});
		expect(match?.conversations.size).toBe(6);
		expect(match?.popcorns.size).toBe(24);
		expect(match?.all.has(p2 as string)).toBe(true);
		expect(match?.all.has(p1 as string)).toBe(false);
	});

	it("colours every node of a project alike by project", () => {
		const conv = index.projectMembers.get(p2 as string)?.[0] as string;
		const pop = index.conversationMembers.get(conv)?.[0] as string;
		const spec = resolveNodeColorSpec(index, p2 as string, "project");
		expect(resolveNodeColorSpec(index, conv, "project")).toEqual(spec);
		expect(resolveNodeColorSpec(index, pop, "project")).toEqual(spec);
		expect(resolveNodeColorSpec(index, p1 as string, "project")).not.toEqual(
			spec,
		);
	});

	it("shows project nodes only in projects mode", () => {
		const mst = computeLayouts(index).get("mst");
		expect(mst?.projects?.nodes.get(p1 as string)?.shown).toBe(true);
		expect(mst?.popcorns?.nodes.get(p1 as string)?.shown).toBe(false);
		expect(computeLayouts(index).get("projects")?.projects).toBeUndefined();
	});
});
