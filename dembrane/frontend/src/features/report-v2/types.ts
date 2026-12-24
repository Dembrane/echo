/**
 * The interfaces between Report v2.1's model, layout, engine and UI (builder spec 5.1 to 5.6).
 * Shared by every part of the feature; change them only together with their users.
 */
import type { ReactNode } from "react";
import type { Tier } from "@/components/map/cards/camera";
import type {
	Camera as ChapterCamera,
	ColorBy,
	ConversationNode,
	Dimension,
	EntityMode,
	GroupDimension,
	HighlightEdge,
	Measure,
	PopcornNode,
	PublicReportV2Artifact,
	ReceiptKind,
	ReportProject,
	ReportV2Artifact,
	ScoreDimension,
	Stage,
	Theme,
	TimeDimension,
	ViewId,
	ViewSpec,
} from "./contract/contract.gen";
import type { LinkKind } from "./contract/present-map.gen";
import type { TagTokenName } from "./engine/tokens";

export type {
	ChapterCamera,
	ColorBy,
	ConversationNode,
	Dimension,
	EntityMode,
	GroupDimension,
	HighlightEdge,
	Measure,
	PopcornNode,
	ReceiptKind,
	ReportProject,
	ScoreDimension,
	Stage,
	Theme,
	Tier,
	TimeDimension,
	ViewId,
	ViewSpec,
};

/**
 * Which building blocks the map shows: Popcorns, Conversations, or "both" (Conversations with
 * their Popcorns). A view offers a subset (`viewModes(view)` in model/index.ts); a chapter's
 * stage names one of them.
 *
 * Card fill (`ColorBy`, the contract's string): "theme", "conversation", "kind", "none" or
 * "category:<measure id>" (a categories measure's buckets).
 */

/** What the viewer renders: the host artifact, or the public projection (no `host`, no quotes). */
export type AnyArtifact = ReportV2Artifact | PublicReportV2Artifact;

/** A project node exists only on a map of 2+ projects (decision B). */
export type NodeType = "popcorn" | "conversation" | "project";

/** A tree edge, once per pair, with `a < b` by id. */
export interface IndexEdge {
	a: string;
	b: string;
	distance: number;
}

/** Display-only cards can take part in the same layout without acquiring
 * a fictional conversation, approval, or evidence record. */
export interface MapNote {
	id: string;
	phrase: string;
	label: string;
	icon: string;
	tint: TagTokenName;
}

export interface MapLink extends IndexEdge {
	id: string;
	color?: string;
	dashed?: boolean;
	keyword: string;
}

export interface NoteGraph {
	/** Target aspect ratio for packing independent components. */
	aspect?: number;
	nodes: MapNote[];
	links: MapLink[];
}

/** MapCanvas needs the nodes and views, independently of any report or chapters. */
export type MapSource = Pick<
	AnyArtifact,
	"popcorns" | "conversations" | "themes" | "measures" | "projects" | "views"
> & {
	/** Stack groups side by side, starting another column under the same heading after this many points. */
	maxRowsPerColumn?: number;
	graph?: NoteGraph;
	/** Keep each group on one axis, with its title above it even when zoomed out. */
	fitColumnTitles?: boolean;
	/** When each card already names the conversation, omit its enclosing frame. */
	standaloneConversations?: boolean;
	/** Direct time-bin membership when the source provides days without linking people or conversations. */
	timeMembers?: ReadonlyMap<string, readonly string[]>;
};

/** Reports also have the full artifact for their story, rail and authoring tools. */
export interface ReportIndex extends MapIndex {
	artifact: AnyArtifact;
}

/** Lookups built once by `buildIndex` (model/index.ts). Safe to send to a layout worker. */
export interface MapIndex {
	artifact: MapSource;
	/** True when the artifact carries host-only material (`host` is present). */
	isHost: boolean;
	popcorns: ReadonlyMap<string, PopcornNode>;
	conversations: ReadonlyMap<string, ConversationNode>;
	themes: ReadonlyMap<string, Theme>;
	/** A map of 2+ projects: its projects, in the artifact's order. Empty otherwise. */
	projects: ReadonlyMap<string, ReportProject>;
	/** Node type by id, for every building block. */
	typeOf: ReadonlyMap<string, NodeType>;
	/** "04.2" and "04" to node ids. */
	byCode: ReadonlyMap<string, string>;
	popcornEdges: readonly IndexEdge[];
	conversationEdges: readonly IndexEdge[];
	/** Theme id to its Popcorn ids and Conversation ids. */
	themeMembers: ReadonlyMap<
		string,
		{ popcorns: string[]; conversations: string[] }
	>;
	/** Kind to Popcorn ids, kinds in RECEIPT_KINDS order, only kinds present. */
	kindMembers: ReadonlyMap<ReceiptKind, string[]>;
	/** Conversation id to its Popcorn ids, in code order. */
	conversationMembers: ReadonlyMap<string, string[]>;
	/** Project id to its conversation ids, in code order. */
	projectMembers: ReadonlyMap<string, string[]>;
	/** One edge from each project to each of its conversations. */
	projectEdges: readonly IndexEdge[];
	/** Lowercase text a query matches against, per node id. */
	search: ReadonlyMap<string, string>;
	/** The artifact's views, in its order. */
	views: readonly ViewSpec[];
	viewById: ReadonlyMap<ViewId, ViewSpec>;
	/** Measure id to measure. */
	measures: ReadonlyMap<string, Measure>;
}

