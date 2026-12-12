import { describe, expect, it } from "vitest";
import { tinyArtifact } from "../../contract/tiny.gen";
import { CARD_BOXES, computeLayouts } from "../../layout/compute";
import { buildIndex, viewModes } from "../../model/index";
import type { AnyArtifact, EngineLabels, Guide } from "../../types";
import {
	AXIS_GAP_PX,
	AXIS_LABEL_PX,
	axisLabelPlace,
	fitBounds,
} from "../camera";
import type { CanvasTokens } from "../tokens";
import { drawGuides, scaleHeaderFont, wrapLines } from "./guides";

const optionalFixtures = import.meta.glob<Record<string, unknown>>(
	"../../contract/front-door.gen.ts",
	{ eager: true },
);

function findFrontDoor(): AnyArtifact | null {
	for (const mod of Object.values(optionalFixtures)) {
		for (const [key, value] of Object.entries(mod)) {
			if (
				key === "frontDoorArtifact" &&
				value &&
				typeof value === "object" &&
				"views" in value
			) {
				return value as AnyArtifact;
			}
		}
	}
	return null;
}

const frontDoorArtifact = findFrontDoor();

interface DrawnText {
	text: string;
	x: number;
	y: number;
	font: string;
}

interface DrawnRect {
	kind: "fill" | "stroke";
	x: number;
	y: number;
	w: number;
	h: number;
	style: string;
}

function makeStubCtx() {
	const texts: DrawnText[] = [];
	const rects: DrawnRect[] = [];
	const dashes: number[][] = [];
	let currentDash: number[] = [];
	let strokes = 0;
	let measureCalls = 0;

	const ctx = {
		beginPath: () => {},
		closePath: () => {},
		fillRect: (x: number, y: number, w: number, h: number) => {
			rects.push({ h, kind: "fill", style: ctx.fillStyle, w, x, y });
		},
		fillStyle: "",
		fillText: (text: string, x: number, y: number) => {
			texts.push({ font: ctx.font, text, x, y });
		},
		font: "320 14px sans-serif",
		globalAlpha: 1,
		lineTo: () => {},
		lineWidth: 1,
		measureText: (text: string) => {
			measureCalls++;
			const match = ctx.font.match(/(\d+(?:\.\d+)?)px/);
			const px = match ? Number(match[1]) : 14;
			return { width: text.length * px * 0.54 };
		},
		moveTo: () => {},
		restore: () => {},
		save: () => {},
		scale: () => {},
		setLineDash: (d: number[]) => {
			currentDash = [...d];
			if (d.length > 0) dashes.push([...d]);
		},
		stroke: () => {
			strokes++;
		},
		strokeRect: (x: number, y: number, w: number, h: number) => {
			rects.push({ h, kind: "stroke", style: ctx.strokeStyle, w, x, y });
		},
		strokeStyle: "",
		textAlign: "left" as CanvasTextAlign,
		textBaseline: "top" as CanvasTextBaseline,
		translate: () => {},
	};

	return {
		ctx: ctx as unknown as CanvasRenderingContext2D,
		dashes,
		getCurrentDash: () => currentDash,
		getMeasureCalls: () => measureCalls,
		getStrokes: () => strokes,
		rects,
		texts,
	};
}

const STUB_TOKENS: CanvasTokens = {
	action: "blue",
	actionTint: "lightblue",
	background: "white",
	controlRule: "gray",
	fontFamily: "sans-serif",
	muted: "dimgray",
	quiet: "lightgray",
	surface: "snow",
	tags: {
		amber: "amber",
		blue: "blue",
		coral: "coral",
		cyan: "cyan",
		green: "green",
		lime: "lime",
		mauve: "mauve",
		neutral: "neutral",
	},
	text: "black",
};

function makeLabels(index: ReturnType<typeof buildIndex>): EngineLabels {
	return {
		counts: (p, c) =>
			`${p} ${p === 1 ? "Popcorn" : "Popcorns"} · ${c} ${c === 1 ? "conversation" : "conversations"}`,
		group: (key) => (key === "_small" ? "Smaller groups" : "Not placed"),
		kind: (k) => k[0].toUpperCase() + k.slice(1),
		notVerified: "Not verified",
		theme: (id) => index.themes.get(id)?.title ?? "",
		timeBin: (key) => `Bin ${key}`,
		untitledConversation: (code) => `Conversation ${code}`,
	};
}

