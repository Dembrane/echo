import { describe, expect, it } from "vitest";
import { CARD_BOXES } from "../layout/compute";
import {
	collectSpotlightIds,
	displaceNeighbours,
	quantiseSpotlightScale,
	type SpotlightNodeInput,
	spotlightContentTier,
	spotlightPlacements,
} from "./spotlight";

describe("collectSpotlightIds", () => {
	it("includes spotlightIds plus focusIds only when focusIds has 6 or fewer entries", () => {
		expect(
			collectSpotlightIds({
				focusIds: new Set(["p1", "p2", "p3"]),
				spotlightIds: ["p2"],
			}),
		).toEqual(["p1", "p2", "p3"]);

		expect(
			collectSpotlightIds({
				focusIds: new Set(["p1", "p2", "p3", "p4", "p5", "p6", "p7"]),
				spotlightIds: ["p9"],
			}),
		).toEqual(["p9"]);
	});
});

describe("quantiseSpotlightScale and spotlightContentTier", () => {
	it("returns 1 at readable zoom or detail tier and quantises to 0.1 steps up to 2.6", () => {
		expect(quantiseSpotlightScale(1.2, "phrase")).toBe(1);
		expect(quantiseSpotlightScale(1.6, "detail")).toBe(1);
		expect(quantiseSpotlightScale(0.2, "icon")).toBe(2.6);
		expect(quantiseSpotlightScale(0.5, "icon")).toBe(2);
		expect(quantiseSpotlightScale(0.8, "phrase")).toBe(1.3);

		expect(spotlightContentTier(0.4, "icon", 2.5)).toBe("phrase");
		expect(spotlightContentTier(0.8, "phrase", 2.0)).toBe("detail");
		expect(spotlightContentTier(0.4, "icon", 1)).toBe("icon");
	});
});

describe("spotlightPlacements", () => {
	it("separates clustered enlarged cards with zero card overlaps and zero covered anchors", () => {
		const nodes = new Map<string, SpotlightNodeInput>([
			["p1", { shown: true, type: "popcorn", x: 0, y: 0 }],
			["p2", { shown: true, type: "popcorn", x: 20, y: 10 }],
			["p3", { shown: true, type: "popcorn", x: 40, y: -15 }],
			["p4", { shown: true, type: "popcorn", x: -25, y: 20 }],
			["p5", { shown: true, type: "popcorn", x: 10, y: 35 }],
			["p6", { shown: true, type: "conversation", x: -10, y: -25 }],
		]);
		const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
		const scale = 2.2;
		const placed = spotlightPlacements(nodes, ids, CARD_BOXES, scale);

		expect(placed.size).toBe(6);

		const entries = [...placed.entries()].map(([id, p]) => {
			const n = nodes.get(id);
			if (!n) throw new Error(`Missing node ${id}`);
			const box =
				n.type === "popcorn" ? CARD_BOXES.popcorn : CARD_BOXES.conversation;
			return {
				ax: n.x,
				ay: n.y,
				h: box.h * p.scale,
				id,
				w: box.w * p.scale,
				x: p.x,
				y: p.y,
			};
		});

		// No two enlarged cards overlap.
		for (let i = 0; i < entries.length; i++) {
			for (let j = i + 1; j < entries.length; j++) {
				const a = entries[i];
				const b = entries[j];
				const overlapX = Math.abs(a.x - b.x) < (a.w + b.w) * 0.5;
				const overlapY = Math.abs(a.y - b.y) < (a.h + b.h) * 0.5;
				expect(overlapX && overlapY).toBe(false);
			}
		}

		// No enlarged card sits on another spotlit card's anchor.
		for (let i = 0; i < entries.length; i++) {
			const a = entries[i];
			for (let j = 0; j < entries.length; j++) {
				if (i === j) continue;
				const other = entries[j];
				const coversAnchor =
					Math.abs(a.x - other.ax) < a.w * 0.5 &&
					Math.abs(a.y - other.ay) < a.h * 0.5;
				expect(coversAnchor).toBe(false);
			}
		}
	});

	it("is deterministic regardless of input id order and skips hidden nodes", () => {
		const nodes = new Map<string, SpotlightNodeInput>([
			["a", { shown: true, type: "popcorn", x: 0, y: 0 }],
			["b", { shown: true, type: "popcorn", x: 0, y: 0 }],
			["c", { shown: false, type: "popcorn", x: 5, y: 5 }],
		]);

		const first = spotlightPlacements(nodes, ["b", "a", "c"], CARD_BOXES, 2.0);
		const second = spotlightPlacements(nodes, ["a", "b", "c"], CARD_BOXES, 2.0);

		expect(first.has("c")).toBe(false);
		expect([...first.entries()]).toEqual([...second.entries()]);
	});
});

describe("displaceNeighbours", () => {
	it("moves cards off an enlarged card and leaves far cards alone", () => {
		const nodes = new Map([
			["s", { type: "popcorn" as const, x: 0, y: 0 }],
			["near", { type: "popcorn" as const, x: 120, y: 0 }],
			["far", { type: "popcorn" as const, x: 5000, y: 5000 }],
		]);
		const grown = new Map([["s", { scale: 2.4, x: 0, y: 0 }]]);
		const moved = displaceNeighbours(nodes, grown, CARD_BOXES);
		expect(moved.has("far")).toBe(false);
		const near = moved.get("near");
		expect(near).toBeDefined();
		const { w, h } = CARD_BOXES.popcorn;
		const clear =
			Math.abs((near?.x ?? 0) - 0) >= (w * 2.4 + w) / 2 ||
			Math.abs((near?.y ?? 0) - 0) >= (h * 2.4 + h) / 2;
		expect(clear).toBe(true);
	});
});
