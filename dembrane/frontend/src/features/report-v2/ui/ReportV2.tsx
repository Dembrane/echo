import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Button } from "@mantine/core";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
} from "react";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { ENTITY_MODES } from "../contract/contract.gen";
import { useReportV2Catalog } from "../i18n";
import { matchFilters } from "../model/filters";
import { buildIndex, viewModes } from "../model/index";
import {
	isolatedTree,
	keepPopcorns,
	layerCounts,
	MODE_LAYERS,
	mapPopcornIds,
	modeFits,
	modeFor,
	offeredLayers,
	onMap,
	overLimitLayers,
	SCREEN_ITEM_MAX,
	shownLayers,
	toggleLayer,
} from "../model/screen";
import { pickSurprise } from "../model/surprise";
import type {
	ColorBy,
	DisplayCamera,
	EngineView,
	EntityMode,
	Filters,
	HighlightEdge,
	MapEngine,
	NodeType,
	ReportV2Props,
	Selection,
	ViewId,
	ViewState,
} from "../types";
import { EntityToggle } from "./EntityToggle";
import { Hud, type ZoomFeed } from "./Hud";
import { LegendFilter } from "./LegendFilter";
import { conversationTitle, kindLabel, reportTitle, viewLabel } from "./labels";
import { MapCanvas } from "./MapCanvas";
import classes from "./ReportV2.module.css";
import { Rail } from "./rail/Rail";
import bar from "./StageBar.module.css";
import {
	initialViewState,
	type ReportAction,
	reportReducer,
	resolveArtifactCode,
	savedViewNodes,
	selectionToNodeCode,
} from "./state";
import { TopBar } from "./TopBar";
import { usePresentationCamera } from "./usePresentationCamera";

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_IDS: readonly string[] = [];
const EMPTY_EDGES: readonly HighlightEdge[] = [];

function readHashNodeCode(): string | null {
	if (typeof window === "undefined") return null;
	const match = /^#node=([a-z0-9.]{1,12})$/i.exec(window.location.hash);
	return match?.[1] ?? null;
}

function writeHashNodeCode(code: string | null): void {
	if (typeof window === "undefined" || !window.history?.replaceState) return;
	const currentHash = window.location.hash;
	if (code) {
		const target = `#node=${code}`;
		if (currentHash === target) return;
		const url = new URL(window.location.href);
		url.hash = target;
		window.history.replaceState(null, "", url.toString());
	} else if (/^#node=/i.test(currentHash)) {
		const url = new URL(window.location.href);
		url.hash = "";
		window.history.replaceState(null, "", url.toString());
	}
}

