import { describe, expect, it } from "vitest";
import { cardsOverlap, layoutNetwork } from "./gtmNetworkLayout";

const nodes = [
	{ group: 1, key: "a", links: 3 },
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
					cardsOverlap(p.get(x.key) as never, p.get(y.key) as never),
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
});
