import { describe, expect, it } from "vitest";
import { navTestId } from "./navTestId";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("navTestId", () => {
	it("names a link by the fixed words of its route", () => {
		expect(navTestId(`/en-US/w/${ID}/projects/${ID}/report`)).toBe(
			"nav-projects-report",
		);
		expect(navTestId(`/w/${ID}/home`)).toBe("nav-home");
	});

	it("leaves out ids, query strings and hashes", () => {
		expect(
			navTestId(`/w/${ID}/home?search=secret&email=ana@example.org#x`),
		).toBe("nav-home");
		expect(navTestId(`/o/${ID}`)).toBe("nav");
	});
});
