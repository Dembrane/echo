// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { beforeAll, expect, it } from "vitest";
import { trailRuns, type Visit } from "./trail";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

const WS = "/w/0199a1bd-0000-7000-8000-0000000000d1";
const place = (
	name: string,
	path: string,
	at: string,
	org = "Testdorp",
): Visit => ({
	at,
	crumbs: [
		{ kind: "org", name: org, path: "/o/org" },
		{ kind: "page", name, path },
	],
	path,
});
const at = (m: number) => `2026-11-24T10:${String(m).padStart(2, "0")}:00.000Z`;

it("collapses six visits to one page with different URLs into one run of 6 from the first", () => {
	const pages = Array.from({ length: 6 }, (_, i) =>
		place("Portal settings", `${WS}/projects/p1/portal?tab=${i}`, at(i)),
	);
	const runs = trailRuns(pages);
	expect(runs).toHaveLength(1);
	expect(runs[0]).toMatchObject({ count: 6, first: 0, last: 5 });
	expect(runs[0]?.page.at).toBe(at(0));
});

it("keeps A, B, A as three runs", () => {
	const a = (m: number) => place("Portal settings", `${WS}/portal`, at(m));
	const b = place("Overview", `${WS}/overview`, at(1));
	expect(trailRuns([a(0), b, a(2)]).map((r) => r.count)).toEqual([1, 1, 1]);
});

it("splits the same label under a different place", () => {
	const runs = trailRuns([
		place("Settings", `${WS}/settings`, at(0), "Testdorp"),
		place("Settings", `${WS}/settings`, at(1), "Otherdorp"),
	]);
	expect(runs.map((r) => [r.first, r.count])).toEqual([
		[0, 1],
		[1, 1],
	]);
});
