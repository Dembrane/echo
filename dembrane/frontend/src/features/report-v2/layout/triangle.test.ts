import { describe, expect, it } from "vitest";
import {
	TRIANGLE_POSITIONS,
	type TriangleMeasure,
	type TrianglePosition,
} from "../contract/contract.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import { buildIndex } from "../model/index";
import { CARD_BOXES } from "./compute";
import { boxesOverlap } from "./mst";
import { computeTriangle } from "./triangle";

describe("computeTriangle", () => {
	it("places all seven positions with zero overlaps, null nodes below the horizon, exact pole offsets, and one triangle guide", () => {
		const index = buildIndex(tinyArtifact);
		const posMap: Record<string, TrianglePosition | null> = {};
		tinyArtifact.popcorns.forEach((p, i) => {
			posMap[p.id] =
				i < TRIANGLE_POSITIONS.length ? TRIANGLE_POSITIONS[i] : null;
		});
		tinyArtifact.conversations.forEach((c, i) => {
			posMap[c.id] = i === 0 ? "a" : i === 1 ? "b" : null;
		});

		const measure: TriangleMeasure = {
			horizon: "Not on the triangle",
			id: "m3",
			poles: ["Speed", "Safety", "Cost"],
			positions: posMap,
			type: "triangle",
		};

		const { positions, guides } = computeTriangle(
			index,
			measure,
			"popcorns",
			CARD_BOXES,
		);

		const triGuides = guides.filter((g) => g.type === "triangle");
		expect(triGuides.length).toBe(1);
		const [va, vb, vc] = triGuides[0].vertices;

		const poles = guides.filter((g) => g.type === "pole");
		expect(poles.length).toBe(3);
		// Each pole is centred on its corner and anchored past that corner's cards: above the
		// top corner, below the bottom ones (the label hangs off the anchor in screen space).
		expect(poles.map((p) => p.type === "pole" && [p.label, p.align])).toEqual([
			["Speed", "center"],
			["Safety", "center"],
			["Cost", "center"],
		]);
		const [pa, pb, pc] = poles;
		if (pa.type !== "pole" || pb.type !== "pole" || pc.type !== "pole") return;
		expect([pa.x, pb.x, pc.x]).toEqual([va.x, vb.x, vc.x]);
		expect(pa.y).toBeLessThanOrEqual(va.y);
		expect(pb.y).toBeGreaterThanOrEqual(vb.y);
		expect(pc.y).toBe(pb.y);
		const box = CARD_BOXES.popcorn;
		for (const pt of positions.values()) {
			if (pt.below) continue;
			if (Math.abs(pt.x - pa.x) <= box.w / 2) {
				expect(pt.y - box.h / 2).toBeGreaterThanOrEqual(pa.y);
			}
			for (const p of [pb, pc]) {
				if (Math.abs(pt.x - p.x) <= box.w / 2) {
					expect(pt.y + box.h / 2).toBeLessThanOrEqual(p.y);
				}
			}
		}

		const horizon = guides.find((g) => g.type === "horizon");
		expect(horizon).toBeDefined();

		// Null Popcorn sits below the horizon with below = true; placed Popcorns have below = false.
		const nullPop = tinyArtifact.popcorns[7];
		const nullPt = positions.get(nullPop.id);
		expect(nullPt?.below).toBe(true);
		if (horizon && horizon.type === "horizon" && nullPt) {
			expect(nullPt.y).toBeGreaterThan(horizon.y1);
		}

		const placedPts = tinyArtifact.popcorns
			.slice(0, 7)
			.map((p) => positions.get(p.id));
		for (const pt of placedPts) {
			expect(pt?.below).toBe(false);
		}

		// No two Popcorns overlap.
		const all = [...positions.values()];
		for (let i = 0; i < all.length; i++) {
			for (let j = i + 1; j < all.length; j++) {
				expect(
					boxesOverlap(all[i], CARD_BOXES.popcorn, all[j], CARD_BOXES.popcorn),
				).toBe(false);
			}
		}
	});

	it("grows the triangle side when crowded clusters would otherwise overlap", () => {
		const clone = structuredClone(tinyArtifact);
		const basePop = clone.popcorns[0];
		// Create 42 popcorns distributed densely across all 7 positions.
		clone.popcorns = Array.from({ length: 42 }, (_, i) => ({
			...basePop,
			code: `01.${i + 1}`,
			id: `tri-pop-${String(i).padStart(4, "0")}`,
		}));
		const positionsMap: Record<string, TrianglePosition | null> = {};
		clone.popcorns.forEach((p, i) => {
			positionsMap[p.id] = TRIANGLE_POSITIONS[i % TRIANGLE_POSITIONS.length];
		});
		const measure: TriangleMeasure = {
			horizon: "Off",
			id: "m3",
			poles: ["A", "B", "C"],
			positions: positionsMap,
			type: "triangle",
		};

		const { positions } = computeTriangle(
			buildIndex(clone),
			measure,
			"popcorns",
			CARD_BOXES,
		);
		const pts = [...positions.values()];
		for (let i = 0; i < pts.length; i++) {
			for (let j = i + 1; j < pts.length; j++) {
				expect(
					boxesOverlap(pts[i], CARD_BOXES.popcorn, pts[j], CARD_BOXES.popcorn),
				).toBe(false);
			}
		}
	});
});