/**
 * One group of a resolved dimension (`resolveGroups` in model/dimensions.ts), for the layouts,
 * the legend and the colours. Keys "_none" ("Not placed") and "_small" ("Smaller groups") are
 * named by the engine.
 */
export interface Group {
	/** Theme id, kind, conversation id, tag, demographic value, bucket id, bin key, "_none", "_small". */
	key: string;
	/** A data string (tag, bucket label, demographic value); null when the engine names it. */
	label: string | null;
	themeId?: string;
	kind?: ReceiptKind;
	timeKey?: string;
	popcornIds: string[];
	conversationIds: string[];
}

export interface MapPoint {
	x: number;
	y: number;
	/** Below a tension or triangle view's horizon. */
	below?: boolean;
}

/** One node placed in one layout and building block. Map units, card centre. */
export interface LaidOutNode extends MapPoint {
	id: string;
	type: NodeType;
	/** False for the other building block's nodes, which sit on their parent or centre. */
	shown: boolean;
}

/** What a layout draws besides cards. Text is formatted by the engine through `EngineLabels`. */
export type Guide =
	| {
			type: "column";
			/** A single row with screen-sized labels. The index spaces out very dense dates. */
			axisIndex?: number;
			x: number;
			y: number;
			w: number;
			h: number;
			/** Map units from the column top to the first card row: the header's room. */
			headerH: number;
			/** A theme column. */
			themeId?: string;
			/** A kind column. */
			kind?: ReceiptKind;
			/** A data label (tag, bucket, demographic value); null or absent when the engine names it. */
			label?: string | null;
			/** A timeline column: the bin key, formatted by `EngineLabels.timeBin`. */
			timeKey?: string;
			/** Any other group's key ("_none", "_small", a tag, a bucket id). */
			groupKey?: string;
			counts: { popcorns: number; conversations: number };
	  }
	| {
			/** A matrix row or column header, in its own rectangle, never over a card. */
			type: "header";
			axis: "x" | "y";
			x: number;
			y: number;
			w: number;
			h: number;
			label: string | null;
			themeId?: string;
			kind?: ReceiptKind;
			timeKey?: string;
			groupKey?: string;
			counts: { popcorns: number; conversations: number };
	  }
	| {
			/** A matrix cell: a 1 px rule, never filled, with its count at the top right. */
			type: "cell";
			x: number;
			y: number;
			w: number;
			h: number;
			count: number;
	  }
	| {
			/** The triangle's dashed outline through its three true corners: a (top), b, c. */
			type: "triangle";
			vertices: [MapPoint, MapPoint, MapPoint];
	  }
	| {
			type: "frame";
			x: number;
			y: number;
			w: number;
			h: number;
			/** Map units from the frame top to the first card row: the header's room. */
			headerH: number;
			conversationId: string;
	  }
	| {
			/** A tension histogram bucket: the cards that share one score, framed together. */
			type: "bucket";
			x: number;
			y: number;
			w: number;
			h: number;
	  }
	| { type: "axis"; x1: number; y1: number; x2: number; y2: number }
	| {
			type: "horizon";
			x1: number;
			y1: number;
			x2: number;
			y2: number;
			label: string;
	  }
	| {
			type: "pole";
			x: number;
			y: number;
			label: string;
			align: "start" | "center" | "end";
	  };

