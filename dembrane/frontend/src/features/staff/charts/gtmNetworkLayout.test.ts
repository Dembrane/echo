import { describe, expect, it } from "vitest";
import {
	CARD,
	cardSide,
	cardsOverlap,
	layoutNetwork,
} from "./gtmNetworkLayout";

const nodes = [
	{ group: 1, key: "a", links: 3, size: CARD.side * CARD.maxScale },
	{ group: 1, key: "b", links: 1 },
	{ group: 1, key: "c", links: 1 },
	{ group: 1, key: "d", links: 1 },
	{ group: 2, key: "e", links: 1 },
	{ group: 2, key: "f", links: 1 },
	{ group: 3, key: "g", links: 0 },
];
const edges = [
	{ a: "a", b: "b" },
	{ a: "a", b: "c" },
	{ a: "a", b: "d" },
	{ a: "e", b: "f" },
];

describe("layoutNetwork", () => {
	it("places every node at a finite point, the same way every time", () => {
		const first = layoutNetwork(nodes, edges);
		expect([...first.keys()].sort()).toEqual(nodes.map((n) => n.key));
		for (const p of first.values()) {
			expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
		}
		expect([...layoutNetwork(nodes, edges)]).toEqual([...first]);
	});

	it("never lets two cards overlap, inside a group or between groups", () => {
		const p = layoutNetwork(nodes, edges);
		for (const x of nodes)
			for (const y of nodes) {
				if (x.key >= y.key) continue;
				expect([
					x.key,
					y.key,
					cardsOverlap(
						p.get(x.key) as never,
						p.get(y.key) as never,
						x.size ?? CARD.side,
						y.size ?? CARD.side,
					),
				]).toEqual([x.key, y.key, false]);
			}
	});

	it("clumps organisations together below density 1 and spreads them above it", () => {
		// Two hubs of 10 spokes each, joined: space per card is what the dial changes.
		const hubs = ["h0", "h1"];
		const net = [
			...hubs.map((key) => ({ group: 1, key, links: 11 })),
			...Array.from({ length: 20 }, (_, i) => ({
				group: 1,
				key: `s${i}`,
				links: 1,
			})),
		];
		const links = [
			{ a: "h0", b: "h1" },
			...Array.from({ length: 20 }, (_, i) => ({ a: hubs[i % 2], b: `s${i}` })),
		];
		const area = (density: number) => {
			const p = [...layoutNetwork(net, links, 1, density).values()];
			const span = (axis: "x" | "y") =>
				Math.max(...p.map((q) => q[axis])) - Math.min(...p.map((q) => q[axis]));
			return span("x") * span("y");
		};
		expect(area(1 / 4)).toBeLessThan(area(1));
		expect(area(1)).toBeLessThan(area(16));
	});

	it("draws a heavier link shorter", () => {
		// One hub, two spokes: the spoke with 20 shared emails sits closer than the one with 1.
		const star = [
			{ group: 1, key: "hub", links: 6 },
			...["near", "far", "x1", "x2", "x3", "x4"].map((key) => ({
				group: 1,
				key,
				links: 1,
			})),
		];
		const p = layoutNetwork(star, [
			{ a: "hub", b: "near", weight: 20 },
			{ a: "hub", b: "far", weight: 1 },
			...["x1", "x2", "x3", "x4"].map((b) => ({ a: "hub", b })),
		]);
		const dist = (key: string) =>
			Math.hypot(
				(p.get(key)?.x ?? 0) - (p.get("hub")?.x ?? 0),
				(p.get(key)?.y ?? 0) - (p.get("hub")?.y ?? 0),
			);
		expect(dist("near")).toBeLessThan(dist("far"));
	});

	it("sizes cards from momentum: the base with none, up to the most for the busiest", () => {
		expect(cardSide(0, 0)).toBe(CARD.side);
		expect(cardSide(0, 10)).toBe(CARD.side);
		expect(cardSide(10, 10)).toBeCloseTo(CARD.side * CARD.maxScale);
		expect(cardSide(2.5, 10)).toBeGreaterThan(CARD.side);
	});
});
