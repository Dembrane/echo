import { describe, expect, it } from "vitest";
import type {
	ReportV2Artifact,
	TrianglePosition,
	ViewSpec,
} from "../contract/contract.gen";
import { multiArtifact } from "../contract/multi.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import { buildIndex, viewModes } from "../model/index";
import type { AnyArtifact } from "../types";
import { bucketColumns } from "./axis";
import { estimateColumnHeaderH, estimateWrappedLines } from "./columns";
import { CARD_BOXES, computeLayouts } from "./compute";
import { boxesOverlap, resolveMixedOverlaps } from "./mst";

const optionalFixtures = import.meta.glob<Record<string, unknown>>(
	["../contract/front-door.gen.ts", "../contract/large.gen.ts"],
	{ eager: true },
);

function findOptionalArtifact(
	needle: "front-door" | "large",
): AnyArtifact | null {
	for (const [path, mod] of Object.entries(optionalFixtures)) {
		if (!path.includes(needle)) continue;
		for (const [key, value] of Object.entries(mod)) {
			if (
				key.endsWith("Artifact") &&
				!key.endsWith("PublicArtifact") &&
				value &&
				typeof value === "object" &&
				"views" in value &&
				"popcorns" in value
			) {
				return value as AnyArtifact;
			}
		}
	}
	return null;
}

const frontDoorArtifact = findOptionalArtifact("front-door");
const largeArtifact = findOptionalArtifact("large");

/** Builds a rich v2.1 test artifact from tinyArtifact with matrix, triangle, timeline and 2D score views. */
function makeKitchenSinkArtifact(): ReportV2Artifact {
	const clone: ReportV2Artifact = structuredClone(tinyArtifact);

	// Second scale measure for 2D tension.
	const m2Scores: Record<string, number | null> = {};
	clone.popcorns.forEach((p, i) => {
		m2Scores[p.id] = i < clone.popcorns.length - 2 ? ((i % 3) - 1) * 0.5 : null;
	});
	clone.conversations.forEach((c, i) => {
		m2Scores[c.id] = i === 0 ? -0.5 : i === 1 ? 0.5 : null;
	});

	// Triangle measure covering all 7 positions plus nulls.
	const triPositions: Record<string, TrianglePosition | null> = {
		"tiny-conv-01": "a",
		"tiny-conv-02": "bc",
		"tiny-conv-03": null,
		"tiny-pop-101": "a",
		"tiny-pop-102": "b",
		"tiny-pop-103": "c",
		"tiny-pop-201": "ab",
		"tiny-pop-202": "ac",
		"tiny-pop-203": null,
		"tiny-pop-301": "bc",
		"tiny-pop-302": "abc",
	};

	clone.measures.push(
		{
			horizon: "Off the second axis",
			id: "m2",
			left: "Local",
			right: "City-wide",
			scores: m2Scores,
			type: "scale",
		},
		{
			horizon: "Outside the triangle",
			id: "m3",
			poles: ["Speed", "Safety", "Cost"],
			positions: triPositions,
			type: "triangle",
		},
	);

	const extraViews: ViewSpec[] = [
		{
			entityModes: ["popcorns", "conversations", "both"],
			id: "tension_2d",
			origin: "explored",
			title: "Two tensions",
			type: "grid",
			x: { kind: "score", measureId: "m1" },
			y: { kind: "score", measureId: "m2" },
		},
		{
			entityModes: ["popcorns", "conversations", "both"],
			id: "matrix_tk",
			origin: "explored",
			title: "Themes by kind",
			type: "grid",
			x: { by: "theme", kind: "group" },
			y: { by: "kind", kind: "group" },
		},
		{
			entityModes: ["popcorns", "conversations", "both"],
			id: "timeline",
			origin: "explored",
			title: "By day",
			type: "grid",
			x: {
				bin: "day",
				bins: [
					{ conversationIds: ["tiny-conv-02"], key: "2026-11-18" },
					{ conversationIds: ["tiny-conv-01"], key: "2026-11-19" },
					{ conversationIds: ["tiny-conv-03"], key: "2026-11-20" },
				],
				kind: "time",
			},
		},
		{
			entityModes: ["popcorns", "conversations", "both"],
			id: "tri_view",
			measureId: "m3",
			origin: "explored",
			title: "Three poles",
			type: "triangle",
		},
	];

	clone.views.push(...extraViews);
	return clone;
}

