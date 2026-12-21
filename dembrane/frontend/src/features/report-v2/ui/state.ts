import type { Chapter, StageFilter, ViewSpec } from "../contract/contract.gen";
import { EMPTY_FILTERS, hasActiveFilters } from "../model/filters";
import { viewModes } from "../model/index";
import { MODE_LAYERS } from "../model/screen";
import type {
	AnyArtifact,
	ColorBy,
	EntityMode,
	Filters,
	NodeType,
	ReportIndex,
	Selection,
	ViewId,
	ViewState,
} from "../types";

export const MAX_BACK_STACK = 8;

export interface InitialViewOptions {
	initialEntityMode?: EntityMode;
	initialViewId?: ViewId;
	initialNodeCode?: string;
	initialChapter?: number;
}

export type ReportAction =
	| { type: "FOLLOW"; state: ViewState }
	| { type: "SET_ENTITY_MODE"; mode: EntityMode; focus?: Selection }
	| { type: "SET_LAYERS"; layers: readonly NodeType[] }
	| { type: "SET_VIEW"; viewId: ViewId; colorBy?: ColorBy }
	| { type: "SET_COLOR_BY"; colorBy: ColorBy }
	| { type: "SET_ARRANGED"; arranged: boolean }
	| { type: "SELECT"; selection: Selection; pushBack?: boolean }
	| { type: "SYNC_DEEP_LINK"; selection: Selection }
	| { type: "BACK" }
	| { type: "CLEAR_SELECTION" }
	| {
			type: "SET_CHAPTER";
			index: number;
			chapter: Chapter;
			resultIds?: string[];
	  }
	| { type: "SET_FILTERS"; filters: Filters }
	| { type: "UPDATE_FILTERS"; patch: Partial<Filters> }
	| { type: "CLEAR_FILTERS" }
	| { type: "SHOW_WHOLE_MAP" };

function emptyFilters(): Filters {
	return {
		...EMPTY_FILTERS,
		buckets: [],
		conversationIds: [],
		kinds: [],
		projectIds: [],
		query: "",
		tags: [],
		themeIds: [],
		verification: [],
	};
}

/** Reuse the room's exact set of nodes so zooming, playback, the map and
 * the visible counts agree, even if a conversation spans several views. */
export function savedViewNodes(artifact: AnyArtifact, chapter: Chapter) {
	const ids = chapter.stage.savedView?.ids;
	if (!ids) return undefined;
	const wanted = new Set(ids);
	const nodes = new Set<string>();
	for (const point of artifact.popcorns) {
		if (!wanted.has(point.id)) continue;
		nodes.add(point.id);
		nodes.add(point.conversationId);
	}
	return [...nodes];
}

function filtersAreActive(filters: Filters): boolean {
	return hasActiveFilters(filters) || filters.buckets.length > 0;
}

export function stageFilterToFilters(filter: StageFilter): Filters {
	return {
		buckets: filter.buckets ? filter.buckets.map((b) => ({ ...b })) : [],
		conversationIds: filter.conversationIds ? [...filter.conversationIds] : [],
		kinds: filter.kinds ? [...filter.kinds] : [],
		projectIds: [],
		query: "",
		tags: filter.tags ? [...filter.tags] : [],
		themeIds: filter.themeIds ? [...filter.themeIds] : [],
		verification: [],
	};
}

export function clampEntityMode(
	view: ViewSpec | undefined,
	wanted: EntityMode,
): EntityMode {
	if (!view) return wanted;
	const offered = viewModes(view);
	if (offered.includes(wanted)) return wanted;
	return offered[0] ?? "popcorns";
}

/**
 * The facets a reader filters by. Each is one class: themes, kinds, conversations, projects, tags,
 * groups, verification.
 */
const FACET_CLASSES = [
	"themeIds",
	"kinds",
	"conversationIds",
	"projectIds",
	"tags",
	"buckets",
	"verification",
] as const;
type FacetClass = (typeof FACET_CLASSES)[number];

/**
 * A filter in one class replaces the filters in every other class: picking "Need" and then a
 * theme shows that theme, not the overlap. Values within one class still combine. The search
 * text is kept.
 */
