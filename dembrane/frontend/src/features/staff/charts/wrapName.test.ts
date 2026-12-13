import { describe, expect, it } from "vitest";
import { wrapName } from "./wrapName";

describe("wrapName", () => {
	it("keeps a short name on one line", () => {
		expect(wrapName("Tante Mieke", 12, 3)).toEqual(["Tante Mieke"]);
	});

	it("breaks at spaces before it splits a word", () => {
		expect(wrapName("Eindhoven Municipality", 12, 3)).toEqual([
			"Eindhoven",
			"Municipality",
		]);
	});

	it("splits a word longer than a line with a hyphen", () => {
		expect(wrapName("Huurdersbelangenvereniging", 10, 4)).toEqual([
			"Huurdersb-",
			"elangenve-",
			"reniging",
		]);
	});

	it("ends a name that does not fit in an ellipsis", () => {
		expect(
			wrapName("Dutch Design Foundation / Design Embassies", 10, 2),
		).toEqual(["Dutch", "Design…"]);
	});
});
