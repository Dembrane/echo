import { describe, expect, it } from "vitest";
import type { Chapter, ViewSpec } from "../contract/contract.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import { initialViewState, MAX_BACK_STACK, reportReducer } from "./state";

function makeViewMap(views: readonly ViewSpec[]): Map<string, ViewSpec> {
	return new Map(views.map((v) => [v.id, v]));
}

describe("reportReducer and initialViewState", () => {
	const tinyViews = makeViewMap(tinyArtifact.views);

	it("shows Popcorns on opening the Conversations view, whatever was switched on", () => {
		const start = initialViewState(tinyArtifact, { initialViewId: "mst" });
		const onConversations = reportReducer(
			start,
			{ layers: ["conversation"], type: "SET_LAYERS" },
			tinyViews,
		);
		const state = reportReducer(
			onConversations,
			{ type: "SET_VIEW", viewId: "conversations" },
			tinyViews,
		);
		expect(state.viewId).toBe("conversations");
		expect(state.layers).toEqual(["popcorn"]);
		expect(state.entityMode).toBe("popcorns");
		// Switching layers there afterwards still works.
		expect(
			reportReducer(state, { layers: ["conversation"], type: "SET_LAYERS" }, tinyViews)
				.layers,
		).toEqual(["conversation"]);
	});

	it("clamps entity mode to offered modes on views offering one or two modes", () => {
		const start = initialViewState(tinyArtifact, {
			initialEntityMode: "conversations",
			initialViewId: "kinds",
		});
		expect(start.viewId).toBe("kinds");
		expect(start.entityMode).toBe("popcorns");

		// Cannot switch to conversations or both while on kinds (offers popcorns only).
		expect(
			reportReducer(
				start,
				{ mode: "conversations", type: "SET_ENTITY_MODE" },
				tinyViews,
			).entityMode,
		).toBe("popcorns");
		expect(
			reportReducer(start, { mode: "both", type: "SET_ENTITY_MODE" }, tinyViews)
				.entityMode,
		).toBe("popcorns");

		// Switching to mst allows conversations and keeps view & selection.
		let state = reportReducer(
			start,
			{ type: "SET_VIEW", viewId: "mst" },
			tinyViews,
		);
		state = reportReducer(
			state,
			{ selection: { id: "tiny-pop-101", type: "popcorn" }, type: "SELECT" },
			tinyViews,
		);
		state = reportReducer(
			state,
			{ mode: "conversations", type: "SET_ENTITY_MODE" },
			tinyViews,
		);
		expect(state.viewId).toBe("mst");
		expect(state.entityMode).toBe("conversations");
		expect(state.selection).toEqual({ id: "tiny-pop-101", type: "popcorn" });

		// Switching back to kinds forces popcorns again.
		state = reportReducer(
			state,
			{ type: "SET_VIEW", viewId: "kinds" },
			tinyViews,
		);
		expect(state.entityMode).toBe("popcorns");
	});

	it("handles a custom view offering only conversations or only two modes", () => {
		const convOnlyView: ViewSpec = {
			entityModes: ["conversations"],
			id: "conv_only",
			order: ["tiny-conv-01"],
			origin: "explored",
			title: "Sessions only",
			type: "frames",
		};
		const matrixView: ViewSpec = {
			entityModes: ["popcorns", "conversations"],
			id: "matrix_tk",
			origin: "explored",
			title: "Themes by kind",
			type: "grid",
			x: { by: "theme", kind: "group" },
			y: { by: "kind", kind: "group" },
		};
		const customViews = makeViewMap([
			...tinyArtifact.views,
			convOnlyView,
			matrixView,
		]);

		let state = initialViewState(tinyArtifact, {
			initialEntityMode: "both",
			initialViewId: "mst",
		});
		expect(state.entityMode).toBe("both");

		// Matrix offers popcorns & conversations (not both) -> falls back to first offered (popcorns).
		state = reportReducer(
			state,
			{ type: "SET_VIEW", viewId: "matrix_tk" },
			customViews,
		);
		expect(state.entityMode).toBe("popcorns");

		state = reportReducer(
			state,
			{ mode: "conversations", type: "SET_ENTITY_MODE" },
			customViews,
		);
		expect(state.entityMode).toBe("conversations");

		// Conversations-only view forces conversations and rejects popcorns.
		state = reportReducer(
			state,
			{ type: "SET_VIEW", viewId: "conv_only" },
			customViews,
		);
		expect(state.entityMode).toBe("conversations");
		state = reportReducer(
			state,
			{ mode: "popcorns", type: "SET_ENTITY_MODE" },
			customViews,
		);
		expect(state.entityMode).toBe("conversations");
	});

	it("caps the back stack at 8 entries", () => {
		let state = initialViewState(tinyArtifact);
		for (let i = 0; i < 12; i += 1) {
			state = reportReducer(
				state,
				{ selection: { id: `node-${i}`, type: "popcorn" }, type: "SELECT" },
				tinyViews,
			);
		}
		expect(state.back.length).toBe(MAX_BACK_STACK);
		expect(state.back.length).toBe(8);
	});

	it("applies chapter stage colorBy, entityMode, and filter, and CLEAR_FILTERS clears them", () => {
		let state = initialViewState(tinyArtifact);
		const stagedChapter: Chapter = {
			author: "template",
			body: null,
			facts: {},
			id: "staged",
			sourceConversationIds: [],
			sourcePopcornIds: [],
			stage: {
				belowHorizon: "hide",
				camera: { type: "fit_focus" },
				colorBy: "kind",
				entityMode: "both",
				filter: {
					buckets: [{ bucketId: "b1", measureId: "m2" }],
					kinds: ["need"],
					themeIds: ["t1"],
				},
				focusIds: ["tiny-pop-101"],
				highlightEdges: [{ a: "tiny-pop-101", b: "tiny-pop-201", label: null }],
				highlightThemeId: "t1",
				spotlightIds: ["tiny-pop-101"],
			},
			template: "categories",
			title: null,
			viewId: "mst",
		};

		state = reportReducer(
			state,
			{ chapter: stagedChapter, index: 1, type: "SET_CHAPTER" },
			tinyViews,
		);
		expect(state.chapter).toBe(1);
		expect(state.viewId).toBe("mst");
		expect(state.entityMode).toBe("both");
		expect(state.colorBy).toBe("kind");
		expect(state.filters).toEqual({
			buckets: [{ bucketId: "b1", measureId: "m2" }],
			conversationIds: [],
			kinds: ["need"],
			projectIds: [],
			query: "",
			tags: [],
			themeIds: ["t1"],
			verification: [],
		});

		// "Show all" clears the stage filter cleanly.
		const cleared = reportReducer(state, { type: "CLEAR_FILTERS" }, tinyViews);
		expect(cleared.filters).toEqual({
			buckets: [],
			conversationIds: [],
			kinds: [],
			projectIds: [],
			query: "",
			tags: [],
			themeIds: [],
			verification: [],
		});
		expect(cleared.arranged).toBe(false);
	});

	it("filters to a theme when selecting it and preserves chapter when clearing selection", () => {
		let state = initialViewState(tinyArtifact);
		const ch2 = tinyArtifact.chapters[2];
		expect(ch2).toBeDefined();
		if (!ch2) return;
		state = reportReducer(
			state,
			{ chapter: ch2, index: 2, type: "SET_CHAPTER" },
			tinyViews,
		);
		expect(state.chapter).toBe(2);

		state = reportReducer(
			state,
			{ selection: { id: "t1", type: "theme" }, type: "SELECT" },
			tinyViews,
		);
		expect(state.selection).toEqual({ id: "t1", type: "theme" });
		expect(state.filters.themeIds).toEqual(["t1"]);

		const cleared = reportReducer(
			state,
			{ type: "CLEAR_SELECTION" },
			tinyViews,
		);
		expect(cleared.selection).toEqual({ type: "none" });
		expect(cleared.chapter).toBe(2);
	});

	it("initializes colorBy and arranged, handles both mode in kinds, and resets arranged when filters empty", () => {
		let state = initialViewState(tinyArtifact, {
			initialEntityMode: "both",
			initialViewId: "mst",
		});
		expect(state.entityMode).toBe("both");
		expect(state.colorBy).toBe("theme");
		expect(state.arranged).toBe(false);

		// Switching to kinds forces popcorns even from both.
		state = reportReducer(
			state,
			{ type: "SET_VIEW", viewId: "kinds" },
			tinyViews,
		);
		expect(state.entityMode).toBe("popcorns");

		// Color by switches cleanly.
		state = reportReducer(
			state,
			{ colorBy: "conversation", type: "SET_COLOR_BY" },
			tinyViews,
		);
		expect(state.colorBy).toBe("conversation");

		// Arranged activates with filters and resets when filters become empty.
		state = reportReducer(
			state,
			{ patch: { themeIds: ["t1"] }, type: "UPDATE_FILTERS" },
			tinyViews,
		);
		state = reportReducer(
			state,
			{ arranged: true, type: "SET_ARRANGED" },
			tinyViews,
		);
		expect(state.arranged).toBe(true);

		const emptied = reportReducer(
			state,
			{ patch: { themeIds: [] }, type: "UPDATE_FILTERS" },
			tinyViews,
		);
		expect(emptied.arranged).toBe(false);

		const wholeMap = reportReducer(
			state,
			{ type: "SHOW_WHOLE_MAP" },
			tinyViews,
		);
		expect(wholeMap.arranged).toBe(false);
		expect(wholeMap.viewId).toBe("mst");
	});
});

