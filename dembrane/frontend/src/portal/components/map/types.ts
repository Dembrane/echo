import type { ReceiptKind } from "@/lib/api";

/** One approved Popcorn on the map. `GET /verify/receipt/shared/map` (platform `receipt/map.ts`). */
export interface PopcornMapNode {
	/** Opaque. Not a popcorn id, not derived from anything a client can reverse. */
	id: string;
	kind: ReceiptKind;
	phrase: string;
	/** From the caller's conversation. */
	mine: boolean;
	/** Null for other tables' nodes while the server keeps their quotes back. */
	quote: string | null;
	/** The conversation's creation day, "YYYY-MM-DD" in UTC. Never a time. */
	date: string | null;
}

export interface PopcornMapEdge {
	source: string;
	target: string;
	/** Cosine distance, 0 to 1. */
	distance: number;
}

export interface PopcornMapView {
	/** Sorted by id, so the order says nothing about who said what. */
	nodes: PopcornMapNode[];
	/** A spanning tree: nodes.length - 1 edges, or none below two nodes. */
	edges: PopcornMapEdge[];
	/** Sorted node pairs for local search. Absent on older maps or without stored vectors. */
	pairs?: string;
	/** A point to focus when this receipt fills the map, if one is available. */
	focus: string | null;
	/** The project has more approved Popcorns than the map shows. */
	capped: boolean;
	/** "own" when the host switched cross-pollination off: only the caller's Popcorns are on the map. */
	scope: "project" | "own";
}
