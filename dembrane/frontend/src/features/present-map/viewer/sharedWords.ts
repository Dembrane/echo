import {
	type LexicalDocument,
	sparseLexicalVectors,
	tokenize,
} from "@/features/report-v2/contract/lexical.gen";
import { STOP } from "@/features/report-v2/contract/popcorn-stopwords.gen";
import type { ConversationNode, PopcornNode } from "@/features/report-v2/types";

// Use the original phrase-to-passage stop list before weighting. Keep the
// published Report Map vectors intact. Only new interactive links use this.
export const content = (s: string) => tokenize(s).filter((w) => !STOP.has(w));

export function wordVectors(docs: readonly LexicalDocument[]) {
	return sparseLexicalVectors(
		docs.map((d) => ({
			parts: d.parts.map((part) => ({
				...part,
				text: content(part.text).join(" "),
			})),
		})),
		{ keepShared: docs.length <= 3 },
	);
}

interface Entry {
	id: string;
	mstNeighbors: { id: string; distance: number }[];
}

/**
 * The same TF-IDF as Report map, over only the words available on this screen.
 * Prim's algorithm with a posting list per term. Start a new tree at distance 1
 * instead of drawing a relationship where no words match. No dense all-pairs
 * table or embedding service is required when the host changes the selection.
 */
export function connectWords(entries: Entry[], docs: LexicalDocument[]) {
	if (entries.length < 2) return;
	const { vectors } = wordVectors(docs);
	const postings = new Map<string, [number, number][]>();
	for (const [i, vector] of vectors.entries()) {
		for (const [word, weight] of vector) {
			const list = postings.get(word) ?? [];
			list.push([i, weight]);
			postings.set(word, list);
		}
	}
	const n = entries.length;
	const best = new Float64Array(n);
	const scores = new Float64Array(n);
	const parent = new Int32Array(n).fill(-1);
	const used = new Uint8Array(n);
	for (let k = 0; k < n; k++) {
		let from = -1;
		for (let j = 0; j < n; j++) {
			if (!used[j] && (from < 0 || best[j] > best[from])) from = j;
		}
		const item = entries[from];
		const to = entries[parent[from]];
		if (to) {
			const distance = Math.max(0, 1 - best[from]);
			item.mstNeighbors.push({ distance, id: to.id });
			to.mstNeighbors.push({ distance, id: item.id });
		}
		used[from] = 1;
		scores.fill(0);
		for (const [word, value] of vectors[from]) {
			for (const [j, weight] of postings.get(word) ?? []) {
				if (!used[j]) scores[j] += value * weight;
			}
		}
		for (let j = 0; j < n; j++) {
			if (scores[j] > best[j]) {
				best[j] = scores[j];
				parent[j] = from;
			}
		}
	}
}

export function linkIndex(
	points: PopcornNode[],
	conversations: ConversationNode[],
) {
	const byId = new Map(points.map((p) => [p.id, p.phrase]));
	const part = (text: string) => ({ text, weight: 1 });
	connectWords(
		points,
		points.map((p) => ({ parts: [part(p.phrase)] })),
	);
	connectWords(
		conversations,
		conversations.map((c) => ({
			parts: [
				part(c.title),
				// With points, the summary field previews the lead phrase. Only
				// standalone conversations have an independent, approved summary.
				...(!c.popcornIds.length && c.summary ? [part(c.summary)] : []),
				...c.popcornIds.map((id) => part(byId.get(id) ?? "")),
			],
		})),
	);
}

/** Give people a way to check a connection, without suggesting the speakers agree. */
export function wordsInCommon(first: string, second: string) {
	const other = new Set(content(second));
	return [...new Set(content(first).filter((word) => other.has(word)))].sort(
		(a, b) => b.length - a.length,
	);
}
