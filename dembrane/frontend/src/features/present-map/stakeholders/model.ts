/** How a group is evidenced: its people spoke, others named it, or a language model inferred it. */
export type Rung = "voiced" | "named" | "inferred" | "unknown";

/** One project's existing stakeholder results, as Analysis hands them over. IDs are opaque
 * and local to this payload: they key the views and are never shown. */
export interface StakeholderData {
	conversationCount: number;
	stakeholders: Array<{ id: string; name: string; rung: Rung }>;
	relations: Array<{
		id: string;
		between: [string, string];
		label: string;
		quoteIds: string[];
	}>;
	quotes: Array<{ id: string; conversationId: string; text: string }>;
}

export type Relation = StakeholderData["relations"][number];
export type Quote = StakeholderData["quotes"][number];

/** One pair of groups with at least one relationship. `a` comes before `b` in `stakeholders`. */
export interface Cell {
	key: string;
	a: number;
	b: number;
	relations: Relation[];
	quotes: Quote[];
	/** Distinct conversations among the cited passages, the number the cell prints. */
	conversations: number;
	/** A passage cited here is cited for another pair too. */
	shared: boolean;
}

export const pairKey = (x: string, y: string) =>
	x < y ? `${x}\u001f${y}` : `${y}\u001f${x}`;

export function buildCells(data: StakeholderData) {
	const index = new Map(data.stakeholders.map((g, i) => [g.id, i]));
	const quotes = new Map(data.quotes.map((q) => [q.id, q]));
	const cells = new Map<string, Cell>();
	// Which pairs cite each passage: one remark can stand behind several cells.
	const pairsOf = new Map<string, Set<string>>();
	for (const relation of data.relations) {
		const i = index.get(relation.between[0]);
		const j = index.get(relation.between[1]);
		if (i === undefined || j === undefined || i === j) continue;
		const [a, b] = i < j ? [i, j] : [j, i];
		const key = pairKey(data.stakeholders[a].id, data.stakeholders[b].id);
		const cell = cells.get(key) ?? {
			a,
			b,
			conversations: 0,
			key,
			quotes: [],
			relations: [],
			shared: false,
		};
		cells.set(key, cell);
		cell.relations.push(relation);
		for (const id of relation.quoteIds) {
			const quote = quotes.get(id);
			if (!quote || cell.quotes.includes(quote)) continue;
			cell.quotes.push(quote);
			pairsOf.set(id, (pairsOf.get(id) ?? new Set()).add(key));
		}
	}
	for (const cell of cells.values()) {
		cell.conversations = new Set(cell.quotes.map((q) => q.conversationId)).size;
		cell.shared = cell.quotes.some((q) => (pairsOf.get(q.id)?.size ?? 0) > 1);
	}
	// A neutral number per conversation, in the order the passages arrive.
	const conversationNo = new Map<string, number>();
	for (const q of data.quotes)
		if (!conversationNo.has(q.conversationId))
			conversationNo.set(q.conversationId, conversationNo.size + 1);
	return { cells, conversationNo, pairsOf };
}