export function applyFilterPatch(
	filters: Filters,
	patch: Partial<Filters>,
): Filters {
	const next: Filters = { ...filters, ...patch };
	delete next.resultIds;
	const chosen = FACET_CLASSES.find(
		(key) =>
			key in patch && (patch[key] as readonly unknown[] | undefined)?.length,
	);
	if (!chosen) return next;
	for (const key of FACET_CLASSES) {
		if (key !== chosen) (next[key] as unknown[]) = [];
	}
	return next;
}

const SELECTION_CLASS: Partial<Record<Selection["type"], FacetClass>> = {
	conversation: "conversationIds",
	kind: "kinds",
	project: "projectIds",
	theme: "themeIds",
};

/** Opening a theme, a kind or a conversation filters to exactly it; a Popcorn keeps the filter. */
export function filtersForSelection(
	selection: Selection,
	filters: Filters,
): Filters {
	if (selection.type === "none") return filters;
	const cls = SELECTION_CLASS[selection.type];
	if (!cls) return filters;
	return applyFilterPatch(filters, { [cls]: [selection.id] });
}

const CLASS_SELECTION: Partial<
	Record<FacetClass, "theme" | "kind" | "conversation" | "project">
> = {
	conversationIds: "conversation",
	kinds: "kind",
	projectIds: "project",
	themeIds: "theme",
};

/**
 * The rail follows the filter: exactly one theme, kind or conversation and nothing else opens
 * it (a kind opens its summary); a filter that no longer is the open one closes it. A Popcorn
 * stays open.
 */
export function selectionForFilters(
	selection: Selection,
	filters: Filters,
): Selection {
	if (selection.type === "popcorn") return selection;
	const used = FACET_CLASSES.filter((key) => filters[key].length > 0);
	const only = used.length === 1 ? used[0] : undefined;
	const type = only ? CLASS_SELECTION[only] : undefined;
	const values = only ? (filters[only] as readonly string[]) : [];
	if (type && values.length === 1) {
		const id = values[0] as string;
		if (selection.type === type && selection.id === id) return selection;
		return type === "kind"
			? { id: id as Filters["kinds"][number], type }
			: { id, type };
	}
	if (selection.type === "none") return selection;
	const cls = SELECTION_CLASS[selection.type];
	if (!cls) return selection;
	const open = filters[cls] as readonly string[];
	return open.length === 1 && open[0] === selection.id
		? selection
		: { type: "none" };
}

function groupId(selection: Selection) {
	return selection.type === "theme" ||
		selection.type === "conversation" ||
		selection.type === "project"
		? selection.id
		: undefined;
}

function sameSelection(a: Selection, b: Selection): boolean {
	if (a.type !== b.type) return false;
	if (a.type === "none" && b.type === "none") return true;
	if (a.type !== "none" && b.type !== "none") return a.id === b.id;
	return false;
}

export function resolveArtifactCode(
	artifact: AnyArtifact,
	code: string | undefined,
): Selection | null {
	if (!code) return null;
	const trimmed = code.trim();
	if (!trimmed) return null;

	const popcorn = artifact.popcorns.find((p) => p.code === trimmed);
	if (popcorn) return { id: popcorn.id, type: "popcorn" };

	const conversation = artifact.conversations.find((c) => c.code === trimmed);
	if (conversation) return { id: conversation.id, type: "conversation" };

	const theme = artifact.themes.find((t) => t.id === trimmed);
	if (theme) return { id: theme.id, type: "theme" };

	const project = artifact.projects?.find((p) => p.code === trimmed);
	if (project) return { id: project.id, type: "project" };

	return null;
}

export function selectionToNodeCode(
	index: ReportIndex,
	selection: Selection,
): string | null {
	if (selection.type === "popcorn") {
		return index.popcorns.get(selection.id)?.code ?? null;
	}
	if (selection.type === "conversation") {
		return index.conversations.get(selection.id)?.code ?? null;
	}
	if (selection.type === "project") {
		return index.projects.get(selection.id)?.code ?? null;
	}
	return null;
}

