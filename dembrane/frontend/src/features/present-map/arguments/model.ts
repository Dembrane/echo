import { t } from "@lingui/core/macro";
import type {
	ArgumentDetail,
	EvidenceGroup,
	MapGraphData,
} from "@/components/map/data/adapter";
import type { MapGraphNode, MapRelation } from "@/components/map/types";
import type { PilotConversation } from "@/features/report-v2/contract/present-map.gen";
import { marker, type Piece } from "../presentation/sequence";

/** The stage reads just a Piece. The inspector retains the typed revision,
 * the original arguments in a consolidation, and the sources of each one. */
export interface ArgumentPiece extends Piece {
	node: MapGraphNode;
	detail: ArgumentDetail;
	evidence: EvidenceGroup[];
	placed: boolean;
}

/** The two authorised host APIs identify the same source differently.
 * Match the project-scoped conversationNodeId from reports/src/v2/keys.
 * No names, array offsets or fuzzy matches. Never used by a room. */
export async function conversationKeys(projectId: string, graph: MapGraphData) {
	const keys = new Map<string, string>();
	const sources = new Set(
		graph.allNodes.flatMap((node) => node.metadata.conversationIds),
	);
	if (!globalThis.crypto?.subtle) return keys;
	const encoder = new TextEncoder();
	await Promise.all(
		[...sources].map(async (id) => {
			const bytes = encoder.encode(`${projectId}:${id}:conversation`);
			const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
			const key = btoa(String.fromCharCode(...hash.slice(0, 9)))
				.replace(/\+/g, "-")
				.replace(/\//g, "_");
			keys.set(id, key);
		}),
	);
	return keys;
}

export function argumentPieces(
	graph: MapGraphData,
	keys: ReadonlyMap<string, string>,
	sources?: readonly PilotConversation[],
): ArgumentPiece[] {
	const included = sources && new Set(sources.map((c) => c.id));
	const stale = new Set(graph.stale.map((r) => r.revisionId));
	const placed = new Set(graph.placedNodes.map((n) => n.id));
	const pieces: ArgumentPiece[] = [];
	for (const node of graph.allNodes) {
		const { id, metadata } = node;
		const detail = graph.objectsById.get(id)?.detail;
		if (
			!detail ||
			(detail.type !== "argument" && detail.type !== "deduplicated_argument")
		)
			continue;
		if (
			!detail.statement.trim() ||
			stale.has(id) ||
			detail.consolidation?.members.some((m) => stale.has(m.revisionId))
		)
			continue;
		const evidence = graph.evidenceById.get(id) ?? [];
		// A composite that cites an excluded source cannot be safely split.
		const ids = new Set([
			...metadata.conversationIds,
			...evidence.map((g) => g.conversationId),
			...(detail.consolidation?.members.flatMap((m) =>
				m.evidence.map((g) => g.conversationId),
			) ?? []),
		]);
		if (
			included &&
			(!ids.size ||
				[...ids].some((source) => !included.has(keys.get(source) ?? "")))
		)
			continue;
		const claim = metadata.epistemicKind === "claim";
		pieces.push({
			at: metadata.createdAt ?? "",
			detail,
			evidence,
			group: claim ? "claim" : "argument",
			id,
			label: claim ? t`Claim` : t`Argument`,
			marker: marker(claim ? 3 : 4),
			node,
			placed: placed.has(id),
			text: detail.statement,
		});
	}
	return pieces;
}

export function relatedArguments(
	item: ArgumentPiece,
	visible: readonly ArgumentPiece[],
	relations: readonly MapRelation[],
) {
	const linked = new Map<string, MapRelation>();
	for (const relation of relations) {
		if (relation.source === item.id) linked.set(relation.target, relation);
		if (relation.target === item.id) linked.set(relation.source, relation);
	}
	const sources = new Set(item.evidence.map((g) => g.conversationId));
	const result: { item: ArgumentPiece; relation?: MapRelation }[] = [];
	for (const peer of visible) {
		if (
			peer.id === item.id ||
			item.detail.consolidation?.members.some((m) => m.revisionId === peer.id)
		)
			continue;
		const relation = linked.get(peer.id);
		if (relation || peer.evidence.some((g) => sources.has(g.conversationId)))
			result.push({ item: peer, relation });
	}
	return result.sort((a, b) => Number(!!b.relation) - Number(!!a.relation));
}