function assertAllViewsValid(name: string, artifact: AnyArtifact): void {
	const idx = buildIndex(artifact);
	const layouts = computeLayouts(idx, CARD_BOXES);

	for (const view of artifact.views) {
		const entry = layouts.get(view.id);
		expect(entry, `${name}:${view.id}`).toBeDefined();
		if (!entry) continue;

		const offered = viewModes(view);
		expect(Object.keys(entry).sort(), `${name}:${view.id} modes`).toEqual(
			[...offered].sort(),
		);

		for (const mode of offered) {
			const laid = entry[mode];
			expect(laid, `${name}:${view.id}:${mode}`).toBeDefined();
			if (!laid) continue;

			expect(laid.showEdges, `${name}:${view.id} showEdges`).toBe(
				view.type === "tree",
			);

			// Every node of both types has a finite position.
			expect(laid.nodes.size).toBe(idx.popcorns.size + idx.conversations.size);
			for (const node of laid.nodes.values()) {
				expect(Number.isFinite(node.x)).toBe(true);
				expect(Number.isFinite(node.y)).toBe(true);
			}

			// No two shown cards overlap.
			const shown = [...laid.nodes.values()].filter((n) => n.shown);
			if (mode === "both") {
				expect(shown.length).toBe(idx.popcorns.size + idx.conversations.size);
			}
			for (let i = 0; i < shown.length; i++) {
				for (let j = i + 1; j < shown.length; j++) {
					const a = shown[i];
					const b = shown[j];
					const boxA =
						a.type === "popcorn" ? CARD_BOXES.popcorn : CARD_BOXES.conversation;
					const boxB =
						b.type === "popcorn" ? CARD_BOXES.popcorn : CARD_BOXES.conversation;
					expect(
						boxesOverlap(a, boxA, b, boxB),
						`${name} ${view.id} (${mode}): ${a.id} overlaps ${b.id}`,
					).toBe(false);
				}
			}

			// Bounds cover every shown card.
			for (const node of shown) {
				const box =
					node.type === "popcorn"
						? CARD_BOXES.popcorn
						: CARD_BOXES.conversation;
				expect(node.x - box.w / 2).toBeGreaterThanOrEqual(
					laid.bounds.minX - 1e-6,
				);
				expect(node.x + box.w / 2).toBeLessThanOrEqual(laid.bounds.maxX + 1e-6);
				expect(node.y - box.h / 2).toBeGreaterThanOrEqual(
					laid.bounds.minY - 1e-6,
				);
				expect(node.y + box.h / 2).toBeLessThanOrEqual(laid.bounds.maxY + 1e-6);
			}

			// No header or column/frame header overlaps a shown card.
			for (const g of laid.guides) {
				if (g.type === "column" || g.type === "frame") {
					expect(g.headerH).toBeGreaterThan(0);
					expect(g.headerH).toBeLessThan(g.h);
					for (const node of shown) {
						const box =
							node.type === "popcorn"
								? CARD_BOXES.popcorn
								: CARD_BOXES.conversation;
						const insideX = node.x >= g.x && node.x <= g.x + g.w;
						const insideY = node.y >= g.y && node.y <= g.y + g.h;
						if (insideX && insideY) {
							expect(node.y - box.h / 2).toBeGreaterThanOrEqual(
								g.y + g.headerH - 1e-6,
							);
						}
					}
				} else if (g.type === "header") {
					for (const node of shown) {
						const box =
							node.type === "popcorn"
								? CARD_BOXES.popcorn
								: CARD_BOXES.conversation;
						const overlapX =
							node.x - box.w / 2 < g.x + g.w && node.x + box.w / 2 > g.x;
						const overlapY =
							node.y - box.h / 2 < g.y + g.h && node.y + box.h / 2 > g.y;
						expect(
							overlapX && overlapY,
							`${name} ${view.id} (${mode}): header overlaps ${node.id}`,
						).toBe(false);
					}
				}
			}
		}
	}
}

