import { describe, expect, it } from "vitest";
import { overlaps } from "@/components/map/cards/layout";
import { planarGuard } from "@/components/map/cards/planar";
import { CARD_BOXES } from "@/features/report-v2/layout/compute";
import { flatTree } from "@/features/report-v2/layout/mst";
import { connectWords, wordsInCommon } from "./sharedWords";

const connected = (phrases: string[]) => {
	const nodes = phrases.map((_, i) => ({
		id: String(i),
		mstNeighbors: [] as { id: string; distance: number }[],
	}));
	connectWords(
		nodes,
		phrases.map((text) => ({ parts: [{ text, weight: 1 }] })),
	);
	const edges = nodes.flatMap((node) =>
		node.mstNeighbors
			.filter((n) => n.id < node.id)
			.map((n) => ({ distance: n.distance, source: node.id, target: n.id })),
	);
	return { edges, nodes };
};
describe("a map of shared words", () => {
	it("keeps isolated contributions separate and makes a checkable tree per group", () => {
		const words = [
			"Bicycles cost",
			"School bicycles",
			"School parents",
			"School holiday",
			"Access council",
			"Council decision",
			"garden",
			"piano",
		];
		const { nodes, edges } = connected(words);
		expect(edges).toHaveLength(4);
		expect(nodes[6].mstNeighbors).toEqual([]);
		expect(nodes[7].mstNeighbors).toEqual([]);
		for (const e of edges) {
			expect(e.distance).toBeLessThan(1);
			expect(
				wordsInCommon(words[Number(e.source)], words[Number(e.target)]).length,
			).toBeGreaterThan(0);
			expect(nodes[Number(e.target)].mstNeighbors).toContainEqual({
				distance: e.distance,
				id: e.source,
			});
		}
		expect(connected(["Café closed", "Free cafe"]).edges).toHaveLength(1);
		expect(connected(["One", "Two"]).edges).toHaveLength(0);
		expect(
			connected([
				"Saying yes for childcare",
				"Collect voice notes for two weeks",
			]).edges,
		).toHaveLength(0);
		expect(wordsInCommon("Walking for hours", "Waiting for hours")).toEqual([
			"hours",
		]);
	});
	it("packs a disconnected forest without crossing or covering any edge", () => {
		const { nodes, edges } = connected([
			"music school",
			"music classes",
			"music festival",
			"concert festival",
			"accessibility",
			"accessibility rules",
			"fees",
			"fever",
			"sickness",
			"remote",
			"city",
			"city transport",
			"transport",
			"city tax",
			"tax",
		]);
		const box = CARD_BOXES.popcorn;
		const positions = flatTree(nodes, edges, box);
		const points = nodes.map(
			(n) => positions.get(n.id) as { x: number; y: number },
		);
		const segments = edges.map(
			(e) => [Number(e.source), Number(e.target)] as [number, number],
		);
		const guard = planarGuard(points, segments, box, 0);
		expect(guard.crossings()).toBe(0);
		expect(guard.hits()).toHaveLength(0);
		for (const [i, p] of points.entries()) {
			for (const other of points.slice(i + 1))
				expect(overlaps(p, other, { ...box, gap: 0 })).toBe(false);
		}
		expect(positions.size).toBe(nodes.length);
	});
});
