import { RECEIPT_KINDS, type ReceiptKind } from "../contract/contract.gen";
import type {
	ConversationNode,
	EntityMode,
	IndexEdge,
	MapIndex,
	MapSource,
	Measure,
	NodeType,
	PopcornNode,
	ReportProject,
	Theme,
	ViewId,
	ViewSpec,
} from "../types";

/** The building blocks a view offers, in its declared order. */
export function viewModes(view: ViewSpec): readonly EntityMode[] {
	return view.entityModes;
}

function collectTreeEdges(
	nodes: ReadonlyArray<{
		id: string;
		mstNeighbors: ReadonlyArray<{ id: string; distance: number }>;
	}>,
	validIds: ReadonlySet<string>,
): IndexEdge[] {
	const seen = new Set<string>();
	const edges: IndexEdge[] = [];
	for (const node of nodes) {
		for (const neighbor of node.mstNeighbors) {
			if (!validIds.has(neighbor.id)) continue;
			if (node.id >= neighbor.id) continue;
			const key = `${node.id}\0${neighbor.id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			edges.push({
				a: node.id,
				b: neighbor.id,
				distance: neighbor.distance,
			});
		}
	}
	edges.sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
	return edges;
}

/**
 * Builds the pure lookup index used by layouts, engine, filters and rail views.
 * Runs once per artifact.
 */
export function buildIndex<T extends MapSource>(
	artifact: T,
): MapIndex & { artifact: T } {
	const isHost = "host" in artifact && artifact.host !== undefined;

	const popcorns = new Map<string, PopcornNode>();
	const conversations = new Map<string, ConversationNode>();
	const themes = new Map<string, Theme>();
	const projects = new Map<string, ReportProject>();
	const typeOf = new Map<string, NodeType>();
	const byCode = new Map<string, string>();
	for (const note of artifact.graph?.nodes ?? [])
		typeOf.set(note.id, "popcorn");

	for (const project of artifact.projects ?? []) {
		projects.set(project.id, project);
		typeOf.set(project.id, "project");
	}

	for (const conv of artifact.conversations) {
		conversations.set(conv.id, conv);
		typeOf.set(conv.id, "conversation");
		byCode.set(conv.code, conv.id);
	}

	for (const pop of artifact.popcorns) {
		popcorns.set(pop.id, pop);
		typeOf.set(pop.id, "popcorn");
		if (pop.code) byCode.set(pop.code, pop.id);
	}

	for (const theme of artifact.themes) {
		themes.set(theme.id, theme);
	}

	const popcornIdSet = new Set(popcorns.keys());
	const conversationIdSet = new Set(conversations.keys());

	const popcornEdges = collectTreeEdges(artifact.popcorns, popcornIdSet);
	const conversationEdges = collectTreeEdges(
		artifact.conversations,
		conversationIdSet,
	);

	const themeMembers = new Map<
		string,
		{ popcorns: string[]; conversations: string[] }
	>();
	for (const theme of artifact.themes) {
		themeMembers.set(theme.id, {
			conversations: theme.conversationIds.filter((id) =>
				conversationIdSet.has(id),
			),
			popcorns: theme.popcornIds.filter((id) => popcornIdSet.has(id)),
		});
	}

	const kindBuckets = new Map<ReceiptKind, string[]>();
	for (const pop of artifact.popcorns) {
		const list = kindBuckets.get(pop.kind);
		if (list) list.push(pop.id);
		else kindBuckets.set(pop.kind, [pop.id]);
	}
	const kindMembers = new Map<ReceiptKind, string[]>();
	for (const kind of RECEIPT_KINDS) {
		const ids = kindBuckets.get(kind);
		if (ids && ids.length > 0) {
			kindMembers.set(kind, ids);
		}
	}

	const conversationMembers = new Map<string, string[]>();
	for (const conv of artifact.conversations) {
		conversationMembers.set(
			conv.id,
			conv.popcornIds.filter((id) => popcornIdSet.has(id)),
		);
	}

	const projectMembers = new Map<string, string[]>();
	const projectEdges: IndexEdge[] = [];
	for (const conv of artifact.conversations) {
		if (!conv.projectId || !projects.has(conv.projectId)) continue;
		const list = projectMembers.get(conv.projectId);
		if (list) list.push(conv.id);
		else projectMembers.set(conv.projectId, [conv.id]);
		const [a, b] =
			conv.projectId < conv.id
				? [conv.projectId, conv.id]
				: [conv.id, conv.projectId];
		projectEdges.push({ a, b, distance: 0.5 });
	}

	const search = new Map<string, string>();
	for (const conv of artifact.conversations) {
		const parts: string[] = [conv.code];
		if (conv.title) parts.push(conv.title);
		if (conv.summary) parts.push(conv.summary);
		search.set(conv.id, parts.join(" ").toLowerCase());
	}
	for (const pop of artifact.popcorns) {
		const conv = conversations.get(pop.conversationId);
		const parts: string[] = [pop.code, pop.phrase];
		if (isHost && pop.quote) parts.push(pop.quote);
		if (conv?.title) parts.push(conv.title);
		search.set(pop.id, parts.join(" ").toLowerCase());
	}

	const views = artifact.views;
	const viewById = new Map<ViewId, ViewSpec>();
	for (const view of views) {
		viewById.set(view.id, view);
	}

	const measures = new Map<string, Measure>();
	for (const measure of artifact.measures) {
		measures.set(measure.id, measure);
	}

	return {
		artifact,
		byCode,
		conversationEdges,
		conversationMembers,
		conversations,
		isHost,
		kindMembers,
		measures,
		popcornEdges,
		popcorns,
		projectEdges,
		projectMembers,
		projects,
		search,
		themeMembers,
		themes,
		typeOf,
		viewById,
		views,
	};
}
