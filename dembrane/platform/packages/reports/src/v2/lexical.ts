/**
 * Word vectors without AI (architecture 5.2).
 *
 * Lowercases, strips diacritics, splits on non-letters, drops tokens under 3 characters and
 * tokens present in more than half of the documents, weights by inverse document frequency,
 * and L2-normalises each document vector.
 */

export interface WeightedTextPart {
  readonly text: string;
  readonly weight: number;
}

export interface LexicalDocument {
  readonly parts: readonly WeightedTextPart[];
}

/** Lowercase, strip diacritics, split on non-letters, drop tokens shorter than 3 chars. */
export function tokenize(text: string): string[] {
  const cleaned = text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  const out: string[] = [];
  for (const part of cleaned.split(/[^\p{L}]+/u)) {
    if (part.length >= 3) out.push(part);
  }
  return out;
}

/** L2-normalise a vector. Returns a zero vector unchanged when its norm is 0. */
export function normaliseVector(v: readonly number[]): number[] {
  let sumSq = 0;
  for (const x of v) sumSq += x * x;
  const norm = Math.sqrt(sumSq);
  if (norm === 0 || !Number.isFinite(norm)) return v.map(() => 0);
  return v.map((x) => x / norm);
}

/**
 * Computes unit-length TF-IDF vectors for a corpus of weighted documents.
 *
 * A Popcorn's document has its phrase at weight 1 and its parent conversation's title and
 * summary at weight 0.3; a conversation without Popcorns has its title and summary at weight 1.
 */
export function lexicalVectors(docs: readonly LexicalDocument[]): number[][] {
  const { vocab, vectors } = sparseLexicalVectors(docs);
  return vectors.map((vector) => vocab.map((token) => vector.get(token) ?? 0));
}

/** The interactive Map needs the same weights, but only visits shared words. */
export function sparseLexicalVectors(
  docs: readonly LexicalDocument[],
  { keepShared = false } = {},
): { vocab: string[]; vectors: Map<string, number>[] } {
  const n = docs.length;
  if (n === 0) return { vocab: [], vectors: [] };

  const termFreqs: Map<string, number>[] = [];
  const docFreq = new Map<string, number>();

  for (const doc of docs) {
    const tf = new Map<string, number>();
    for (const part of doc.parts) {
      if (part.weight <= 0 || !part.text) continue;
      for (const token of tokenize(part.text)) {
        tf.set(token, (tf.get(token) ?? 0) + part.weight);
      }
    }
    termFreqs.push(tf);
    for (const token of tf.keys()) {
      docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
    }
  }

  // Drop tokens present in more than half of the documents (removes function words in any language).
  const half = n / 2;
  let vocab = [...docFreq.entries()]
    .filter(([, df]) => keepShared || df <= half)
    .map(([token]) => token);

  // Degenerate tiny corpus fallback: if every token appeared in more than half the docs, keep all.
  if (vocab.length === 0) {
    vocab = [...docFreq.keys()];
  }
  vocab.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const idf = vocab.map((token) => {
    const df = docFreq.get(token) ?? 1;
    return Math.log((n + 1) / (df + 1)) + 1;
  });

  const indexOf = new Map(vocab.map((token, i) => [token, i]));
  const vectors = termFreqs.map((tf) => {
    // Keep the summation order of the original dense vectors.
    const terms = [...tf.keys()].filter((token) => indexOf.has(token)).sort();
    const raw = terms.map((token) => (tf.get(token) ?? 0) * (idf[indexOf.get(token) ?? 0] ?? 1));
    const values = normaliseVector(raw);
    return new Map(terms.map((token, i) => [token, values[i] ?? 0]));
  });
  return { vocab, vectors };
}
