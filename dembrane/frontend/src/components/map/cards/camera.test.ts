import { describe, expect, it } from "vitest";
import {
	type Camera,
	fitTransform,
	focusTransform,
	interpolate,
	MAX_K,
	PHRASE_K,
	type Size,
	tierOf,
	zoomAround,
	zoomRange,
} from "./camera";
import { CARD_BOX, type Point } from "./layout";

const stage: Size = { h: 640, w: 360 };

/** A card's box on screen under a camera. */
const onScreen = (p: Point, cam: Camera) => ({
	bottom: (p.y + CARD_BOX.h / 2) * cam.k + cam.y,
	left: (p.x - CARD_BOX.w / 2) * cam.k + cam.x,
	right: (p.x + CARD_BOX.w / 2) * cam.k + cam.x,
	top: (p.y - CARD_BOX.h / 2) * cam.k + cam.y,
});

const inside = (p: Point, cam: Camera, padding = 0) => {
	const b = onScreen(p, cam);
	const e = 1e-6;
	return (
		b.left >= padding - e &&
		b.top >= padding - e &&
		b.right <= stage.w - padding + e &&
		b.bottom <= stage.h - padding + e
	);
};

const grid: Point[] = Array.from({ length: 30 }, (_, i) => ({
	x: (i % 5) * 220 - 400,
	y: Math.floor(i / 5) * 180 - 300,
}));

describe("fitTransform", () => {
	it("puts every box inside the stage with its padding", () => {
		const cam = fitTransform(grid, stage, 24);
		for (const p of grid) expect(inside(p, cam, 24)).toBe(true);
	});

	it("never zooms past the maximum, and survives an empty stage or map", () => {
		expect(fitTransform([{ x: 0, y: 0 }], stage).k).toBeLessThanOrEqual(MAX_K);
		const zero = fitTransform(grid, { h: 0, w: 0 });
		expect(Number.isFinite(zero.k) && zero.k > 0).toBe(true);
		expect(Number.isFinite(zero.x) && Number.isFinite(zero.y)).toBe(true);
		expect(fitTransform([], stage).k).toBe(1);
	});
});

describe("focusTransform", () => {
	it("keeps k between the phrase level and 1, and the focus box on the stage", () => {
		const focus = grid[7];
		for (const neighbours of [[], [grid[8]], grid]) {
			const cam = focusTransform(focus, neighbours, stage);
			expect(cam.k).toBeGreaterThanOrEqual(PHRASE_K);
			expect(cam.k).toBeLessThanOrEqual(1);
			expect(tierOf(cam.k, "icon")).toBe("phrase");
			expect(inside(focus, cam)).toBe(true);
		}
	});
});

describe("tierOf", () => {
	it("reads the three levels at their thresholds", () => {
		expect(tierOf(0.74)).toBe("icon");
		expect(tierOf(0.76)).toBe("phrase");
		expect(tierOf(1.49)).toBe("phrase");
		expect(tierOf(1.51)).toBe("detail");
	});

	it("holds the previous level within the hysteresis", () => {
		expect(tierOf(0.78, "icon")).toBe("icon");
		expect(tierOf(0.81, "icon")).toBe("phrase");
		expect(tierOf(0.72, "phrase")).toBe("phrase");
		expect(tierOf(0.69, "phrase")).toBe("icon");
		expect(tierOf(1.53, "phrase")).toBe("phrase");
		expect(tierOf(1.56, "phrase")).toBe("detail");
		expect(tierOf(1.47, "detail")).toBe("detail");
		expect(tierOf(1.44, "detail")).toBe("phrase");
	});
});

describe("zoomAround", () => {
	it("keeps the point under the cursor still and k in range", () => {
		const cam = { k: 1, x: 10, y: 20 };
		const next = zoomAround(cam, 2, 100, 100, 0.4, MAX_K);
		const before = { x: (100 - cam.x) / cam.k, y: (100 - cam.y) / cam.k };
		const after = { x: (100 - next.x) / next.k, y: (100 - next.y) / next.k };
		expect(after.x).toBeCloseTo(before.x);
		expect(after.y).toBeCloseTo(before.y);
		expect(zoomAround(cam, 100, 0, 0, 0.4, MAX_K).k).toBe(MAX_K);
		expect(zoomAround(cam, 0.001, 0, 0, 0.4, MAX_K).k).toBe(0.4);
	});

	it("ranges from a little past the whole map to the maximum", () => {
		expect(zoomRange(1)).toEqual({ max: MAX_K, min: 0.4 });
		expect(zoomRange(0.2).min).toBeCloseTo(0.16);
	});
});

describe("interpolate", () => {
	it("starts and ends at its cameras, k moving in log space", () => {
		const from = { k: 0.5, x: 0, y: 0 };
		const to = { k: 2, x: -300, y: -100 };
		const start = interpolate(from, to, 0, stage);
		const end = interpolate(from, to, 1, stage);
		expect(start.k).toBeCloseTo(0.5);
		expect(start.x).toBeCloseTo(0);
		expect(end.k).toBeCloseTo(2);
		expect(end.x).toBeCloseTo(-300);
		expect(end.y).toBeCloseTo(-100);
		expect(interpolate(from, to, 0.5, stage).k).toBeCloseTo(1);
	});
});