function prefersReducedMotion(): boolean {
	if (typeof window === "undefined" || !window.matchMedia) return false;
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Mount the translated controls only after the lazy catalog is ready.
// The compiler can otherwise memoize the message IDs on a cold first render.
export function ReportV2(props: ReportV2Props) {
	const ready = useReportV2Catalog();
	const { i18n } = useLingui();
	if (!ready) return <BeautifulLoading quiet className="min-h-dvh" />;
	return <LoadedReport key={i18n.locale} {...props} />;
}

function LoadedReport({
	artifact,
	reader,
	reportKey,
	renderTranscript,
	portalHref,
	topBarActions,
	notice,
	initialEntityMode,
	initialViewId,
	initialNodeCode,
	initialChapter,
}: ReportV2Props) {
	const { i18n } = useLingui();
	const isolated = reader?.mode === "room";
	const embedded = !!reader;
	const localSeen = useRef(new Set<string>());

	const index = useMemo(() => buildIndex(artifact), [artifact]);
	const reducer = useCallback(
		(prev: ViewState, action: ReportAction) =>
			reportReducer(prev, action, index.viewById),
		[index.viewById],
	);
	const [state, dispatch] = useReducer(reducer, undefined, () =>
		initialViewState(artifact, {
			initialChapter,
			initialEntityMode,
			initialNodeCode: isolated
				? initialNodeCode
				: (readHashNodeCode() ?? initialNodeCode),
			initialViewId,
		}),
	);

	// The cover and the opening chapter share the overview map. Remember
	// which was visible when a reader follows a link and returns to the story.
	const [atCover, setAtCover] = useState(initialChapter === undefined);
	const [userPickedView, setUserPickedView] = useState<boolean>(() => {
		if (!initialViewId) return false;
		const startChapter = artifact.chapters[state.chapter];
		return !startChapter || initialViewId !== startChapter.viewId;
	});

	const engineRef = useRef<MapEngine | null>(null);
	const recentThemesRef = useRef<string[]>([]);
	const lastUserColorByRef = useRef<ColorBy>("theme");
	const hasPaintedRef = useRef(false);
	const zoomFeed = useRef<ZoomFeed>({ k: 1, write: null });
	const [camera, setCamera] = useState<DisplayCamera | undefined>(() => {
		if (
			state.selection.type === "popcorn" ||
			state.selection.type === "conversation"
		) {
			return { id: state.selection.id, type: "closeup" };
		}
		// Saved views open on the whole map. Keep their highlighted evidence,
		// but only an explicit selection or a presenter moves in for a close-up.
		return { type: "fit_all" };
	});

	const handleEngineRef = useCallback((engine: MapEngine | null) => {
		engineRef.current = engine;
	}, []);

	// Lock document scroll while the full-viewport map workspace is mounted.
	useEffect(() => {
		if (typeof document === "undefined") return;
		const html = document.documentElement;
		const body = document.body;
		const prevHtmlOverflow = html.style.overflow;
		const prevBodyOverflow = body.style.overflow;
		html.style.overflow = "hidden";
		body.style.overflow = "hidden";
		return () => {
			html.style.overflow = prevHtmlOverflow;
			body.style.overflow = prevBodyOverflow;
		};
	}, []);

	useEffect(() => {
		hasPaintedRef.current = true;
	}, []);

	// Track visited themes for Surprise me spacing.
	useEffect(() => {
		let themeId: string | null = null;
		if (state.selection.type === "popcorn") {
			themeId = index.popcorns.get(state.selection.id)?.themeId ?? null;
		} else if (state.selection.type === "conversation") {
			themeId =
				index.conversations.get(state.selection.id)?.primaryThemeId ?? null;
		} else if (state.selection.type === "theme") {
			themeId = state.selection.id;
		}
		if (!themeId) return;
		const next = [...recentThemesRef.current, themeId];
		recentThemesRef.current = next.slice(-6);
	}, [index.conversations, index.popcorns, state.selection]);

	// Keep #node=<code> synced with node selections via history.replaceState.
	useEffect(() => {
		if (isolated) return;
		const code = selectionToNodeCode(index, state.selection);
		if (
			state.selection.type === "popcorn" ||
			state.selection.type === "conversation"
		) {
			writeHashNodeCode(code);
		} else if (state.selection.type === "none") {
			writeHashNodeCode(null);
		}
	}, [index, state.selection, isolated]);

	// Listen for hashchange to follow external deep links.
	useEffect(() => {
		if (isolated || typeof window === "undefined") return;
		const onHashChange = () => {
			const code = readHashNodeCode();
			if (!code) {
				dispatch({ type: "CLEAR_SELECTION" });
				return;
			}
			const resolved = resolveArtifactCode(artifact, code);
			if (resolved) {
				dispatch({ selection: resolved, type: "SYNC_DEEP_LINK" });
				if (resolved.type === "popcorn" || resolved.type === "conversation") {
					setCamera({ id: resolved.id, type: "closeup" });
				}
			}
		};
		window.addEventListener("hashchange", onHashChange);
		return () => window.removeEventListener("hashchange", onHashChange);
	}, [artifact, isolated]);

	// Clear rail hover when switching selections so unmounted buttons never leave a stale hover.
	useEffect(() => {
		void state.selection;
		engineRef.current?.setExternalHover(null);
	}, [state.selection]);

	// Escape clears selection back to Story at the current chapter.
	useEffect(() => {
		if (typeof window === "undefined") return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				document.querySelector("[role=dialog]") ||
				(event.target as HTMLElement)?.closest?.("[data-project-ask]")
			)
				return;
			if (event.key === "Escape" && state.selection.type !== "none") {
				dispatch({ type: "CLEAR_SELECTION" });
				if (state.treeGroup) {
					dispatch({ type: "CLEAR_FILTERS" });
					setCamera({ type: "fit_all" });
				}
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [state.selection.type, state.treeGroup]);

	const matchResult = useMemo(
		() => matchFilters(index, state.filters),
		[index, state.filters],
	);

	// The map shows the switched-on types of card that fit, at most SCREEN_ITEM_MAX after the
	// filters, dropping the finest first.
	const groupTree = useMemo(() => {
		const group = isolatedTree(artifact, state.treeGroup);
		return group ? buildIndex(group) : null;
	}, [artifact, state.treeGroup]);
	const subset =
		groupTree &&
		!state.arranged &&
		!state.filters.query.trim() &&
		(state.selection.type !== "popcorn" ||
			groupTree.popcorns.has(state.selection.id))
			? groupTree
			: null;
	const viewId = subset ? "mst" : state.viewId;
	const playIds = useMemo(() => {
		if (!embedded) return null;
		if (!subset) return matchResult?.all ?? null;
		return new Set([...subset.popcorns.keys(), ...subset.conversations.keys()]);
	}, [embedded, matchResult, subset]);
	const activeView = index.viewById.get(viewId) ?? index.views[0];
	const offeredModes = activeView ? viewModes(activeView) : ENTITY_MODES;
	const counts = useMemo(
		() => layerCounts(index, matchResult),
		[index, matchResult],
	);
	const shownKey =
		shownLayers(
			offeredModes,
			subset ? MODE_LAYERS.popcorns : state.layers,
			counts,
		)?.join() ?? "";
	const { entityMode, hiddenTypes, shown } = useMemo(() => {
		const shown = shownKey ? (shownKey.split(",") as NodeType[]) : null;
		const mode = shown ? modeFor(offeredModes, shown) : null;
		return {
			entityMode: mode ?? offeredModes[0] ?? "popcorns",
			hiddenTypes: mode
				? MODE_LAYERS[mode].filter((type) => !shown?.includes(type))
				: [],
			shown,
		};
	}, [offeredModes, shownKey]);
	const keptPopcornIds = mapPopcornIds(index, matchResult, shown);
	const mapIndex = useMemo(
		() =>
			subset ??
			(keptPopcornIds
				? buildIndex(keepPopcorns(artifact, keptPopcornIds))
				: index),
		[artifact, index, keptPopcornIds, subset],
	);
	// Why a type is not shown, for the toggle and the bar.
	const locale = i18n.locale;
	const layerNotes = useMemo(() => {
		const limit = new Intl.NumberFormat(locale).format(SCREEN_ITEM_MAX);
		const notes = new Map<NodeType, string>();
		for (const [type, why] of overLimitLayers(offeredModes, shown, counts)) {
			notes.set(
				type,
				why === "together"
					? t`Over ${limit} cards together: switch a type off or filter the map`
					: type === "popcorn"
						? t`Over ${limit} Popcorns: filter the map to see them`
						: type === "conversation"
							? t`Over ${limit} conversations: filter the map to see them`
							: t`Over ${limit} projects: filter the map to see them`,
			);
		}
		return notes;
	}, [counts, locale, offeredModes, shown]);
	const droppedLayer =
		!subset &&
		offeredLayers(offeredModes).find(
			(type) => state.layers.includes(type) && !shown?.includes(type),
		);
	const screenNote =
		shown === null
			? (layerNotes.get(offeredLayers(offeredModes)[0] ?? "popcorn") ?? null)
			: droppedLayer
				? (layerNotes.get(droppedLayer) ?? null)
				: null;

	const engineView = useMemo<EngineView>(() => {
		let selectedId: string | null = null;
		let highlightIds: ReadonlySet<string> = EMPTY_SET;
		let linkedIds: ReadonlySet<string> = EMPTY_SET;
		let focusIds: ReadonlySet<string> | null = null;
		let spotlightIds: readonly string[] = EMPTY_IDS;
		let highlightEdges: readonly HighlightEdge[] = EMPTY_EDGES;
		let belowHorizon: "dim" | "hide" = "dim";

		if (state.selection.type === "popcorn") {
			selectedId = state.selection.id;
			const p = index.popcorns.get(state.selection.id);
			if (p) {
				// Its conversation and that conversation's Popcorns lit, its links lit faintly.
				const set = new Set<string>(
					index.conversationMembers.get(p.conversationId),
				);
				set.add(p.conversationId);
				set.delete(p.id);
				const linked = new Set<string>();
				for (const edge of [...p.echoes, ...p.mstNeighbors]) {
					if (!set.has(edge.id)) linked.add(edge.id);
				}
				highlightIds = set;
				linkedIds = linked;
			}
		} else if (state.selection.type === "conversation") {
			selectedId = state.selection.id;
			const c = index.conversations.get(state.selection.id);
			if (c) {
				const set = new Set<string>(c.popcornIds);
				if (entityMode === "conversations" || entityMode === "both") {
					for (const edge of c.similar) set.add(edge.id);
				}
				if (c.projectId && entityMode === "projects") set.add(c.projectId);
				highlightIds = set;
			}
		} else if (state.selection.type === "project") {
			// A project lights its conversations and their Popcorns.
			selectedId = state.selection.id;
			const set = new Set<string>();
			for (const cid of index.projectMembers.get(state.selection.id) ?? []) {
				set.add(cid);
				for (const pid of index.conversationMembers.get(cid) ?? [])
					set.add(pid);
			}
			highlightIds = set;
		} else if (state.selection.type === "none" && !userPickedView) {
			const chapter = artifact.chapters[state.chapter];
			if (chapter && state.viewId === chapter.viewId) {
				const { stage } = chapter;
				spotlightIds = stage.spotlightIds;
				highlightEdges = stage.highlightEdges;
				belowHorizon = stage.belowHorizon;
				if (stage.focusIds.length > 0 || stage.highlightThemeId) {
					const set = new Set<string>(stage.focusIds);
					if (stage.highlightThemeId) {
						const members = index.themeMembers.get(stage.highlightThemeId);
						if (members) {
							for (const id of members.popcorns) set.add(id);
							for (const id of members.conversations) set.add(id);
						}
					}
					focusIds = set;
				}
			}
		}

		if (subset && state.selection.type !== "popcorn") {
			// All the cards belong to this group. No phantom spokes from a hidden parent.
			selectedId = null;
			highlightIds = EMPTY_SET;
		}
		const matchIds = subset ? null : matchResult ? matchResult.all : null;

		// A selection outside the matches would be hidden by the grid: show the map instead.
		// A selected Popcorn brings its links into the arrangement, after the matches.
		const arranging =
			state.arranged &&
			matchIds !== null &&
			(selectedId === null || matchIds.has(selectedId));

		return {
			arrangeIds: arranging
				? linkedIds.size > 0
					? new Set([...matchIds, ...linkedIds])
					: matchIds
				: null,
			belowHorizon,
			captions: embedded && (viewId === "mst" || viewId === "connections"),
			colorBy: state.colorBy,
			compactPoints: embedded,
			entityMode: entityMode,
			focusIds,
			hiddenTypes,
			highlightEdges,
			highlightIds,
			linkedIds,
			matchIds,
			refitOnResize: embedded,
			selectedId,
			spotlightIds,
			viewId,
		};
	}, [
		artifact.chapters,
		embedded,
		index.conversationMembers,
		index.conversations,
		index.popcorns,
		index.projectMembers,
		index.themeMembers,
		matchResult,
		state.arranged,
		state.chapter,
		state.colorBy,
		entityMode,
		hiddenTypes,
		state.selection,
		state.viewId,
		subset,
		viewId,
		userPickedView,
	]);

	const handleEntityModeChange = useCallback((mode: EntityMode) => {
		dispatch({ mode, type: "SET_ENTITY_MODE" });
	}, []);

	// A press acts on what the map shows, so turning a type on or off always changes the map.
	const handleToggleLayer = useCallback(
		(layer: NodeType) => {
			dispatch({
				layers: toggleLayer(offeredModes, shown ?? [], layer),
				type: "SET_LAYERS",
			});
		},
		[offeredModes, shown],
	);

	const handleViewChange = useCallback((viewId: ViewId) => {
		setUserPickedView(true);
		dispatch({
			colorBy: lastUserColorByRef.current,
			type: "SET_VIEW",
			viewId,
		});
		setCamera({ type: "fit_all" });
	}, []);

	// A choice in the shared presentation bar is explicit. If this layout
	// only draws one type (e.g. Kinds), move to one that can show the choice.
	const showContent = (mode: EntityMode, focus?: Selection) => {
		const supports = (modes: readonly EntityMode[]) =>
			modeFor(modes, MODE_LAYERS[mode]) !== null;
		const view = index.viewById.get(state.viewId);
		if (!view || !supports(viewModes(view))) {
			const compatible = index.views.find((v) => supports(viewModes(v)));
			if (compatible) handleViewChange(compatible.id);
		}
		dispatch({ focus, mode, type: "SET_ENTITY_MODE" });
		if (focus?.type === "conversation" || focus?.type === "popcorn") {
			setCamera({ id: focus.id, type: "closeup" });
		} else if (focus?.type === "none") {
			setCamera({ type: "fit_all" });
		}
	};

	const handleColorByChange = useCallback((colorBy: ColorBy) => {
		lastUserColorByRef.current = colorBy;
		dispatch({ colorBy, type: "SET_COLOR_BY" });
	}, []);

	const handleArrangedChange = useCallback((arranged: boolean) => {
		dispatch({ arranged, type: "SET_ARRANGED" });
	}, []);

	const handleHoverNode = useCallback((id: string | null) => {
		engineRef.current?.setExternalHover(id);
	}, []);

	const handleSelect = useCallback((selection: Selection) => {
		dispatch({ selection, type: "SELECT" });
		// Opening a theme or a conversation colours the map by it, so its members stand out.
		if (
			selection.type === "theme" ||
			selection.type === "conversation" ||
			selection.type === "project"
		) {
			lastUserColorByRef.current = selection.type;
			dispatch({ colorBy: selection.type, type: "SET_COLOR_BY" });
		}
		if (selection.type === "popcorn" || selection.type === "conversation") {
			setCamera({ id: selection.id, type: "closeup" });
		} else if (selection.type === "theme" || selection.type === "project") {
			setCamera({ type: "fit_all" });
		}
	}, []);

	const handleCanvasSelect = useCallback(
		(id: string | null) => {
			if (id === null) {
				// Empty map releases what holds it, as "Show all" does, and shows all of it.
				const holding = state.selection.type !== "none" || matchResult !== null;
				dispatch({ type: "CLEAR_SELECTION" });
				if (holding) {
					dispatch({ type: "CLEAR_FILTERS" });
					setCamera({ type: "fit_all" });
					return;
				}
				const chapter = artifact.chapters[state.chapter];
				if (!userPickedView && chapter && state.viewId === chapter.viewId) {
					setCamera({ type: "fit_all" });
				}
				return;
			}
			const nodeType = index.typeOf.get(id);
			if (
				nodeType === "popcorn" ||
				nodeType === "conversation" ||
				nodeType === "project"
			) {
				handleSelect({ id, type: nodeType });
				return;
			}
			if (index.themes.has(id)) {
				handleSelect({ id, type: "theme" });
			}
		},
		[
			artifact.chapters,
			handleSelect,
			index.themes,
			index.typeOf,
			matchResult,
			state.chapter,
			state.selection.type,
			state.viewId,
			userPickedView,
		],
	);

	const handleChapterChange = useCallback(
		(target: number | null) => {
			const chapterIndex = target ?? 0;
			const chapter = artifact.chapters[chapterIndex];
			if (!chapter) return;
			setAtCover(target === null);
			setUserPickedView(false);
			dispatch({
				chapter,
				index: chapterIndex,
				resultIds:
					target === null ? undefined : savedViewNodes(artifact, chapter),
				type: "SET_CHAPTER",
			});
			setCamera({ type: "fit_all" });
		},
		[artifact],
	);

	const handleUpdateFilters = useCallback((patch: Partial<Filters>) => {
		dispatch({ patch, type: "UPDATE_FILTERS" });
	}, []);

	const handleClearFilters = useCallback(() => {
		dispatch({ type: "CLEAR_FILTERS" });
		setCamera({ type: "fit_all" });
	}, []);

	const handleSurprise = useCallback(() => {
		// Pick only among the types on the map (a project is never picked).
		const pool: EntityMode = shown?.includes("popcorn")
			? shown.includes("conversation")
				? "both"
				: "popcorns"
			: "conversations";
		const activeMatches = matchResult
			? pool === "popcorns"
				? matchResult.popcorns
				: pool === "conversations"
					? matchResult.conversations
					: matchResult.all
			: null;
		const currentId =
			state.selection.type === "popcorn" ||
			state.selection.type === "conversation"
				? state.selection.id
				: null;
		const picked = pickSurprise({
			currentId,
			entityMode: pool,
			index,
			matchIds: activeMatches,
			positions: engineRef.current?.positions() ?? new Map(),
			recentThemes: recentThemesRef.current,
			reportKey,
			seen: isolated ? localSeen.current : undefined,
		});
		if (!picked) return;
		const pickedType = index.typeOf.get(picked.id);
		const nextSelection: Selection =
			pickedType === "conversation"
				? { id: picked.id, type: "conversation" }
				: { id: picked.id, type: "popcorn" };
		handleSelect(nextSelection);
	}, [
		handleSelect,
		index,
		matchResult,
		reportKey,
		shown,
		state.selection,
		isolated,
	]);

	const handleShowWholeMap = useCallback(() => {
		setUserPickedView(true);
		dispatch({ type: "SHOW_WHOLE_MAP" });
		setCamera({ type: "fit_all" });
		engineRef.current?.fitAll();
	}, []);

	const handleFit = useCallback(() => {
		engineRef.current?.fitAll();
	}, []);

	const handleZoomIn = useCallback(() => {
		engineRef.current?.zoomBy(1.3);
	}, []);

	const handleZoomOut = useCallback(() => {
		engineRef.current?.zoomBy(1 / 1.3);
	}, []);

	const handleCameraUpdate = useCallback(({ k }: { k: number }) => {
		zoomFeed.current.k = k;
		zoomFeed.current.write?.(k);
	}, []);

	const activeViewName = activeView ? viewLabel(activeView) : state.viewId;
	const canvasLabel = t`Interactive report map showing ${artifact.popcorns.length} Popcorns and ${artifact.conversations.length} conversations in ${activeViewName} view`;

	const liveAnnouncement = useMemo(() => {
		const parts: string[] = [];
		if (state.selection.type === "popcorn") {
			const p = index.popcorns.get(state.selection.id);
			if (p) {
				parts.push(t`Selected ${kindLabel(p.kind)} ${p.code}: ${p.phrase}`);
			}
		} else if (state.selection.type === "conversation") {
			const c = index.conversations.get(state.selection.id);
			if (c) {
				parts.push(t`Selected conversation ${c.code}: ${conversationTitle(c)}`);
			}
		} else if (state.selection.type === "theme") {
			const th = index.themes.get(state.selection.id);
			if (th) {
				parts.push(t`Selected theme: ${th.title}`);
			}
		} else if (state.selection.type === "project") {
			const pr = index.projects.get(state.selection.id);
			if (pr) {
				const name = pr.name || pr.code;
				parts.push(t`Selected project: ${name}`);
			}
		}
		if (matchResult) {
			parts.push(
				t`Showing ${matchResult.popcorns.size} Popcorns and ${matchResult.conversations.size} conversations`,
			);
		}
		return parts.join(". ");
	}, [
		index.conversations,
		index.popcorns,
		index.projects,
		index.themes,
		matchResult,
		state.selection,
	]);

	const animate = hasPaintedRef.current && !prefersReducedMotion();

	// On a map holding only some Popcorns, the others' ids point at their conversations.
	const mapView = useMemo<EngineView>(() => {
		if (mapIndex === index) return engineView;
		const at = onMap(index, mapIndex);
		const all = (ids: Iterable<string>) => new Set([...ids].map(at));
		return {
			...engineView,
			focusIds: engineView.focusIds && all(engineView.focusIds),
			highlightEdges: engineView.highlightEdges
				.map((e) => ({ ...e, a: at(e.a), b: at(e.b) }))
				.filter((e) => e.a !== e.b),
			highlightIds: all(engineView.highlightIds),
			linkedIds: engineView.linkedIds && all(engineView.linkedIds),
			selectedId: engineView.selectedId && at(engineView.selectedId),
			spotlightIds: [...all(engineView.spotlightIds)],
		};
	}, [engineView, index, mapIndex]);
	const mapCamera = useMemo<DisplayCamera | undefined>(
		() =>
			subset &&
			camera?.type !== "manual" &&
			(camera?.type !== "closeup" || !subset.popcorns.has(camera.id))
				? { type: "fit_all" }
				: camera?.type === "closeup" && mapIndex !== index
					? { ...camera, id: onMap(index, mapIndex)(camera.id) }
					: camera,
		[camera, index, mapIndex, subset],
	);

	const presentation = usePresentationCamera(
		engineRef,
		mapView,
		mapCamera,
		!!reader,
	);
	const header = (
		<TopBar
			onViewChange={handleViewChange}
			portalHref={portalHref}
			title={reportTitle(artifact.meta.title)}
			topBarActions={topBarActions}
			viewId={viewId}
			views={index.views}
		/>
	);
	const map = (settings?: ReactNode, stage?: ReactNode) => (
		<section className={classes.stage}>
			<div className={classes.canvasArea}>
				{stage ?? (
					<MapCanvas
						animate={animate}
						camera={mapCamera}
						engineRef={handleEngineRef}
						index={mapIndex}
						label={
							subset
								? t`Map of the selected ${subset.popcorns.size} Popcorns`
								: canvasLabel
						}
						onCamera={handleCameraUpdate}
						onMove={presentation.moved}
						onSelect={handleCanvasSelect}
						view={mapView}
					/>
				)}
			</div>

			{screenNote ? (
				<p className={bar.note} data-testid="report-v2-screen-note">
					{screenNote}
				</p>
			) : null}

			<div
				aria-label={t`Map controls`}
				className={bar.bar}
				data-embedded={embedded || undefined}
				data-alternate={!!stage || undefined}
				role="toolbar"
			>
				{settings}
				<LegendFilter
					arranged={state.arranged}
					colorBy={state.colorBy}
					filters={state.filters}
					index={index}
					matchResult={matchResult}
					onArrangedChange={stage ? undefined : handleArrangedChange}
					onClearFilters={handleClearFilters}
					onColorByChange={handleColorByChange}
					onHoverTheme={handleHoverNode}
					onSelectProject={(id) => handleSelect({ id, type: "project" })}
					onSelectConversation={(id) =>
						handleSelect({ id, type: "conversation" })
					}
					onSelectTheme={(id) => handleSelect({ id, type: "theme" })}
					onUpdateFilters={handleUpdateFilters}
				/>
				{subset && (
					<Button
						size="xs"
						px="sm"
						color="gray"
						className="shrink-0"
						data-testid="report-v2-leave-tree"
						onClick={() => handleCanvasSelect(null)}
					>{t`Show the whole map`}</Button>
				)}
				{!embedded && (
					<EntityToggle
						layers={offeredLayers(offeredModes)}
						notes={layerNotes}
						onToggle={handleToggleLayer}
						shown={shown}
					/>
				)}

				{!stage && (
					<Hud
						onFit={() => {
							handleFit();
							presentation.moved?.();
						}}
						onZoomIn={() => {
							handleZoomIn();
							presentation.moved?.();
						}}
						onZoomOut={() => {
							handleZoomOut();
							presentation.moved?.();
						}}
						zoomFeed={zoomFeed}
					/>
				)}
			</div>
		</section>
	);
	const rail = (
		<Rail
			activeChapter={atCover ? null : state.chapter}
			backDepth={state.back.length}
			entityMode={entityMode}
			index={index}
			onBack={() => dispatch({ type: "BACK" })}
			onBackToStory={() => dispatch({ type: "CLEAR_SELECTION" })}
			onChapterChange={handleChapterChange}
			onEntityModeChange={handleEntityModeChange}
			onHoverNode={handleHoverNode}
			onSelect={handleSelect}
			onShowWholeMap={handleShowWholeMap}
			onSurprise={handleSurprise}
			renderTranscript={renderTranscript}
			selection={state.selection}
		/>
	);
	const content = reader ? (
		reader.render({
			camera: presentation.current,
			canCombine: offeredModes.includes("both") && modeFits("both", counts),
			chapter: atCover ? null : state.chapter,
			follow: (position) => {
				if (!isolated) return;
				setAtCover(position.atCover);
				setUserPickedView(position.picked);
				dispatch({ state: position.state, type: "FOLLOW" });
				setCamera(position.camera);
			},
			index,
			layouts: index.views.map((view) => ({
				id: view.id,
				label:
					view.id === "mst"
						? t`Connections`
						: view.type === "frames" && !view.title
							? t`By conversation`
							: viewLabel(view),
			})),
			map,
			matches: playIds,
			picked: userPickedView,
			rail,
			setEntity: showContent,
			setView: handleViewChange,
			shown,
			state,
			viewId,
		})
	) : (
		<>
			{header}
			{notice ? <div className={classes.notice}>{notice}</div> : null}
			<div className={classes.workspace}>
				{map()}
				<div className={classes.railSlot}>{rail}</div>
			</div>
		</>
	);
	return (
		<div
			className={classes.shell}
			data-present={embedded || undefined}
			data-testid="report-v2-root"
		>
			{content}
			<div
				aria-atomic="true"
				aria-live="polite"
				className={classes.srOnly}
				data-testid="report-v2-live-region"
			>
				{liveAnnouncement}
			</div>
		</div>
	);
}
