import { describe, expect, it } from "vitest";
import { hopsFrom } from "./hopsFrom";

describe("hopsFrom", () => {
	// a - b - c - d - e, and b - x
	const neighbours = new Map([
		["a", ["b"]],
		["b", ["a", "c", "x"]],
		["c", ["b", "d"]],
		["d", ["c", "e"]],
		["e", ["d"]],
		["x", ["b"]],
	]);

	it("counts the shortest number of steps from the focus", () => {
		expect(Object.fromEntries(hopsFrom(neighbours, "a", 4))).toEqual({
			a: 0,
			b: 1,
			c: 2,
			d: 3,
			e: 4,
			x: 2,
		});
	});

	it("stops at the most steps asked for", () => {
		expect([...hopsFrom(neighbours, "a", 2).keys()].sort()).toEqual([
			"a",
			"b",
			"c",
			"x",
		]);
	});
});