export interface Bounds {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

/** One layout in one building block. Every node of both types has a position. */
export interface LaidOut {
	nodes: ReadonlyMap<string, LaidOutNode>;
	guides: readonly Guide[];
	/** Of the shown nodes' cards and the guides. */
	bounds: Bounds;
	/** Tree edges are drawn: true only in a `tree` view. */
	showEdges: boolean;
}

/**
 * One map-unit rectangle per spotlit card when a story chapter enlarges its cards
 * (`spotlightPlacements` in engine/spotlight.ts): centre and scale of the card box.
 */
export interface SpotlightPlacement {
	x: number;
	y: number;
	scale: number;
}

/**
 * Output of `computeLayouts(index, boxes)`: every view the artifact has, in each building block
 * the view offers (`viewModes(view)`); a mode the view does not offer is absent.
 */
export type Layouts = ReadonlyMap<
	ViewId,
	Readonly<Partial<Record<EntityMode, LaidOut>>>
>;

/** Text the canvas draws that is not in the artifact, in the reader's language. */
export interface EngineLabels {
	/** "24 Popcorns · 14 conversations" */
	counts: (popcorns: number, conversations: number) => string;
	kind: (kind: ReceiptKind) => string;
	/** The title of a conversation without one: "Conversation 04". */
	untitledConversation: (code: string) => string;
	/** Host only: the meta line's mark on a Popcorn not approved yet. */
	notVerified: string;
	/** The theme's title as the artifact holds it. */
	theme: (themeId: string) => string;
	/** A time bin key: a day, "Week 47", a month, or "Conversation 04". */
	timeBin: (key: string) => string;
	/** "Not placed" and "Smaller groups". */
	group: (key: "_none" | "_small") => string;
}

/** What the engine shows; set by the UI on every change (7.3). */
export interface EngineView {
	/** Highlights a single explicit relationship without moving the camera. */
	selectedLink?: string | null;
	/** Show the words on the card under the pointer at overview scale. */
	captions?: boolean;
	/** Keep the words on narrow point cards when there is no space for a header. */
	compactPoints?: boolean;
	/** Reapply an automatic camera on resize until a manual gesture takes over. */
	refitOnResize?: boolean;
	/** Draw dots at overview zoom and accent this set consistently across views. */
	markers?: ReadonlySet<string>;
	/** What a tree edge stands for, by `pairKey`. An edge without a kind is a plain line. */
	linkKinds?: ReadonlyMap<string, LinkKind>;
	entityMode: EntityMode;
	/** Types of card the building block places but the reader switched off. */
	hiddenTypes?: readonly NodeType[];
	viewId: ViewId;
	selectedId: string | null;
	/** Lit without being selected: a conversation's Popcorns, a Popcorn's conversation. */
	highlightIds: ReadonlySet<string>;
	/** Lit faintly: a selected Popcorn's links (tree neighbours and echoes). */
	linkedIds?: ReadonlySet<string>;
	/** Filter result; null when no filter is active. */
	matchIds: ReadonlySet<string> | null;
	/** The story chapter's focus; null outside the story. */
	focusIds: ReadonlySet<string> | null;
	/**
	 * The chapter's spotlit cards. The engine enlarges these cards (with `focusIds` when the
	 * map is zoomed out) so their own text is readable. Empty outside the story.
	 */
	spotlightIds: readonly string[];
	/** Pairs drawn emphasised in any view, with an optional label. Empty outside the story. */
	highlightEdges: readonly HighlightEdge[];
	/** Nodes with `below`: drawn dimmed, or not drawn, hit or fitted. "dim" outside the story. */
	belowHorizon: "dim" | "hide";
	colorBy: ColorBy;
	/**
	 * "Arrange matches": these nodes leave the layout for a readable grid
	 * (`arrangeMatches` in layout/arrange.ts) and the camera fits them. Null otherwise.
	 */
	arrangeIds: ReadonlySet<string> | null;
}

/** A temporary reading position. A story keeps its semantic chapter camera.
 * The room follows a relative zoom, never the presenter's screen pixels. */
export interface ManualCamera {
	type: "manual";
	zoom: number;
	x: number;
	y: number;
	anchor?: string;
}
export type DisplayCamera = ChapterCamera | ManualCamera;

export interface MapEngine {
	mount(canvas: HTMLCanvasElement, iconHost: HTMLElement): void;
	destroy(): void;
	setData(index: MapIndex, layouts: Layouts, labels: EngineLabels): void;
	setView(
		view: EngineView,
		opts?: { animate?: boolean; camera?: DisplayCamera },
	): void;
	readingPosition?(): { camera: DisplayCamera; moving: boolean } | null;
	fitAll(animate?: boolean): void;
	zoomBy(factor: number): void;
	resize(): void;
	refreshTokens(): void;
	on(event: "select", cb: (id: string | null) => void): () => void;
	on(event: "camera", cb: (c: { k: number; tier: Tier }) => void): () => void;
	/** A rail item under the pointer: drawn as hovered on the map, null clears it. */
	setExternalHover(id: string | null): void;
	/** Positions in the current layout, for "Surprise me". */
	positions(): ReadonlyMap<string, { x: number; y: number }>;
}

/** Props of `ui/MapCanvas.tsx`: the React wrapper around one `MapEngine`. */
export interface MapCanvasProps {
	/** Non-interactive room display, with larger labels for reading at a distance. */
	projector?: boolean;
	/** Override the vocabulary for a host surface that calls Popcorns key points. */
	pointLabels?: Pick<EngineLabels, "counts" | "kind">;
	/** User panning or zooming, excluding programmed camera moves. */
	onMove?: () => void;
	index: MapIndex;
	view: EngineView;
	/** Applied with the next view change; a chapter's camera. */
	camera?: DisplayCamera;
	/** Animate the next view change (false for the first paint and reduced motion). */
	animate?: boolean;
	onSelect: (id: string | null) => void;
	onCamera?: (c: { k: number; tier: Tier }) => void;
	/** Receives the engine once mounted, for the HUD and "Surprise me". */
	engineRef?: (engine: MapEngine | null) => void;
	/** The canvas's accessible label, with the counts. */
	label: string;
}

export type Selection =
	| { type: "none" } // rail: Story
	| { type: "theme"; id: string } // rail: Theme
	| { type: "popcorn"; id: string } // rail: Popcorn
	| { type: "conversation"; id: string } // rail: Conversation
	| { type: "project"; id: string } // rail: Project
	| { type: "kind"; id: ReceiptKind }; // rail: Kind

/** A Popcorn the participant approved, or one still pending; a conversation on approved or host text. */
export type Verification = "verified" | "unverified";

export interface Filters {
	/** A projected selection contains only result ids. The host's search stays private. */
	resultIds?: readonly string[];
	themeIds: string[];
	kinds: ReceiptKind[];
	conversationIds: string[];
	/** Project ids; a node matches through its conversation's project. */
	projectIds: string[];
	tags: string[];
	/** Categories buckets; a node matches when its assignment in that measure is the bucket. */
	buckets: { measureId: string; bucketId: string }[];
	/** Host only. */
	verification: Verification[];
	query: string;
}

export interface ViewState {
	/** The building block last asked for by a chapter, a link or the rail. */
	entityMode: EntityMode;
	/**
	 * The types of card the reader switched on, finest first. A mode sets them (MODE_LAYERS);
	 * the map shows those that fit on the screen (shownLayers in model/screen.ts).
	 */
	layers: readonly NodeType[];
	viewId: ViewId;
	selection: Selection;
	/** Isolate this group until the reader changes view, layers or filters. */
	treeGroup?: string;
	/** Earlier selections, newest last, at most 8. "Back" pops one. */
	back: Selection[];
	filters: Filters;
	/** The active story chapter's index. */
	chapter: number;
	colorBy: ColorBy;
	/** "Arrange matches" is on: only meaningful while a filter is active. */
	arranged: boolean;
}

/** A presenter can change the framing while keeping the same Map, story,
 * camera, links, filters and active selection as a report reader. */
export interface ReportFrame {
	state: ViewState;
	atCover: boolean;
	picked: boolean;
	camera?: DisplayCamera;
}
export interface ReportSurface {
	index: ReportIndex;
	state: ViewState;
	chapter: number | null;
	viewId: ViewId;
	/** The actual cards on the map, after layout and size constraints. */
	shown: readonly NodeType[] | null;
	canCombine: boolean;
	matches: ReadonlySet<string> | null;
	layouts: { id: ViewId; label: string }[];
	setView: (id: ViewId) => void;
	map: (settings?: ReactNode, stage?: ReactNode) => ReactNode;
	rail: ReactNode;
	picked: boolean;
	camera?: DisplayCamera;
	follow: (position: ReportFrame) => void;
	setEntity: (entity: EntityMode, focus?: Selection) => void;
}

/** `<ReportV2>`: the whole report from one artifact (7.1). Fetches nothing itself. */
export interface ReportV2Props {
	artifact: AnyArtifact;
	/** Extra presentation controls can use the current filters, chapter and selection.
	 * The room runs with its own data and must never write the URL or storage. */
	reader?: {
		mode: "room" | "dashboard" | "public";
		render: (surface: ReportSurface) => ReactNode;
	};
	/** Host only: renders a conversation's full transcript, given its database id. */
	renderTranscript?: (conversationDbId: string) => ReactNode;
	/** Scopes "Surprise me"'s seen list in localStorage: the report id, or "harness". */
	reportKey: string;
	/** A node code to open first; `#node=` in the URL wins over it. */
	initialNodeCode?: string;
	initialEntityMode?: EntityMode;
	initialViewId?: ViewId;
	/** The story chapter to open first (harness `?chapter=`). */
	initialChapter?: number;
	/** Public page: the portal link ("Add your voice"), the page's one filled pill. */
	portalHref?: string | null;
	/** Dashboard: actions and notices for the top bar (Share, Generate again). */
	topBarActions?: ReactNode;
	/** Shown above the map: the dashboard's withdrawn or built-without-AI notice. */
	notice?: ReactNode;
}
