import { expect, it } from "vitest";
import { changed, diffRows } from "./summaryDiff";

const show = (before: string, after: string) =>
	diffRows(before, after).map(
		(r) => `${{ add: "+", remove: "-", same: " " }[r.kind]}${r.line}`,
	);

it("puts a changed line in place: removal, then addition", () => {
	expect(show("- a\n- b\n- c", "- a\n- B\n- c")).toEqual([
		" - a",
		"-- b",
		"+- B",
		" - c",
	]);
});

it("finds an added line at the end", () => {
	expect(show("a\nb", "a\nb\nc")).toEqual([" a", " b", "+c"]);
});

it("finds a removed line in the middle", () => {
	expect(show("a\nb\nc", "a\nc")).toEqual([" a", "-b", " c"]);
});

it("ignores list markers and spacing", () => {
	const rows = diffRows("- a\n\n* b\n1. c", "  a  \nb\n- c\n\n");
	// The lines read as written now.
	expect(rows.map((r) => r.line)).toEqual(["a", "b", "- c"]);
	expect(changed(rows)).toBe(false);
});

it("counts a line that appeared twice and now once as one removed", () => {
	expect(show("a\na\nb", "a\nb")).toEqual([" a", "-a", " b"]);
});

it("finds nothing in identical texts", () => {
	expect(changed(diffRows("- a\n- b", "- a\n- b"))).toBe(false);
});