describe("computeLayouts", () => {
	it("places every shown card with zero overlaps across every view and offered mode on tiny and kitchen-sink artifacts", () => {
		assertAllViewsValid("tiny", tinyArtifact);
		assertAllViewsValid("kitchen-sink", makeKitchenSinkArtifact());
	});

	it.skipIf(!frontDoorArtifact)(
		"places every shown card with zero overlaps on front-door.gen.ts (skipped when Track 1 has not written it)",
		() => {
			if (!frontDoorArtifact) return;
			assertAllViewsValid("front-door", frontDoorArtifact);
		},
	);

	it.skipIf(!largeArtifact)(
		"places every shown card with zero overlaps on large.gen.ts (skipped when Track 1 has not written it)",
		() => {
			if (!largeArtifact) return;
			assertAllViewsValid("large", largeArtifact);
		},
	);

	it("lays out timeline columns strictly in bin order and uses one-card-wide columns above 12 bins", () => {
		const sink = makeKitchenSinkArtifact();
		const idx = buildIndex(sink);
		const laid = computeLayouts(idx, CARD_BOXES).get("timeline")?.popcorns;
		expect(laid).toBeDefined();
		if (!laid) return;

		const colGuides = laid.guides.filter((g) => g.type === "column");
		expect(colGuides.map((g) => g.timeKey)).toEqual([
			"2026-11-18",
			"2026-11-19",
			"2026-11-20",
		]);
		for (let i = 1; i < colGuides.length; i++) {
			expect(colGuides[i].x).toBeGreaterThan(colGuides[i - 1].x);
		}

		// More than 12 bins: columns are one card wide (all cards in a column share one x).
		const manyBinsArtifact: ReportV2Artifact = structuredClone(tinyArtifact);
		const bins = Array.from({ length: 13 }, (_, i) => ({
			conversationIds: [
				manyBinsArtifact.conversations[
					i % manyBinsArtifact.conversations.length
				].id,
			],
			key: `2026-11-${String(i + 1).padStart(2, "0")}`,
		}));
		manyBinsArtifact.views.push({
			entityModes: ["popcorns"],
			id: "timeline_many",
			origin: "explored",
			title: "13 days",
			type: "grid",
			x: { bin: "day", bins, kind: "time" },
		});
		const manyLaid = computeLayouts(
			buildIndex(manyBinsArtifact),
			CARD_BOXES,
		).get("timeline_many")?.popcorns;
		expect(manyLaid).toBeDefined();
		if (!manyLaid) return;

		const firstBinCols = manyLaid.guides.filter((g) => g.type === "column");
		expect(firstBinCols.length).toBe(13);
		// Every bin with multiple Popcorns stacks them in a single column (one distinct x).
		const firstBin = firstBinCols[0];
		const insideFirst = [...manyLaid.nodes.values()].filter(
			(n) => n.shown && n.x >= firstBin.x && n.x <= firstBin.x + firstBin.w,
		);
		expect(insideFirst.length).toBeGreaterThan(1);
		expect(new Set(insideFirst.map((n) => Math.round(n.x))).size).toBe(1);
	});

	it("lets view.coords override computed positions verbatim", () => {
		const clone: ReportV2Artifact = structuredClone(tinyArtifact);
		const p1 = clone.popcorns[0];
		const mstView = clone.views.find((v) => v.id === "mst");
		expect(mstView).toBeDefined();
		if (mstView) {
			mstView.coords = {
				[p1.id]: { x: 999, y: -888 },
			};
		}

		const mst = computeLayouts(buildIndex(clone)).get("mst")?.popcorns;
		expect(mst?.nodes.get(p1.id)?.x).toBe(999);
		expect(mst?.nodes.get(p1.id)?.y).toBe(-888);
	});

	it("places hidden nodes at their morph anchors and only lays out modes in view.entityModes", () => {
		const idx = buildIndex(tinyArtifact);
		const layouts = computeLayouts(idx);

		const mstConvs = layouts.get("mst")?.conversations;
		expect(mstConvs).toBeDefined();
		for (const pop of idx.popcorns.values()) {
			const pn = mstConvs?.nodes.get(pop.id);
			const cn = mstConvs?.nodes.get(pop.conversationId);
			expect(pn?.shown).toBe(false);
			expect(cn?.shown).toBe(true);
			expect(pn?.x).toBe(cn?.x);
			expect(pn?.y).toBe(cn?.y);
		}

		const kindsEntry = layouts.get("kinds");
		expect(kindsEntry?.popcorns).toBeDefined();
		expect(kindsEntry?.conversations).toBeUndefined();
		expect(kindsEntry?.both).toBeUndefined();
	});

	it("places null tension scores below a dashed horizon in 1D and 2D (when either score is null)", () => {
		const sink = makeKitchenSinkArtifact();
		const layouts = computeLayouts(buildIndex(sink));

		const laid1d = layouts.get("tension_1d")?.popcorns;
		expect(laid1d?.nodes.get("tiny-pop-203")?.below).toBe(true);
		expect(laid1d?.guides.some((g) => g.type === "horizon")).toBe(true);

		const laid2d = layouts.get("tension_2d")?.popcorns;
		expect(laid2d?.guides.some((g) => g.type === "horizon")).toBe(true);
		expect(laid2d?.guides.filter((g) => g.type === "axis").length).toBe(2);
		expect(laid2d?.guides.filter((g) => g.type === "pole").length).toBe(4);
		// tiny-pop-203 has null in m1; tiny-pop-301 and tiny-pop-302 have null in m2.
		expect(laid2d?.nodes.get("tiny-pop-203")?.below).toBe(true);
		expect(laid2d?.nodes.get("tiny-pop-301")?.below).toBe(true);
		expect(laid2d?.nodes.get("tiny-pop-302")?.below).toBe(true);
	});

	it("places Popcorns in none of the themes below a horizon under the theme columns", () => {
		const artifact = {
			...tinyArtifact,
			popcorns: tinyArtifact.popcorns.map((p, i) =>
				i === 0 ? { ...p, themeId: null } : p,
			),
		};
		const none = artifact.popcorns[0]?.id ?? "";
		for (const mode of ["popcorns", "both"] as const) {
			const laid = computeLayouts(buildIndex(artifact)).get("themes")?.[mode];
			const horizon = laid?.guides.find((g) => g.type === "horizon");
			expect(horizon, mode).toBeDefined();
			if (horizon?.type !== "horizon") continue;
			expect(laid?.nodes.get(none)?.below).toBe(true);
			expect(laid?.nodes.get(none)?.y).toBeGreaterThan(horizon.y1);
			for (const p of artifact.popcorns.slice(1)) {
				expect(laid?.nodes.get(p.id)?.below).toBe(false);
				expect(laid?.nodes.get(p.id)?.y).toBeLessThan(horizon.y1);
			}
		}
	});

	it("is deterministic across repeated calls", () => {
		const idx = buildIndex(makeKitchenSinkArtifact());
		const a = computeLayouts(idx);
		const b = computeLayouts(idx);

		for (const view of idx.views) {
			for (const mode of viewModes(view)) {
				const na = a.get(view.id)?.[mode]?.nodes;
				const nb = b.get(view.id)?.[mode]?.nodes;
				expect(na?.size).toBe(nb?.size);
				for (const [nodeId, ptA] of na ?? []) {
					expect(ptA).toEqual(nb?.get(nodeId));
				}
			}
		}
	});
});