describe("one filter class at a time", () => {
	const themeId = tinyArtifact.themes[0]?.id as string;
	const conversationId = tinyArtifact.conversations[0]?.id as string;
	const start = () =>
		initialViewState(tinyArtifact, { initialViewId: "themes" });

	it("a kind filter then a theme shows that theme, not the overlap", () => {
		let state = reportReducer(start(), {
			patch: { kinds: ["need"] },
			type: "UPDATE_FILTERS",
		});
		expect(state.filters.kinds).toEqual(["need"]);
		expect(state.selection).toEqual({ id: "need", type: "kind" });

		state = reportReducer(state, {
			patch: { themeIds: [themeId] },
			type: "UPDATE_FILTERS",
		});
		expect(state.filters.kinds).toEqual([]);
		expect(state.filters.themeIds).toEqual([themeId]);
		expect(state.selection).toEqual({ id: themeId, type: "theme" });
	});

	it("opening a theme or a conversation filters to exactly it, keeping the search", () => {
		let state = reportReducer(start(), {
			patch: { kinds: ["need", "idea"], query: "survey" },
			type: "UPDATE_FILTERS",
		});
		state = reportReducer(state, {
			selection: { id: conversationId, type: "conversation" },
			type: "SELECT",
		});
		expect(state.filters.kinds).toEqual([]);
		expect(state.filters.conversationIds).toEqual([conversationId]);
		expect(state.filters.query).toBe("survey");
	});

	it("values within one class still combine, and the rail closes when it no longer matches", () => {
		let state = reportReducer(start(), {
			selection: { id: themeId, type: "theme" },
			type: "SELECT",
		});
		state = reportReducer(state, {
			patch: { kinds: ["need", "idea"] },
			type: "UPDATE_FILTERS",
		});
		expect(state.filters.kinds).toEqual(["need", "idea"]);
		expect(state.filters.themeIds).toEqual([]);
		expect(state.selection.type).toBe("none");
	});
	it("a verification filter clears the other classes, and another class clears it", () => {
		let state = reportReducer(start(), {
			selection: { id: themeId, type: "theme" },
			type: "SELECT",
		});
		state = reportReducer(state, {
			patch: { kinds: ["need"] },
			type: "UPDATE_FILTERS",
		});
		state = reportReducer(state, {
			patch: { verification: ["unverified"] },
			type: "UPDATE_FILTERS",
		});
		expect(state.filters.verification).toEqual(["unverified"]);
		expect(state.filters.kinds).toEqual([]);
		expect(state.filters.themeIds).toEqual([]);
		expect(state.selection.type).toBe("none");

		state = reportReducer(state, {
			patch: { tags: ["transport"] },
			type: "UPDATE_FILTERS",
		});
		expect(state.filters.tags).toEqual(["transport"]);
		expect(state.filters.verification).toEqual([]);
	});

	it("keeps the reader's switched-on types: modes set them, views keep them", () => {
		const tinyViews = makeViewMap(tinyArtifact.views);
		let state = initialViewState(tinyArtifact, {
			initialEntityMode: "both",
			initialViewId: "mst",
		});
		expect(state.layers).toEqual(["popcorn", "conversation"]);

		// A view that offers only Popcorns keeps the reader's wish for the next view.
		state = reportReducer(
			state,
			{ type: "SET_VIEW", viewId: "kinds" },
			tinyViews,
		);
		expect(state.layers).toEqual(["popcorn", "conversation"]);

		state = reportReducer(
			state,
			{ layers: ["conversation"], type: "SET_LAYERS" },
			tinyViews,
		);
		expect(state.layers).toEqual(["conversation"]);

		state = reportReducer(
			state,
			{ type: "SET_VIEW", viewId: "mst" },
			tinyViews,
		);
		state = reportReducer(
			state,
			{ mode: "popcorns", type: "SET_ENTITY_MODE" },
			tinyViews,
		);
		expect(state.layers).toEqual(["popcorn"]);

		const chapter = tinyArtifact.chapters[1] as Chapter;
		state = reportReducer(
			state,
			{ chapter, index: 1, type: "SET_CHAPTER" },
			tinyViews,
		);
		expect(state.layers).toEqual(
			chapter.stage.entityMode === "both"
				? ["popcorn", "conversation"]
				: chapter.stage.entityMode === "conversations"
					? ["conversation"]
					: chapter.stage.entityMode === "projects"
						? ["popcorn", "conversation", "project"]
						: ["popcorn"],
		);

		state = reportReducer(
			{ ...state, layers: ["conversation"] },
			{ type: "SHOW_WHOLE_MAP" },
			tinyViews,
		);
		expect(state.layers).toEqual(["popcorn"]);
	});
});
