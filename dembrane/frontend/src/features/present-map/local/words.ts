import { cosineDistanceGuarded } from "@/components/map/graph/mst";
import {
	type GeometryResult,
	registerGeometryResult,
} from "@/components/map/layout/geometryResult";
import type { MapGraphNode } from "@/components/map/types";
import type { MapIndex } from "@/features/report-v2/types";
import type { Piece } from "../presentation/sequence";
import { content, wordVectors } from "../viewer/sharedWords";

/** Project only words in this view. The worker takes equal-sized vectors.
 * Cap the dimensions by shared weight so even a page of long summaries
 * has bounded cost. A term with no match cannot create an attraction. */
export function localNodes(
	items: Piece[],
	index: MapIndex,
	allowed?: ReadonlySet<string> | null,
): MapGraphNode[] {
	const { vectors } = wordVectors(
		items.map((item) => {
			const conversation = index.conversations.get(item.id);
			const parts = [item.text];
			if (conversation) {
				if (
					!conversation.popcornIds.length &&
					conversation.summary &&
					conversation.summary !== item.text
				) {
					parts.push(conversation.summary);
				}
				for (const id of conversation.popcornIds) {
					const point = index.popcorns.get(id);
					if (point && (!allowed || allowed.has(id))) parts.push(point.phrase);
				}
			}
			return { parts: parts.map((text) => ({ text, weight: 1 })) };
		}),
	);
	const weights = new Map<string, number>();
	const first = new Map<string, number>();
	for (const vector of vectors) {
		for (const [word, weight] of vector) {
			const previous = first.get(word);
			if (previous === undefined) first.set(word, weight);
			else weights.set(word, (weights.get(word) ?? previous) + weight);
		}
	}
	const vocabulary = [...weights]
		.sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
		.slice(0, 256);
	return items.map(({ id, group, text, at }, i) => ({
		embedding: vocabulary.length
			? vocabulary.map(([word]) => vectors[i]?.get(word) ?? 0)
			: [0],
		id,
		label: text,
		metadata: {
			conversationIds: [group],
			conversationSlots: [Number(index.conversations.get(group)?.code) || 1],
			createdAt: at || null,
			factCheckEligible: false,
			kind: "argument",
			objectId: id,
			objectType: "popcorn",
			quotes: [],
			revisionId: id,
			sizeScale: index.conversations.has(id) ? 1.4 : 1,
		},
	}));
}

/** A lexical map often has fewer than k actual neighbours. The renderer
 * resolves the tree and neighbours as a unit, so register this projection
 * separately rather than mutating the geometry shared by other views. */
export function lexicalGeometry(
	raw: GeometryResult,
	nodes: ReadonlyMap<string, MapGraphNode>,
): GeometryResult {
	const nnLinks = raw.neighbours.nnLinks.filter(({ source, target }) => {
		const a = nodes.get(source);
		const b = nodes.get(target);
		return a && b && cosineDistanceGuarded(a.embedding, b.embedding) < 1;
	});
	if (nnLinks.length === raw.neighbours.nnLinks.length) return raw;
	return registerGeometryResult({
		...raw,
		mstEdges: [...raw.mstEdges],
		neighbours: { ...raw.neighbours, nnLinks },
	});
}

// Keep the original spelling, including accents. Only join consecutive
// words with whitespace between them, never across a sentence boundary.
function occurrences(text: string) {
	const terms = new Map<string, string>();
	let previous: { key: string; start: number; end: number } | undefined;
	for (const match of text.matchAll(/[\p{L}\p{M}]+/gu)) {
		const [word] = match;
		const [key] = content(word);
		if (!key) {
			previous = undefined;
			continue;
		}
		if (!terms.has(key)) terms.set(key, word);
		const start = match.index ?? 0;
		const end = start + word.length;
		if (previous && /^\s+$/u.test(text.slice(previous.end, start))) {
			terms.set(`${previous.key} ${key}`, text.slice(previous.start, end));
		}
		previous = { end, key, start };
	}
	return terms;
}

/** Repeated wording specific to the group comes first. The same phrase
 * repeated by one speaker still contributes only one match per item. */
export function termFrequency(labels: readonly string[]) {
	const counts = new Map<string, number>();
	for (const text of labels) {
		for (const key of occurrences(text).keys())
			counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return { counts, size: labels.length };
}

export function sharedWording(
	labels: readonly string[],
	corpus?: ReturnType<typeof termFrequency>,
): string | undefined {
	const terms = new Map<string, { word: string; count: number }>();
	for (const label of labels) {
		for (const [key, word] of occurrences(label)) {
			const term = terms.get(key);
			if (term) term.count++;
			else terms.set(key, { count: 1, word });
		}
	}
	// Surface one literal phrase, never a list of unrelated keywords.
	// A single word needs stronger support than a repeated phrase.
	let best: { score: number; word: string } | undefined;
	for (const [key, { word, count }] of terms) {
		const pair = key.includes(" ");
		if (
			count < 2 ||
			count < (pair ? labels.length / 3 : (2 * labels.length) / 3)
		)
			continue;
		const all = corpus?.counts.get(key) ?? count;
		if (
			corpus &&
			corpus.size > labels.length &&
			count * corpus.size <= all * labels.length
		)
			continue;
		const weight = corpus ? Math.log(1 + corpus.size / (all + 1)) : 1;
		const score = count * weight * (pair ? 2 : 1);
		if (
			!best ||
			score > best.score ||
			(score === best.score && word.length > best.word.length)
		)
			best = { score, word };
	}
	return best?.word;
}
