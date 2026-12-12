import { describe, expect, it } from "vitest";
import type { LaidOut, LaidOutNode } from "../types";
import { arrangeMatches } from "./arrange";
import { CARD_BOXES } from "./compute";

function laidOut(n: number): LaidOut {
	const nodes = new Map<string, LaidOutNode>();
	for (let i = 0; i < n; i++) {
		nodes.set(`p${i}`, {
			id: `p${i}`,
			shown: true,
			type: "popcorn",
			x: i * 1000,
			y: (i % 3) * 700,
		});
	}
	return {
		bounds: { maxX: 1, maxY: 1, minX: 0, minY: 0 },
		guides: [],
		nodes,
		showEdges: true,
	};
}

describe("arrangeMatches", () => {
	it("lays the matches out in a grid without overlaps and hides the rest", () => {
		const out = arrangeMatches(
			laidOut(10),
			new Set(["p1", "p2", "p3", "p4", "p5"]),
			CARD_BOXES,
			16 / 9,
		);
		const shown = [...out.nodes.values()].filter((n) => n.shown);
		expect(shown.map((n) => n.id).sort()).toEqual([
			"p1",
			"p2",
			"p3",
			"p4",
			"p5",
		]);
		const { w, h } = CARD_BOXES.popcorn;
		for (const a of shown) {
			for (const b of shown) {
				if (a === b) continue;
				expect(Math.abs(a.x - b.x) >= w || Math.abs(a.y - b.y) >= h).toBe(true);
			}
		}
		expect(out.showEdges).toBe(false);
		expect(out.guides).toEqual([]);
	});

	it("returns the layout unchanged when nothing matches", () => {
		const base = laidOut(3);
		expect(arrangeMatches(base, new Set(["nope"]), CARD_BOXES, 1)).toBe(base);
	});

	it("puts a conversation's card above its Popcorns and the other conversations' Popcorns beside", () => {
		const nodes = new Map<string, LaidOutNode>();
		const add = (id: string, type: LaidOutNode["type"]) =>
			nodes.set(id, { id, shown: true, type, x: 0, y: 0 });
		add("c1", "conversation");
		for (const id of ["a1", "a2", "a3", "a4", "b1"]) add(id, "popcorn");
		const out = arrangeMatches(
			{
				bounds: { maxX: 0, maxY: 0, minX: 0, minY: 0 },
				guides: [],
				nodes,
				showEdges: true,
			},
			new Set(["c1", "a1", "a2", "a3", "a4", "b1"]),
			CARD_BOXES,
			16 / 9,
			(id) => (id.startsWith("a") ? "c1" : "c2"),
		);
		const at = (id: string) => out.nodes.get(id) as LaidOutNode;
		const conv = CARD_BOXES.conversation;
		const pop = CARD_BOXES.popcorn;
		// The conversation's Popcorns sit under its card, in its column span.
		for (const id of ["a1", "a2", "a3", "a4"]) {
			expect(at(id).y).toBeGreaterThan(at("c1").y + conv.h / 2);
			expect(at(id).x - pop.w / 2).toBeGreaterThanOrEqual(
				at("c1").x - conv.w / 2,
			);
		}
		// The other conversation's Popcorn is a group of its own, apart from the first.
		const groupRight = Math.max(
			...["a1", "a2", "a3", "a4"].map((id) => at(id).x + pop.w / 2),
		);
		const groupBottom = Math.max(
			...["a1", "a2", "a3", "a4"].map((id) => at(id).y + pop.h / 2),
		);
		expect(
			at("b1").x - pop.w / 2 > groupRight ||
				at("b1").y - pop.h / 2 > groupBottom,
		).toBe(true);
	});
});