export function initialViewState(
	artifact: AnyArtifact,
	opts: InitialViewOptions = {},
): ViewState {
	const viewById = new Map<ViewId, ViewSpec>(
		artifact.views.map((v) => [v.id, v]),
	);

	const rawChapter = opts.initialChapter ?? 0;
	const chapterIndex =
		artifact.chapters.length > 0
			? Math.max(0, Math.min(rawChapter, artifact.chapters.length - 1))
			: 0;
	const startChapter = artifact.chapters[chapterIndex];

	const requestedView =
		opts.initialViewId && viewById.has(opts.initialViewId)
			? opts.initialViewId
			: undefined;
	const chapterView =
		startChapter && viewById.has(startChapter.viewId)
			? startChapter.viewId
			: undefined;
	const viewId: ViewId =
		requestedView ?? chapterView ?? artifact.views[0]?.id ?? "mst";
	const activeView = viewById.get(viewId);

	const initialSelection =
		resolveArtifactCode(artifact, opts.initialNodeCode) ??
		({ type: "none" } as const);

	const applyingStage =
		initialSelection.type === "none" &&
		startChapter !== undefined &&
		(!requestedView || requestedView === startChapter.viewId);

	const rawMode: EntityMode =
		opts.initialEntityMode ??
		(applyingStage ? startChapter.stage.entityMode : "popcorns");
	const entityMode: EntityMode = clampEntityMode(activeView, rawMode);

	const colorBy: ColorBy = applyingStage ? startChapter.stage.colorBy : "theme";

	const filters: Filters =
		initialSelection.type === "theme"
			? { ...emptyFilters(), themeIds: [initialSelection.id] }
			: applyingStage
				? stageFilterToFilters(startChapter.stage.filter)
				: emptyFilters();

	if (applyingStage && startChapter.stage.savedView) {
		filters.resultIds = savedViewNodes(artifact, startChapter);
	}
	return {
		arranged: !!filters.resultIds,
		back: [],
		chapter: chapterIndex,
		colorBy,
		entityMode,
		filters,
		layers: MODE_LAYERS[rawMode],
		selection: initialSelection,
		viewId,
	};
}

function pushBackStack(
	back: readonly Selection[],
	prev: Selection,
): Selection[] {
	const next = [...back, prev];
	if (next.length > MAX_BACK_STACK) {
		return next.slice(next.length - MAX_BACK_STACK);
	}
	return next;
}

