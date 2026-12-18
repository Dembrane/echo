import { describe, expect, it } from "vitest";
import { mixColor, parseColor } from "./tokens";

describe("parseColor", () => {
	it("parses short hex, full hex, hex with alpha, rgb() and rgba()", () => {
		expect(parseColor("#f08")).toEqual({ b: 136, g: 0, r: 255 });
		expect(parseColor("#1a2b3c")).toEqual({ b: 60, g: 43, r: 26 });
		expect(parseColor("#1a2b3c80")).toEqual({ b: 60, g: 43, r: 26 });
		expect(parseColor("rgb(10, 20, 30)")).toEqual({ b: 30, g: 20, r: 10 });
		expect(parseColor("rgba(10, 20, 30, 0.5)")).toEqual({
			b: 30,
			g: 20,
			r: 10,
		});
		expect(parseColor("rgb(10 20 30 / 0.5)")).toEqual({
			b: 30,
			g: 20,
			r: 10,
		});
		expect(parseColor("Canvas")).toBeNull();
		expect(parseColor("not-a-colour")).toBeNull();
	});
});

describe("mixColor", () => {
	it("blends hex and rgb colours across ratios 0, 0.5 and 1", () => {
		expect(mixColor("#ff0000", "#0000ff", 1)).toBe("rgb(255, 0, 0)");
		expect(mixColor("#ff0000", "#0000ff", 0)).toBe("rgb(0, 0, 255)");
		expect(mixColor("#ff0000", "#0000ff", 0.5)).toBe("rgb(128, 0, 128)");

		expect(mixColor("rgb(200, 100, 0)", "rgba(0, 100, 200, 0.5)", 1)).toBe(
			"rgb(200, 100, 0)",
		);
		expect(mixColor("rgb(200, 100, 0)", "rgba(0, 100, 200, 0.5)", 0)).toBe(
			"rgb(0, 100, 200)",
		);
		expect(mixColor("rgb(200, 100, 0)", "rgba(0, 100, 200, 0.5)", 0.5)).toBe(
			"rgb(100, 100, 100)",
		);
	});

	it("falls back to the plain foreground fill when either colour cannot be parsed", () => {
		expect(mixColor("rgb(200, 100, 50)", "Canvas", 0.16)).toBe(
			"rgb(200, 100, 50)",
		);
		expect(mixColor("Canvas", "#ffffff", 0.16)).toBe("Canvas");
	});
});
