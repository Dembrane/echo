import type { EntityMode, ReportIndex } from "../types";

export interface SurpriseCandidate {
	id: string;
	/** null: a Popcorn in none of the above. */
	themeId: string | null;
}

export interface SurpriseOptions {
	index: ReportIndex;
	entityMode: EntityMode;
	/** Active filter matches for the active building block, or null for all nodes. */
	matchIds: ReadonlySet<string> | null;
	reportKey: string;
	/** An ephemeral viewing session keeps its history only in memory. */
	seen?: Set<string>;
	currentId: string | null;
	/** Recent themes visited, newest last. */
	recentThemes: readonly string[];
	/** Positions in the current layout, from MapEngine.positions(). */
	positions: ReadonlyMap<string, { x: number; y: number }>;
	/** Optional override for tests. */
	getRandomValues?: (array: Uint32Array) => Uint32Array;
}

export function seenStorageKey(reportKey: string): string {
	return `report_v2_seen_${reportKey}`;
}

export function readSeenIds(reportKey: string): Set<string> {
	try {
		if (typeof window === "undefined" || !window.localStorage) {
			return new Set();
		}
		const raw = window.localStorage.getItem(seenStorageKey(reportKey));
		if (!raw) return new Set();
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return new Set();
		return new Set(parsed.filter((v): v is string => typeof v === "string"));
	} catch {
		return new Set();
	}
}

export function writeSeenIds(
	reportKey: string,
	ids: ReadonlySet<string>,
): void {
	try {
		if (typeof window === "undefined" || !window.localStorage) return;
		window.localStorage.setItem(
			seenStorageKey(reportKey),
			JSON.stringify(Array.from(ids)),
		);
	} catch {
		// Private mode or storage disabled.
	}
}

/**
 * Uniform random integer in [0, count) using crypto.getRandomValues with rejection sampling.
 */
export function randomIndex(
	count: number,
	getRandomValues?: (array: Uint32Array) => Uint32Array,
): number {
	if (count <= 1) return 0;
	const fill =
		getRandomValues ??
		(typeof globalThis.crypto !== "undefined" &&
		typeof globalThis.crypto.getRandomValues === "function"
			? (arr: Uint32Array) => globalThis.crypto.getRandomValues(arr)
			: null);
	if (!fill) {
		return Math.floor(Math.random() * count);
	}
	const maxUint32 = 0x1_0000_0000;
	const limit = Math.floor(maxUint32 / count) * count;
	const buf = new Uint32Array(1);
	for (;;) {
		fill(buf);
		const value = buf[0] ?? 0;
		if (value < limit) {
			return value % count;
		}
	}
}

function buildPool(
	index: ReportIndex,
	entityMode: EntityMode,
	matchIds: ReadonlySet<string> | null,
): SurpriseCandidate[] {
	let items: SurpriseCandidate[];
	if (entityMode === "popcorns") {
		items = index.artifact.popcorns.map((p) => ({
			id: p.id,
			themeId: p.themeId,
		}));
	} else if (entityMode === "conversations") {
		items = index.artifact.conversations.map((c) => ({
			id: c.id,
			themeId: c.primaryThemeId,
		}));
	} else {
		items = [
			...index.artifact.popcorns.map((p) => ({
				id: p.id,
				themeId: p.themeId,
			})),
			...index.artifact.conversations.map((c) => ({
				id: c.id,
				themeId: c.primaryThemeId,
			})),
		];
	}

	if (!matchIds) return items;
	return items.filter((item) => matchIds.has(item.id));
}

function applyThemeSpacing(
	candidates: readonly SurpriseCandidate[],
	recentThemes: readonly string[],
): SurpriseCandidate[] {
	for (const count of [3, 2]) {
		if (recentThemes.length === 0) break;
		const avoid = new Set(recentThemes.slice(-count));
		const filtered = candidates.filter(
			(c) => c.themeId === null || !avoid.has(c.themeId),
		);
		if (filtered.length > 0) return filtered;
	}
	return [...candidates];
}

function preferFarthest(
	candidates: readonly SurpriseCandidate[],
	currentId: string | null,
	positions: ReadonlyMap<string, { x: number; y: number }>,
): SurpriseCandidate[] {
	if (!currentId || candidates.length <= 1) return [...candidates];
	const origin = positions.get(currentId);
	if (!origin) return [...candidates];

	const withDist = candidates.map((c) => {
		const pos = positions.get(c.id);
		if (!pos) return { candidate: c, distSq: Number.POSITIVE_INFINITY };
		const dx = pos.x - origin.x;
		const dy = pos.y - origin.y;
		return { candidate: c, distSq: dx * dx + dy * dy };
	});

	withDist.sort((a, b) => b.distSq - a.distSq);
	const keep = Math.max(1, Math.ceil(withDist.length * 0.65));
	return withDist.slice(0, keep).map((entry) => entry.candidate);
}

/**
 * Picks a surprising unseen node in the active building block and records it as seen.
 */
export function pickSurprise(
	options: SurpriseOptions,
): SurpriseCandidate | null {
	const pool = buildPool(options.index, options.entityMode, options.matchIds);
	if (pool.length === 0) return null;

	const seen = options.seen ?? readSeenIds(options.reportKey);
	let unseen = pool.filter((item) => !seen.has(item.id));

	if (unseen.length === 0) {
		for (const item of pool) {
			seen.delete(item.id);
		}
		unseen = pool;
	}

	// Avoid picking the currently selected node again when there are other choices.
	if (options.currentId && unseen.length > 1) {
		const withoutCurrent = unseen.filter(
			(item) => item.id !== options.currentId,
		);
		if (withoutCurrent.length > 0) {
			unseen = withoutCurrent;
		}
	}

	const themeSpaced = applyThemeSpacing(unseen, options.recentThemes);
	const farPool = preferFarthest(
		themeSpaced,
		options.currentId,
		options.positions,
	);
	const chosen = farPool[randomIndex(farPool.length, options.getRandomValues)];
	if (!chosen) return null;

	seen.add(chosen.id);
	if (!options.seen) writeSeenIds(options.reportKey, seen);
	return chosen;
}