describe("room in the map layouts", () => {
	// Whether the segment from a to b passes through the card's rectangle.
	function crosses(
		a: { x: number; y: number },
		b: { x: number; y: number },
		c: { x: number; y: number },
		w: number,
		h: number,
	): boolean {
		let t0 = 0;
		let t1 = 1;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const p = [-dx, dx, -dy, dy];
		const q = [
			a.x - (c.x - w / 2),
			c.x + w / 2 - a.x,
			a.y - (c.y - h / 2),
			c.y + h / 2 - a.y,
		];
		for (let i = 0; i < 4; i++) {
			if (p[i] === 0) {
				if (q[i] < 0) return false;
				continue;
			}
			const r = q[i] / p[i];
			if (p[i] < 0) {
				if (r > t1) return false;
				if (r > t0) t0 = r;
			} else {
				if (r < t0) return false;
				if (r < t1) t1 = r;
			}
		}
		return t1 - t0 > 1e-6;
	}

	it("runs no line of the map under a card it does not end at", () => {
		const artifacts = [findOptionalArtifact("large"), multiArtifact].filter(
			(a): a is AnyArtifact => a !== null,
		);
		for (const artifact of artifacts) {
			const index = buildIndex(artifact);
			const tree = computeLayouts(index).get("mst") ?? {};
			for (const [mode, laid] of Object.entries(tree)) {
				if (!laid) continue;
				const lines: Array<[string, string]> =
					mode === "popcorns"
						? index.popcornEdges.map((e) => [e.a, e.b])
						: mode === "conversations"
							? index.conversationEdges.map((e) => [e.a, e.b])
							: [
									...[...index.popcorns.values()].map(
										(p) => [p.id, p.conversationId] as [string, string],
									),
									...(mode === "projects"
										? [...index.projectMembers].flatMap(([pid, cids]) =>
												cids.map((c) => [c, pid] as [string, string]),
											)
										: []),
								];
				const cards = [...laid.nodes.values()].filter((n) => n.shown);
				const hits: string[] = [];
				for (const [a, b] of lines) {
					const pa = laid.nodes.get(a);
					const pb = laid.nodes.get(b);
					if (!pa?.shown || !pb?.shown) continue;
					for (const c of cards) {
						if (c.id === a || c.id === b) continue;
						const box =
							c.type === "popcorn"
								? CARD_BOXES.popcorn
								: CARD_BOXES.conversation;
						if (crosses(pa, pb, c, box.w, box.h))
							hits.push(`${mode}: ${a}-${b} over ${c.id}`);
					}
				}
				expect(hits).toEqual([]);
			}
		}
	});

	it("shapes the grid views to a landscape map instead of tall columns", () => {
		const artifact = findOptionalArtifact("large");
		if (!artifact) return;
		const layouts = computeLayouts(buildIndex(artifact));
		for (const view of artifact.views) {
			if (
				view.type !== "frames" &&
				!(view.type === "grid" && view.x.kind === "group" && !view.y)
			)
				continue;
			const laid = layouts.get(view.id)?.popcorns;
			if (!laid) continue;
			const { maxX, maxY, minX, minY } = laid.bounds;
			expect((maxX - minX) / (maxY - minY)).toBeGreaterThan(0.7);
		}
	});
});

