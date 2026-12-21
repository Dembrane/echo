import type {
	StakeholderRung as Rung,
	StakeholderData,
} from "@/features/report-v2/contract/present-map.gen";
import { content } from "../viewer/sharedWords";
export type { StakeholderData, Rung };
export type Relation = StakeholderData["relations"][number];
export type Quote = StakeholderData["quotes"][number];

/** One pair of groups with at least one relationship. `a` comes before `b` in `stakeholders`. */
export interface Cell {
	key: string;
	a: number;
	b: number;
	relations: Relation[];
	quotes: Quote[];
	/** Distinct conversations behind the relationship, available in the detail. */
	conversations: number;
	/** A passage cited here is cited for another pair too. */
	shared: boolean;
}

export const pairKey = (x: string, y: string) =>
	x < y ? `${x}\u001f${y}` : `${y}\u001f${x}`;

/** Older analyses have a description only. Prefer a word that also occurs
 * in a cited passage, excluding the two names already printed on the axes.
 * The display spelling always comes from the label, never from the transcript. */
function keywordFromLabel(label: string, quotes: Quote[], names: string[]) {
	const title = label.trim();
	if (!title) return;
	if (title.length <= 18 && title.split(/\s+/).length <= 2) return title;
	const groupNames = new Set(names.flatMap(content));
	const passageWords = new Set(quotes.flatMap((q) => content(q.text)));
	const candidates = (title.match(/\p{L}[\p{L}\p{M}]*/gu) ?? []).flatMap(
		(segment) => {
			if (segment.length > 20) return [];
			const key = content(segment)[0];
			return key && !groupNames.has(key) ? [{ key, segment }] : [];
		},
	);
	return (
		candidates.find((c) => passageWords.has(c.key)) ??
		candidates.find((c) => c.key.length >= 4) ??
		candidates[0]
	)?.segment;
}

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
		const [only] = cell.relations;
		if (
			cell.relations.length === 1 &&
			!only.keyword &&
			cell.quotes.length &&
			only.quoteIds.every((id) => quotes.has(id))
		) {
			const keyword = keywordFromLabel(only.label, cell.quotes, [
				data.stakeholders[cell.a].name,
				data.stakeholders[cell.b].name,
			]);
			if (keyword) cell.relations = [{ ...only, keyword }];
		}
	}
	return { cells, pairsOf };
}
