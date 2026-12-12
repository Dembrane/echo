import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import {
	CHAPTER_TEMPLATES,
	type Chapter,
	type ViewSpec,
} from "../contract/contract.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import { buildIndex } from "../model/index";
import {
	fallbackChapterCopy,
	groupLabel,
	timeBinLabel,
	viewLabel,
} from "./labels";

describe("viewLabel, timeBinLabel and groupLabel", () => {
	beforeAll(() => {
		i18n.load("en-US", {});
		i18n.activate("en-US");
	});

	it("returns the six v2.0 labels when title is null", () => {
		const v20: Array<[ViewSpec, string]> = [
			[
				{
					entityModes: ["popcorns", "conversations", "both"],
					id: "mst",
					origin: "base",
					title: null,
					type: "tree",
				},
				"Map",
			],
			[
				{
					entityModes: ["popcorns", "conversations", "both"],
					id: "themes",
					origin: "base",
					title: null,
					type: "grid",
					x: { by: "theme", kind: "group" },
				},
				"Themes",
			],
			[
				{
					entityModes: ["popcorns"],
					id: "kinds",
					origin: "base",
					title: null,
					type: "grid",
					x: { by: "kind", kind: "group" },
				},
				"Kinds",
			],
			[
				{
					entityModes: ["popcorns", "conversations", "both"],
					id: "conversations",
					order: [],
					origin: "base",
					title: null,
					type: "frames",
				},
				"Conversations",
			],
			[
				{
					entityModes: ["popcorns", "conversations", "both"],
					id: "tension_1d",
					origin: "explored",
					title: null,
					type: "grid",
					x: { kind: "score", measureId: "m1" },
				},
				"Tension",
			],
			[
				{
					entityModes: ["popcorns", "conversations", "both"],
					id: "tension_2d",
					origin: "explored",
					title: null,
					type: "grid",
					x: { kind: "score", measureId: "m1" },
					y: { kind: "score", measureId: "m2" },
				},
				"Two tensions",
			],
		];

		for (const [view, expected] of v20) {
			expect(viewLabel(view)).toBe(expected);
		}
	});

	it("prefers view.title when set and falls back by type for untitled custom views", () => {
		const titled: ViewSpec = {
			entityModes: ["popcorns", "conversations"],
			id: "cat_work",
			origin: "explored",
			title: "Who carries the work",
			type: "grid",
			x: { by: "category", kind: "group", measureId: "m2" },
		};
		expect(viewLabel(titled)).toBe("Who carries the work");

		const untitledTriangle: ViewSpec = {
			entityModes: ["popcorns", "conversations"],
			id: "tri_1",
			measureId: "m3",
			origin: "explored",
			title: null,
			type: "triangle",
		};
		expect(viewLabel(untitledTriangle)).toBe("Triangle");

		const untitledMatrix: ViewSpec = {
			entityModes: ["popcorns", "conversations"],
			id: "mat_1",
			origin: "explored",
			title: null,
			type: "grid",
			x: { by: "theme", kind: "group" },
			y: { by: "kind", kind: "group" },
		};
		expect(viewLabel(untitledMatrix)).toBe("Matrix");

		const untitledTimeline: ViewSpec = {
			entityModes: ["popcorns", "conversations"],
			id: "time_1",
			origin: "explored",
			title: null,
			type: "grid",
			x: { bin: "day", bins: [], kind: "time" },
		};
		expect(viewLabel(untitledTimeline)).toBe("Timeline");
	});

	it("formats time bin keys and special group keys", () => {
		expect(timeBinLabel("2026-W47")).toBe("Week 47");
		expect(timeBinLabel("04")).toBe("Conversation 04");
		expect(timeBinLabel("2026-11-18", "en-US")).toBe("Nov 18");
		expect(timeBinLabel("2026-11", "en-US")).toBe("November 2026");
		expect(groupLabel("_none")).toBe("Not placed");
		expect(groupLabel("_small")).toBe("Smaller groups");
	});
});

describe("fallbackChapterCopy", () => {
	const index = buildIndex(tinyArtifact);

	beforeAll(() => {
		i18n.load("en-US", {});
		i18n.activate("en-US");
	});

	it("produces non-empty title and body for every CHAPTER_TEMPLATES entry", () => {
		for (const template of CHAPTER_TEMPLATES) {
			const chapter: Chapter = {
				author: "template",
				body: null,
				facts: {
					a: "Speed",
					b: "Safety",
					bins: 6,
					bottom: "Local",
					buckets: 4,
					c: "Cost",
					code: "03.1",
					codeA: "01.1",
					codeB: "02.1",
					column: "Getting around",
					conversations: 3,
					count: 4,
					echoes: 2,
					first: "2026-11-18",
					kinds: 4,
					largest: "Commuters",
					largestCount: 5,
					last: "2026-11-24",
					left: "Fast",
					neighbors: 2,
					off: 1,
					on: 7,
					popcorns: 8,
					right: "Slow",
					row: "Need",
					themeA: "Getting around",
					themeB: "Shared spaces",
					themes: 2,
					title: "Who carries the work",
					top: "Citywide",
					x: "Themes",
					y: "Kinds",
				},
				id: `ch-${template}`,
				sourceConversationIds: [],
				sourcePopcornIds: [],
				stage: {
					belowHorizon: "dim",
					camera: { type: "fit_all" },
					colorBy: "theme",
					entityMode: "popcorns",
					filter: {},
					focusIds: ["tiny-pop-301"],
					highlightEdges: [
						{ a: "tiny-pop-101", b: "tiny-pop-201", label: "Echo" },
					],
					highlightThemeId: "t1",
					spotlightIds: ["tiny-pop-301"],
				},
				template,
				title: null,
				viewId: "mst",
			};
			const copy = fallbackChapterCopy(chapter, index);
			expect(copy.title.trim().length).toBeGreaterThan(0);
			expect(copy.body.trim().length).toBeGreaterThan(0);
		}
	});

	it("includes clickable code references in hub, bridge, and spotlight fallback copy", () => {
		const hubChapter = tinyArtifact.chapters.find((c) => c.template === "hub");
		expect(hubChapter).toBeDefined();
		if (!hubChapter) return;
		const hubCopy = fallbackChapterCopy(
			{ ...hubChapter, body: null, title: null },
			index,
		);
		expect(hubCopy.body).toContain("[[03.1|");

		const bridgeCopy = fallbackChapterCopy(
			{
				...hubChapter,
				body: null,
				facts: {
					codeA: "01.1",
					codeB: "02.1",
					themeA: "Getting around",
					themeB: "Shared spaces",
				},
				id: "bridge-1",
				template: "bridge",
				title: null,
			},
			index,
		);
		expect(bridgeCopy.title).toContain("Getting around");
		expect(bridgeCopy.body).toContain("[[01.1|");
		expect(bridgeCopy.body).toContain("[[02.1|");

		const spotlightCopy = fallbackChapterCopy(
			{
				...hubChapter,
				body: null,
				facts: { code: "03.1", echoes: 3 },
				id: "spot-1",
				template: "spotlight",
				title: null,
			},
			index,
		);
		expect(spotlightCopy.body).toContain("[[03.1|");
		expect(spotlightCopy.body).toContain("3");
	});
});
