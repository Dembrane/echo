import { describe, expect, it } from "vitest";
import type { Edge } from "@/components/map/types";
import {
	CARD_BOX,
	layoutSide,
	overlaps,
	resolveOverlaps,
	settleLayout,
} from "./layout";

/** Mulberry32: a seeded generator, so every run lays out the same trees. */
const seeded = (start: number) => {
	let seed = start | 0;
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

const ids = (n: number) =>
	Array.from({ length: n }, (_, i) => ({ id: `n${i}` }));

/** A random tree: each node hangs off an earlier one. */
const randomTree = (n: number, seed: number) => {
	const random = seeded(seed);
	const edges: Edge[] = [];
	for (let i = 1; i < n; i++)
		edges.push({
			distance: random(),
			source: `n${Math.floor(random() * i)}`,
			target: `n${i}`,
		});
	return { edges, nodes: ids(n) };
};

const star = (n: number) => ({
	edges: Array.from({ length: n - 1 }, (_, i) => ({
		distance: 0.2,
		source: "n0",
		target: `n${i + 1}`,
	})),
	nodes: ids(n),
});

const chain = (n: number) => ({
	edges: Array.from({ length: n - 1 }, (_, i) => ({
		distance: 0.5,
		source: `n${i}`,
		target: `n${i + 1}`,
	})),
	nodes: ids(n),
});

const assertSettled = (
	nodes: { id: string }[],
	positions: Map<string, { x: number; y: number }>,
) => {
	expect(positions.size).toBe(nodes.length);
	const points = nodes.map((node) => positions.get(node.id));
	for (const p of points) {
		expect(Number.isFinite(p?.x)).toBe(true);
		expect(Number.isFinite(p?.y)).toBe(true);
	}
	let overlapping = 0;
	for (let i = 0; i < points.length; i++)
		for (let j = i + 1; j < points.length; j++)
			if (overlaps(points[i] as never, points[j] as never)) overlapping++;
	expect(overlapping).toBe(0);
	if (nodes.length > 1) {
		const xs = points.map((p) => p?.x ?? 0);
		const ys = points.map((p) => p?.y ?? 0);
		const side = layoutSide(nodes.length);
		expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(4 * side);
		expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(4 * side);
	}
};

describe("settleLayout", () => {
	it("places nothing for no nodes and one node at the origin", () => {
		expect(settleLayout([], []).size).toBe(0);
		expect(settleLayout([{ id: "a" }], []).get("a")).toEqual({ x: 0, y: 0 });
	});

	for (const n of [2, 50, 300])
		for (const seed of [1, 7])
			it(`leaves no two boxes overlapping: random tree, n = ${n}, seed ${seed}`, () => {
				const { nodes, edges } = randomTree(n, seed);
				assertSettled(nodes, settleLayout(nodes, edges));
			});

	it("leaves no overlap in a star of 300 and a chain of 300", () => {
		for (const { nodes, edges } of [star(300), chain(300)])
			assertSettled(nodes, settleLayout(nodes, edges));
	});

	it("separates nodes with no edges between them", () => {
		const nodes = ids(12);
		assertSettled(nodes, settleLayout(nodes, []));
	});

	it("gives the same output for the same input", () => {
		const { nodes, edges } = randomTree(50, 3);
		expect([...settleLayout(nodes, edges)]).toEqual([
			...settleLayout(nodes, edges),
		]);
	});

	it("separates two nodes that start on the same point", () => {
		const points = [
			{ x: 0, y: 0 },
			{ x: 0, y: 0 },
			{ x: 0, y: 0 },
		];
		resolveOverlaps(points);
		expect(overlaps(points[0], points[1])).toBe(false);
		expect(overlaps(points[0], points[2])).toBe(false);
		expect(overlaps(points[1], points[2])).toBe(false);
	});

	it("reports how long 300 nodes take", () => {
		const { nodes, edges } = randomTree(300, 11);
		settleLayout(nodes, edges);
		const started = performance.now();
		settleLayout(nodes, edges);
		const ms = performance.now() - started;
		console.info(`settleLayout(300): ${ms.toFixed(1)} ms`);
		expect(ms).toBeGreaterThan(0);
	});

	it("uses the card box of the spec", () => {
		expect(CARD_BOX).toEqual({ gap: 24, h: 132, w: 176 });
	});
});