export function reportReducer(
	state: ViewState,
	action: ReportAction,
	viewById?: ReadonlyMap<ViewId, ViewSpec>,
): ViewState {
	switch (action.type) {
		case "FOLLOW":
			return action.state;
		case "SET_ENTITY_MODE": {
			const nextMode = clampEntityMode(
				viewById?.get(state.viewId),
				action.mode,
			);
			const layers = MODE_LAYERS[action.mode];
			if (
				!state.treeGroup &&
				!action.focus &&
				nextMode === state.entityMode &&
				layers === state.layers
			)
				return state;
			// Following a point to its conversation changes the reader's focus.
			// Opening a conversation as a new filter is a separate gesture.
			return {
				...state,
				entityMode: nextMode,
				layers,
				selection: action.focus ?? state.selection,
				treeGroup: undefined,
			};
		}

		case "SET_LAYERS": {
			return { ...state, layers: action.layers, treeGroup: undefined };
		}

		case "SET_VIEW": {
			const view = viewById?.get(action.viewId);
			// The Conversations view already draws each conversation as a frame: opening it shows
			// the Popcorns inside the frames, whatever was switched on before.
			if (
				view?.type === "frames" &&
				(action.viewId !== state.viewId || state.treeGroup)
			) {
				return {
					...state,
					colorBy: action.colorBy ?? state.colorBy,
					entityMode: clampEntityMode(view, "popcorns"),
					layers: MODE_LAYERS.popcorns,
					treeGroup: undefined,
					viewId: action.viewId,
				};
			}
			const nextMode = clampEntityMode(view, state.entityMode);
			const nextColorBy = action.colorBy ?? state.colorBy;
			if (
				!state.treeGroup &&
				action.viewId === state.viewId &&
				nextMode === state.entityMode &&
				nextColorBy === state.colorBy
			) {
				return state;
			}
			return {
				...state,
				colorBy: nextColorBy,
				entityMode: nextMode,
				treeGroup: undefined,
				viewId: action.viewId,
			};
		}

		case "SET_COLOR_BY": {
			if (action.colorBy === state.colorBy) return state;
			return { ...state, colorBy: action.colorBy };
		}

		case "SET_ARRANGED": {
			if (action.arranged === state.arranged) return state;
			return { ...state, arranged: action.arranged };
		}

		case "SELECT": {
			if (
				sameSelection(state.selection, action.selection) &&
				(action.selection.type === "popcorn" ||
					state.treeGroup === groupId(action.selection))
			) {
				return state;
			}
			const nextBack =
				action.pushBack === false
					? state.back
					: pushBackStack(state.back, state.selection);
			const nextFilters = filtersForSelection(action.selection, state.filters);
			return {
				...state,
				arranged: groupId(action.selection) ? false : state.arranged,
				back: nextBack,
				filters: nextFilters,
				selection: action.selection,
				treeGroup:
					action.selection.type === "popcorn"
						? state.treeGroup
						: groupId(action.selection),
			};
		}

		case "SYNC_DEEP_LINK": {
			if (sameSelection(state.selection, action.selection)) {
				return state;
			}
			const nextFilters = filtersForSelection(action.selection, state.filters);
			return {
				...state,
				filters: nextFilters,
				selection: action.selection,
				treeGroup: groupId(action.selection),
			};
		}

		case "BACK": {
			if (state.back.length === 0) {
				if (state.selection.type === "none") return state;
				return { ...state, selection: { type: "none" }, treeGroup: undefined };
			}
			const nextSelection = state.back[state.back.length - 1] ?? {
				type: "none",
			};
			return {
				...state,
				back: state.back.slice(0, -1),
				filters: groupId(nextSelection)
					? filtersForSelection(nextSelection, state.filters)
					: state.filters,
				selection: nextSelection,
				treeGroup: groupId(nextSelection),
			};
		}

		case "CLEAR_SELECTION": {
			if (state.selection.type === "none" && state.back.length === 0) {
				return state;
			}
			return {
				...state,
				back: [],
				selection: { type: "none" },
				treeGroup: undefined,
			};
		}

		case "SET_CHAPTER": {
			const nextViewId = action.chapter.viewId;
			const nextMode = clampEntityMode(
				viewById?.get(nextViewId),
				action.chapter.stage.entityMode,
			);
			return {
				...state,
				arranged: !!action.resultIds,
				back: [],
				chapter: action.index,
				colorBy: action.chapter.stage.colorBy,
				entityMode: nextMode,
				filters: {
					...stageFilterToFilters(action.chapter.stage.filter),
					...(action.resultIds && { resultIds: action.resultIds }),
				},
				layers: MODE_LAYERS[action.chapter.stage.entityMode],
				selection: { type: "none" },
				treeGroup: undefined,
				viewId: nextViewId,
			};
		}

		case "SET_FILTERS": {
			const arranged = filtersAreActive(action.filters)
				? state.arranged
				: false;
			return {
				...state,
				arranged,
				filters: action.filters,
				treeGroup: undefined,
			};
		}

		case "UPDATE_FILTERS": {
			const nextFilters = applyFilterPatch(state.filters, action.patch);
			const arranged = filtersAreActive(nextFilters) ? state.arranged : false;
			return {
				...state,
				arranged,
				filters: nextFilters,
				selection: selectionForFilters(state.selection, nextFilters),
				treeGroup: groupId(selectionForFilters({ type: "none" }, nextFilters)),
			};
		}

		case "CLEAR_FILTERS": {
			return {
				...state,
				arranged: false,
				filters: emptyFilters(),
				treeGroup: undefined,
			};
		}

		case "SHOW_WHOLE_MAP": {
			const wholeViewId = viewById?.has("mst")
				? "mst"
				: (viewById?.keys().next().value ?? "mst");
			const nextMode = clampEntityMode(viewById?.get(wholeViewId), "popcorns");
			return {
				...state,
				arranged: false,
				back: [],
				entityMode: nextMode,
				filters: emptyFilters(),
				layers: MODE_LAYERS.popcorns,
				selection: { type: "none" },
				treeGroup: undefined,
				viewId: wholeViewId,
			};
		}
	}
}
