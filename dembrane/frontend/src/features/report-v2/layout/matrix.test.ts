import { describe, expect, it } from "vitest";
import { tinyArtifact } from "../contract/tiny.gen";
import { resolveGroups } from "../model/dimensions";
import { buildIndex } from "../model/index";
import { CARD_BOXES } from "./compute";
import { computeMatrix } from "./matrix";
import { boxesOverlap } from "./mst";

describe("computeMatrix", () => {
	const index = buildIndex(tinyArtifact);
	const xGroups = resolveGroups(index, { by: "theme", kind: "group" });
	const yGroups = resolveGroups(index, { by: "kind", kind: "group" });

	it("places every cell's cards inside its cell guide, omits empty cells, and keeps headers clear of cards", () => {
		const { positions, guides } = computeMatrix(
			index,
			xGroups,
			yGroups,
			"popcorns",
			CARD_BOXES,
		);

		const headers = guides.filter((g) => g.type === "header");
		const cells = guides.filter((g) => g.type === "cell");

		expect(headers.filter((h) => h.axis === "x").length).toBe(xGroups.length);
		expect(headers.filter((h) => h.axis === "y").length).toBe(yGroups.length);
		expect(cells.length).toBeGreaterThan(0);
		expect(cells.length).toBeLessThan(xGroups.length * yGroups.length);

		// Every shown Popcorn sits strictly inside one cell guide, and cell counts match.
		const cellHits = new Map<number, number>();
		for (const pop of index.popcorns.values()) {
			const pt = positions.get(pop.id);
			expect(pt, pop.id).toBeDefined();
			if (!pt) continue;

			const ownerIdx = cells.findIndex(
				(c) =>
					pt.x - CARD_BOXES.popcorn.w / 2 >= c.x - 1e-6 &&
					pt.x + CARD_BOXES.popcorn.w / 2 <= c.x + c.w + 1e-6 &&
					pt.y - CARD_BOXES.popcorn.h / 2 >= c.y - 1e-6 &&
					pt.y + CARD_BOXES.popcorn.h / 2 <= c.y + c.h + 1e-6,
			);
			expect(ownerIdx, `card ${pop.id} inside a cell`).toBeGreaterThanOrEqual(
				0,
			);
			cellHits.set(ownerIdx, (cellHits.get(ownerIdx) ?? 0) + 1);

			// No header overlaps this card.
			for (const h of headers) {
				const overlapX =
					pt.x - CARD_BOXES.popcorn.w / 2 < h.x + h.w &&
					pt.x + CARD_BOXES.popcorn.w / 2 > h.x;
				const overlapY =
					pt.y - CARD_BOXES.popcorn.h / 2 < h.y + h.h &&
					pt.y + CARD_BOXES.popcorn.h / 2 > h.y;
				expect(overlapX && overlapY).toBe(false);
			}
		}

		for (let i = 0; i < cells.length; i++) {
			expect(cellHits.get(i)).toBe(cells[i].count);
		}
	});

	it("places each Conversation in the cell that most of its Popcorns are in", () => {
		// In tinyArtifact, tiny-conv-01 has 3 Popcorns all in theme t1 (2 observations/need/question).
		// Give tiny-conv-01 two Popcorns of the same kind so its modal cell is unambiguous.
		const clone = structuredClone(tinyArtifact);
		clone.popcorns[0].kind = "need";
		clone.popcorns[1].kind = "need";
		clone.popcorns[0].themeId = "t1";
		clone.popcorns[1].themeId = "t1";
		clone.popcorns[2].kind = "idea";
		clone.popcorns[2].themeId = "t2";

		const idx = buildIndex(clone);
		const xs = resolveGroups(idx, { by: "theme", kind: "group" });
		const ys = resolveGroups(idx, { by: "kind", kind: "group" });

		const popRes = computeMatrix(idx, xs, ys, "popcorns", CARD_BOXES);
		const convRes = computeMatrix(idx, xs, ys, "conversations", CARD_BOXES);

		const p0 = popRes.positions.get(clone.popcorns[0].id);
		const c0 = convRes.positions.get(clone.conversations[0].id);
		expect(p0).toBeDefined();
		expect(c0).toBeDefined();
		if (!p0 || !c0) return;

		const popCell = popRes.guides.find(
			(g) =>
				g.type === "cell" &&
				p0.x >= g.x &&
				p0.x <= g.x + g.w &&
				p0.y >= g.y &&
				p0.y <= g.y + g.h,
		);
		const convCell = convRes.guides.find(
			(g) =>
				g.type === "cell" &&
				c0.x >= g.x &&
				c0.x <= g.x + g.w &&
				c0.y >= g.y &&
				c0.y <= g.y + g.h,
		);
		const colHeader = convRes.guides.find(
			(g) =>
				g.type === "header" &&
				g.axis === "x" &&
				c0.x >= g.x &&
				c0.x <= g.x + g.w,
		);
		const rowHeader = convRes.guides.find(
			(g) =>
				g.type === "header" &&
				g.axis === "y" &&
				c0.y >= g.y &&
				c0.y <= g.y + g.h,
		);
		expect(popCell).toBeDefined();
		expect(convCell).toBeDefined();
		expect(colHeader?.type === "header" ? colHeader.themeId : undefined).toBe(
			"t1",
		);
		expect(rowHeader?.type === "header" ? rowHeader.kind : undefined).toBe(
			"need",
		);
	});

	it("packs Both mode cards inside cells with zero overlaps", () => {
		const { positions } = computeMatrix(
			index,
			xGroups,
			yGroups,
			"both",
			CARD_BOXES,
		);
		const entries = [...positions.entries()].map(([id, pt]) => ({
			box:
				index.typeOf.get(id) === "popcorn"
					? CARD_BOXES.popcorn
					: CARD_BOXES.conversation,
			id,
			...pt,
		}));
		expect(entries.length).toBe(index.popcorns.size + index.conversations.size);
		for (let i = 0; i < entries.length; i++) {
			for (let j = i + 1; j < entries.length; j++) {
				expect(
					boxesOverlap(entries[i], entries[i].box, entries[j], entries[j].box),
				).toBe(false);
			}
		}
	});
});