describe("pure layout helpers", () => {
	it("resolveMixedOverlaps separates overlapping Popcorn and Conversation boxes", () => {
		const nodes = [
			{ id: "c1", x: 0, y: 0, ...CARD_BOXES.conversation },
			{ id: "p1", x: 0, y: 0, ...CARD_BOXES.popcorn },
			{ id: "p2", x: 10, y: 5, ...CARD_BOXES.popcorn },
			{ id: "c2", x: 20, y: -10, ...CARD_BOXES.conversation },
		];
		resolveMixedOverlaps(nodes);
		for (let i = 0; i < nodes.length; i++) {
			for (let j = i + 1; j < nodes.length; j++) {
				expect(boxesOverlap(nodes[i], nodes[i], nodes[j], nodes[j])).toBe(
					false,
				);
			}
		}
	});

	it("estimateWrappedLines and estimateColumnHeaderH grow with longer titles", () => {
		expect(estimateWrappedLines("Need", 400, 34, 3)).toBe(1);
		expect(
			estimateWrappedLines(
				"01 · Bus routes: hearing riders who never come to meetings",
				400,
				30,
				3,
			),
		).toBe(3);
		expect(
			estimateColumnHeaderH("Reaching people meetings and forms miss", 400),
		).toBeGreaterThan(estimateColumnHeaderH("Need", 400));
		expect(
			estimateColumnHeaderH(
				"01 · Bus routes: hearing riders who never come to meetings",
				424,
			),
		).toBeGreaterThan(estimateColumnHeaderH("01 · Short", 424));
		expect(bucketColumns(1)).toBe(1);
		expect(bucketColumns(4)).toBe(2);
		expect(bucketColumns(8)).toBe(3);
	});
});