describe("guides rendering", () => {
	it("wrapLines wraps by words up to maxLines without ellipsis when it fits, and caches results", () => {
		const stub = makeStubCtx();
		stub.ctx.font = "320 14px sans-serif";

		const first = wrapLines(
			stub.ctx,
			"Spoken formats that outgrow surveys",
			160,
			3,
		);
		expect(first.length).toBeGreaterThan(1);
		expect(first.length).toBeLessThanOrEqual(3);
		expect(first.join(" ")).toBe("Spoken formats that outgrow surveys");

		const callsAfterFirst = stub.getMeasureCalls();
		const second = wrapLines(
			stub.ctx,
			"Spoken formats that outgrow surveys",
			160,
			3,
		);
		expect(second).toEqual(first);
		expect(stub.getMeasureCalls()).toBe(callsAfterFirst);
	});

	it("scaleHeaderFont applies 14px floor only once zoomed in enough", () => {
		expect(scaleHeaderFont(30, 0.4)).toBe(12);
		expect(scaleHeaderFont(30, 0.5)).toBe(15);
		expect(scaleHeaderFont(24, 0.5)).toBe(14);
		expect(scaleHeaderFont(34, 2.0)).toBe(36);
	});

	it("draws theme and kind titles in their header, or beside their column when zoomed out, and frame titles in the frame, with zero ellipsis at fit zoom", () => {
		const targetArtifact = frontDoorArtifact ?? tinyArtifact;
		const idx = buildIndex(targetArtifact);
		const layouts = computeLayouts(idx, CARD_BOXES);
		const labels = makeLabels(idx);
		const stage = { h: 700, w: 940 };

		for (const viewId of ["themes", "kinds", "conversations"] as const) {
			const view = idx.viewById.get(viewId);
			if (!view) continue;
			for (const mode of viewModes(view)) {
				const laid = layouts.get(viewId)?.[mode];
				expect(laid, `${viewId}:${mode}`).toBeDefined();
				if (!laid) continue;
				const cam = fitBounds(laid.bounds, stage);
				const stub = makeStubCtx();

				drawGuides(stub.ctx, laid.guides, cam, stage, idx, labels, STUB_TOKENS);

				expect(stub.texts.length, `${viewId}:${mode}`).toBeGreaterThan(0);
				for (const t of stub.texts) {
					expect(
						t.text,
						`${viewId} (${mode}) header truncated: ${t.text}`,
					).not.toContain("...");
				}

				for (const t of stub.texts) {
					const owner = laid.guides.find((g) => {
						// The themes view's horizon names the Popcorns in none of the themes.
						if (g.type === "horizon") {
							return Math.abs(t.y - (g.y1 * cam.k + cam.y)) < 1;
						}
						if (g.type !== "column" && g.type !== "frame") return false;
						const sx = g.x * cam.k + cam.x;
						const sw = g.w * cam.k;
						const sy = g.y * cam.k + cam.y;
						const sh = g.headerH * cam.k;
						const axis = axisLabelPlace(g, laid.guides, cam);
						if (axis) {
							const r = axis.rect;
							return (
								t.x >= r.left - 1 &&
								t.x <= r.right + 1 &&
								t.y >= r.top - 1 &&
								t.y <= r.bottom + 1
							);
						}
						return t.x >= sx && t.x <= sx + sw && t.y >= sy && t.y <= sy + sh;
					});
					expect(
						owner,
						`${viewId} (${mode}): text "${t.text}" at (${t.x}, ${t.y}) outside header bounds`,
					).toBeDefined();
				}
			}
		}
	});

	it("draws axis titles at screen size outside the grid when zoomed out", () => {
		const idx = buildIndex(tinyArtifact);
		const labels = makeLabels(idx);
		const stage = { h: 700, w: 940 };
		const cam = { k: 0.1, x: 400, y: 300 };
		const row: Guide = {
			axis: "y",
			counts: { conversations: 1, popcorns: 1 },
			h: 600,
			label: "Row title",
			type: "header",
			w: 300,
			x: -300,
			y: 0,
		};
		const column: Guide = {
			axis: "x",
			counts: { conversations: 1, popcorns: 1 },
			h: 200,
			label: "Column title",
			type: "header",
			w: 1400,
			x: 0,
			y: -200,
		};
		const stub = makeStubCtx();
		drawGuides(stub.ctx, [row, column], cam, stage, idx, labels, STUB_TOKENS);
		const at = (text: string) => stub.texts.find((t) => t.text === text);
		// Row title: right-aligned just left of the grid, level with its row's top.
		expect(at("Row title")).toMatchObject({ x: 400 - AXIS_GAP_PX, y: 300 });
		expect(at("Row title")?.font).toContain(`${AXIS_LABEL_PX}px`);
		// Column title: on the line above the grid, at the column's left.
		expect(at("Column title")).toMatchObject({ x: 402, y: 300 - AXIS_GAP_PX });
		expect(at("Column title")?.font).toContain(`${AXIS_LABEL_PX}px`);
	});

	it("draws bucket, header, cell, and triangle guides cleanly on a mocked context", () => {
		const idx = buildIndex(tinyArtifact);
		const labels = makeLabels(idx);
		const cam = { k: 0.5, x: 470, y: 350 };
		const stage = { h: 700, w: 940 };

		// Bucket guide: the group box, a 1 px controlRule rectangle and no fill.
		const bucketStub = makeStubCtx();
		const bucket: Guide = { h: 300, type: "bucket", w: 400, x: -200, y: -336 };
		drawGuides(bucketStub.ctx, [bucket], cam, stage, idx, labels, STUB_TOKENS);
		expect(bucketStub.rects.find((r) => r.kind === "stroke")?.style).toBe(
			STUB_TOKENS.controlRule,
		);
		expect(bucketStub.rects.filter((r) => r.kind === "fill")).toEqual([]);

		// Header guide (with themeId): tint bar + the title only, no counts.
		const headerStub = makeStubCtx();
		const header: Guide = {
			axis: "x",
			counts: { conversations: 2, popcorns: 4 },
			h: 160,
			label: null,
			themeId: "t1",
			type: "header",
			w: 360,
			x: -180,
			y: -200,
		};
		drawGuides(headerStub.ctx, [header], cam, stage, idx, labels, STUB_TOKENS);
		expect(headerStub.rects.some((r) => r.kind === "fill")).toBe(true);
		expect(headerStub.texts.length).toBeGreaterThanOrEqual(1);
		expect(
			headerStub.texts.some((t) => /Popcorn|conversation/.test(t.text)),
		).toBe(false);

		// Cell guide: 1 px controlRule outline, NO fill.
		const cellStub = makeStubCtx();
		const cell: Guide = {
			count: 5,
			h: 220,
			type: "cell",
			w: 320,
			x: -160,
			y: -110,
		};
		drawGuides(cellStub.ctx, [cell], cam, stage, idx, labels, STUB_TOKENS);
		expect(cellStub.rects.filter((r) => r.kind === "fill")).toEqual([]);
		expect(cellStub.rects.find((r) => r.kind === "stroke")?.style).toBe(
			STUB_TOKENS.controlRule,
		);
		// No count in the cell.
		expect(cellStub.texts).toEqual([]);

		// Triangle guide: dashed [12 / k, 9 / k], no fill.
		const triStub = makeStubCtx();
		const tri: Guide = {
			type: "triangle",
			vertices: [
				{ x: 0, y: -400 },
				{ x: -350, y: 200 },
				{ x: 350, y: 200 },
			],
		};
		drawGuides(triStub.ctx, [tri], cam, stage, idx, labels, STUB_TOKENS);
		expect(triStub.rects).toEqual([]);
		expect(triStub.getStrokes()).toBe(1);
		expect(triStub.dashes[0]).toEqual([12 / cam.k, 9 / cam.k]);
	});

	it("draws timeBin and group column labels via EngineLabels", () => {
		const idx = buildIndex(tinyArtifact);
		const labels = makeLabels(idx);
		const cam = { k: 0.6, x: 470, y: 350 };
		const stage = { h: 700, w: 940 };

		const stub = makeStubCtx();
		const guides: Guide[] = [
			{
				counts: { conversations: 1, popcorns: 2 },
				h: 400,
				headerH: 140,
				timeKey: "2026-11-18",
				type: "column",
				w: 360,
				x: -400,
				y: -200,
			},
			{
				counts: { conversations: 1, popcorns: 1 },
				groupKey: "_small",
				h: 400,
				headerH: 140,
				type: "column",
				w: 360,
				x: 40,
				y: -200,
			},
		];
		drawGuides(stub.ctx, guides, cam, stage, idx, labels, STUB_TOKENS);
		// The date sits above its column at a constant 18 px; the group title inside its box.
		const date = stub.texts.find((t) => t.text === "Bin 2026-11-18");
		expect(date?.font).toContain("18px");
		expect(date?.y).toBeLessThan(-200 * cam.k + cam.y);
		expect(stub.texts.some((t) => t.text === "Smaller groups")).toBe(true);
	});
});
