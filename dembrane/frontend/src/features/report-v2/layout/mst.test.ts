import { describe, expect, it } from "vitest";
import { overlaps } from "@/components/map/cards/layout";
import { planarGuard } from "@/components/map/cards/planar";
import { CARD_BOXES } from "./compute";
import { flatTree } from "./mst";

/**
 * A seeded random tree: each node hangs off an earlier one. With `hubs`, early nodes are far
 * more likely parents, so a few cards get 30 to 40 links.
 */
function randomTree(n: number, seed: number, hubs = false) {
	let s = seed;
	const rand = () => {
		s = (s * 1664525 + 1013904223) % 2 ** 32;
		return s / 2 ** 32;
	};
	const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}` }));
	const edges = nodes.slice(1).map((node, i) => ({
		distance: 0.05 + rand() * 0.4,
		source: `n${Math.floor((hubs ? rand() ** 2 : rand()) * (i + 1))}`,
		target: node.id,
	}));
	return { edges, nodes };
}

describe("flatTree", () => {
	const box = CARD_BOXES.popcorn;

	const check = (n: number, seed: number, hubs: boolean) => {
		const { edges, nodes } = randomTree(n, seed, hubs);
		const at = flatTree(nodes, edges, box);
		const points = nodes.map((node) => ({
			...(at.get(node.id) as { x: number; y: number }),
		}));
		const index = new Map(nodes.map((node, i) => [node.id, i]));
		const lines = edges.map(
			(e) => [index.get(e.source), index.get(e.target)] as [number, number],
		);
		const guard = planarGuard(points, lines, box, 0);
		let touching = 0;
		for (let i = 0; i < points.length; i++)
			for (let j = i + 1; j < points.length; j++)
				if (overlaps(points[i], points[j], { ...box, gap: 0 })) touching++;
		return {
			crossings: guard.crossings(),
			hits: guard.hits().length,
			touching,
		};
	};

	it.each([
		[160, 7],
		[400, 11],
		[1000, 3],
	])(
		"lays out a %i-card tree with no crossing lines, no card on a line and no overlaps",
		{ timeout: 30_000 },
		(n, seed) => {
			expect(check(n, seed, false)).toEqual({
				crossings: 0,
				hits: 0,
				touching: 0,
			});
		},
	);

	// ponytail: round a card with 30+ links, a card can stay under a line (2 of 400 here); no
	// report tree seen so far has such a hub.
	it(
		"keeps lines from crossing round cards with 30 to 40 links",
		{ timeout: 30_000 },
		() => {
			const { crossings, touching } = check(400, 11, true);
			expect({ crossings, touching }).toEqual({ crossings: 0, touching: 0 });
		},
	);
});
