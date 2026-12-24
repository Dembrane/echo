// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MAX_K } from "@/features/report-v2/engine/camera";
import { localScale } from "./useLocalCards";

describe("Local Map pointer geometry", () => {
	it.each([7, 12])(
		"keeps the edges of a readable note interactive at radius %i",
		(radius) => {
			const scale = localScale(radius);
			expect(scale.unit * scale.maxZoom).toBeCloseTo(MAX_K);
			for (const [type, start, width] of [
				["popcorn", 88, 176],
				["conversation", 148, 264],
			] as const) {
				const zoom = start / width / scale.unit;
				const dot = scale.bounds(type, zoom * 0.99);
				expect(dot.radius).toBeGreaterThan(0);
				expect(dot.w).toBeCloseTo(dot.radius * 2);
				const note = scale.bounds(type, zoom * 1.01);
				expect(note.radius).toBe(0);
				expect(note.w * zoom).toBeCloseTo(start);
				expect(note.w).toBeGreaterThan(note.h);
				expect(scale.bounds(type, scale.maxZoom)).toEqual(note);
			}
		},
	);

	it("allows small screens to fit the dots without covering their neighbours", () => {
		const scale = localScale(12);
		const fit = 0.245;
		const dot = scale.bounds("popcorn", fit);
		expect(dot.radius * fit).toBeGreaterThanOrEqual(5);
		expect(dot.w).toBeLessThan(4 * 12);
	});
});
