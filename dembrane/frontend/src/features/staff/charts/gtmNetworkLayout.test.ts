import { describe, expect, it } from "vitest";
import { layoutNetwork, nodeRadius } from "./gtmNetworkLayout";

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

	it("keeps nodes apart and separate groups from overlapping", () => {
		const p = layoutNetwork(nodes, edges);
		for (const x of nodes)
			for (const y of nodes) {
				if (x.key >= y.key) continue;
				const d = Math.hypot(
					(p.get(x.key)?.x ?? 0) - (p.get(y.key)?.x ?? 0),
					(p.get(x.key)?.y ?? 0) - (p.get(y.key)?.y ?? 0),
				);
				expect(d).toBeGreaterThan(
					nodeRadius(x.links) + nodeRadius(y.links) - 1,
				);
			}
	});
});
