import { expect, it } from "vitest";
import { diffLines } from "./summaryDiff";

it("finds one changed line", () => {
	expect(diffLines("- a\n- b\n- c", "- a\n- B\n- c")).toEqual({
		added: ["B"],
		removed: ["b"],
	});
});

it("finds an added line", () => {
	expect(diffLines("- a\n- b", "- a\n- b\n- c")).toEqual({
		added: ["c"],
		removed: [],
	});
});

it("finds a removed line", () => {
	expect(diffLines("- a\n- b\n- c", "- a\n- c")).toEqual({
		added: [],
		removed: ["b"],
	});
});

it("ignores list markers and spacing", () => {
	expect(diffLines("- a\n\n* b\n1. c", "  a  \nb\n- c\n\n")).toEqual({
		added: [],
		removed: [],
	});
});

it("counts a line that appeared twice and now once as one removed", () => {
	expect(diffLines("- a\n- a\n- b", "- a\n- b")).toEqual({
		added: [],
		removed: ["a"],
	});
});

it("finds nothing in identical texts", () => {
	expect(diffLines("- a\n- b", "- a\n- b")).toEqual({
		added: [],
		removed: [],
	});
});
