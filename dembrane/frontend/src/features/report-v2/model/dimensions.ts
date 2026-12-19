import {
	GROUP_NONE,
	GROUP_SMALL,
	RECEIPT_KINDS,
	type ReceiptKind,
} from "../contract/contract.gen";
import type {
	Group,
	GroupDimension,
	MapIndex,
	ScoreDimension,
	TimeDimension,
} from "../types";

const KIND_RANK = new Map<string, number>(
	RECEIPT_KINDS.map((kind, idx) => [kind, idx]),
);

interface MutableGroup {
	key: string;
	label: string | null;
	themeId?: string;
	kind?: ReceiptKind;
	timeKey?: string;
	popcornIds: string[];
	conversationIds: string[];
	popSeen: Set<string>;
	convSeen: Set<string>;
}

function createBucket(
	map: Map<string, MutableGroup>,
	key: string,
	init: Omit<
		MutableGroup,
		"key" | "popcornIds" | "conversationIds" | "popSeen" | "convSeen"
	>,
): MutableGroup {
	const existing = map.get(key);
	if (existing) return existing;
	const created: MutableGroup = {
		conversationIds: [],
		convSeen: new Set(),
		key,
		popcornIds: [],
		popSeen: new Set(),
		...init,
	};
	map.set(key, created);
	return created;
}

function addPopcorn(bucket: MutableGroup, id: string): void {
	if (bucket.popSeen.has(id)) return;
	bucket.popSeen.add(id);
	bucket.popcornIds.push(id);
}

function addConversation(bucket: MutableGroup, id: string): void {
	if (bucket.convSeen.has(id)) return;
	bucket.convSeen.add(id);
	bucket.conversationIds.push(id);
}

function toGroup(bucket: MutableGroup): Group {
	return {
		conversationIds: bucket.conversationIds,
		key: bucket.key,
		label: bucket.label,
		popcornIds: bucket.popcornIds,
		...(bucket.themeId !== undefined ? { themeId: bucket.themeId } : {}),
		...(bucket.kind !== undefined ? { kind: bucket.kind } : {}),
		...(bucket.timeKey !== undefined ? { timeKey: bucket.timeKey } : {}),
	};
}

function resolveTimeGroups(index: MapIndex, dim: TimeDimension): Group[] {
	const placedConvs = new Set<string>();
	const placedPops = new Set<string>();
	const groups: Group[] = [];

	for (const bin of dim.bins) {
		const convIds: string[] = [];
		const convSeen = new Set<string>();
		const popIds: string[] = [];
		const popSeen = new Set<string>();

		for (const pid of index.artifact.timeMembers?.get(bin.key) ?? []) {
			if (!index.popcorns.has(pid) || placedPops.has(pid)) continue;
			popSeen.add(pid);
			placedPops.add(pid);
			popIds.push(pid);
		}
		for (const cid of bin.conversationIds) {
			if (!index.conversations.has(cid) || convSeen.has(cid)) continue;
			convSeen.add(cid);
			placedConvs.add(cid);
			convIds.push(cid);

			const members = index.conversationMembers.get(cid) ?? [];
			for (const pid of members) {
				if (popSeen.has(pid)) continue;
				popSeen.add(pid);
				placedPops.add(pid);
				popIds.push(pid);
			}
		}

		groups.push({
			conversationIds: convIds,
			key: bin.key,
			label: null,
			popcornIds: popIds,
			timeKey: bin.key,
		});
	}

	const noneConvs: string[] = [];
	const nonePops: string[] = [];
	for (const conv of index.artifact.conversations) {
		if (!placedConvs.has(conv.id)) noneConvs.push(conv.id);
	}
	for (const pop of index.artifact.popcorns) {
		if (!placedPops.has(pop.id)) nonePops.push(pop.id);
	}

	if (noneConvs.length > 0 || nonePops.length > 0) {
		groups.push({
			conversationIds: noneConvs,
			key: GROUP_NONE,
			label: null,
			popcornIds: nonePops,
		});
	}

	return groups;
}

/**
 * Resolves a group or time dimension into ordered groups for layouts, legend and colours.
 *
 * - A Popcorn's group by `tag` or `demographic` is its conversation's.
 * - A conversation with several tags appears in each tag's group.
 * - A conversation's group by `theme` is its `primaryThemeId`; by `kind` it has none;
 *   by `category` it is the measure's assignment for it.
 * - Keys in `merged` fold into `_small`; nodes with no group go to `_none` (drawn last).
 */
export function resolveGroups(
	index: MapIndex,
	dim: GroupDimension | TimeDimension,
): Group[] {
	if (dim.kind === "time") {
		return resolveTimeGroups(index, dim);
	}

	const merged = new Set(dim.merged ?? []);
	const buckets = new Map<string, MutableGroup>();

	const ensureSpecial = (key: typeof GROUP_NONE | typeof GROUP_SMALL) =>
		createBucket(buckets, key, { label: null });

	switch (dim.by) {
		case "theme": {
			for (const pop of index.artifact.popcorns) {
				const themeId = pop.themeId;
				if (themeId && index.themes.has(themeId)) {
					const target = merged.has(themeId)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, themeId, {
								label: null,
								themeId,
							});
					addPopcorn(target, pop.id);
				} else {
					addPopcorn(ensureSpecial(GROUP_NONE), pop.id);
				}
			}
			for (const conv of index.artifact.conversations) {
				if (index.themes.has(conv.primaryThemeId)) {
					const target = merged.has(conv.primaryThemeId)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, conv.primaryThemeId, {
								label: null,
								themeId: conv.primaryThemeId,
							});
					addConversation(target, conv.id);
				} else {
					addConversation(ensureSpecial(GROUP_NONE), conv.id);
				}
			}
			break;
		}

		case "kind": {
			for (const pop of index.artifact.popcorns) {
				const target = merged.has(pop.kind)
					? ensureSpecial(GROUP_SMALL)
					: createBucket(buckets, pop.kind, {
							kind: pop.kind,
							label: null,
						});
				addPopcorn(target, pop.id);
			}
			break;
		}

		case "conversation": {
			for (const conv of index.artifact.conversations) {
				const target = merged.has(conv.id)
					? ensureSpecial(GROUP_SMALL)
					: createBucket(buckets, conv.id, {
							label: conv.title || conv.code,
						});
				addConversation(target, conv.id);
			}
			for (const pop of index.artifact.popcorns) {
				const conv = index.conversations.get(pop.conversationId);
				if (conv) {
					const target = merged.has(conv.id)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, conv.id, {
								label: conv.title || conv.code,
							});
					addPopcorn(target, pop.id);
				} else {
					addPopcorn(ensureSpecial(GROUP_NONE), pop.id);
				}
			}
			break;
		}

		case "project": {
			const projectBucket = (projectId: string | undefined) => {
				const project = projectId ? index.projects.get(projectId) : undefined;
				if (!project) return ensureSpecial(GROUP_NONE);
				return merged.has(project.id)
					? ensureSpecial(GROUP_SMALL)
					: createBucket(buckets, project.id, {
							label: project.name || project.code,
						});
			};
			for (const conv of index.artifact.conversations) {
				addConversation(projectBucket(conv.projectId), conv.id);
			}
			for (const pop of index.artifact.popcorns) {
				const conv = index.conversations.get(pop.conversationId);
				addPopcorn(projectBucket(conv?.projectId), pop.id);
			}
			break;
		}

		case "tag": {
			for (const conv of index.artifact.conversations) {
				if (conv.tags.length === 0) {
					addConversation(ensureSpecial(GROUP_NONE), conv.id);
					continue;
				}
				for (const tag of conv.tags) {
					const target = merged.has(tag)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, tag, { label: tag });
					addConversation(target, conv.id);
				}
			}
			for (const pop of index.artifact.popcorns) {
				const conv = index.conversations.get(pop.conversationId);
				const tags = conv ? conv.tags : pop.tags;
				if (tags.length === 0) {
					addPopcorn(ensureSpecial(GROUP_NONE), pop.id);
					continue;
				}
				for (const tag of tags) {
					const target = merged.has(tag)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, tag, { label: tag });
					addPopcorn(target, pop.id);
				}
			}
			break;
		}

		case "demographic": {
			const demoKey = dim.key;
			const lookupDemo = (
				rows: ReadonlyArray<{ key: string; value: string }>,
			): string | null => {
				if (!demoKey) return null;
				const row = rows.find((d) => d.key === demoKey);
				return row && row.value.trim().length > 0 ? row.value : null;
			};

			for (const conv of index.artifact.conversations) {
				const value = lookupDemo(conv.demographics);
				if (value === null) {
					addConversation(ensureSpecial(GROUP_NONE), conv.id);
				} else {
					const target = merged.has(value)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, value, { label: value });
					addConversation(target, conv.id);
				}
			}
			for (const pop of index.artifact.popcorns) {
				const conv = index.conversations.get(pop.conversationId);
				const value = lookupDemo(conv ? conv.demographics : pop.demographics);
				if (value === null) {
					addPopcorn(ensureSpecial(GROUP_NONE), pop.id);
				} else {
					const target = merged.has(value)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, value, { label: value });
					addPopcorn(target, pop.id);
				}
			}
			break;
		}

		case "category": {
			const measure = dim.measureId
				? index.measures.get(dim.measureId)
				: undefined;
			const bucketLabels = new Map<string, string>();
			if (measure?.type === "categories") {
				for (const b of measure.buckets) {
					bucketLabels.set(b.id, b.label);
				}
			}

			for (const pop of index.artifact.popcorns) {
				const bucketId =
					measure?.type === "categories"
						? (measure.assignments[pop.id] ?? null)
						: null;
				if (bucketId && bucketLabels.has(bucketId)) {
					const target = merged.has(bucketId)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, bucketId, {
								label: bucketLabels.get(bucketId) ?? bucketId,
							});
					addPopcorn(target, pop.id);
				} else {
					addPopcorn(ensureSpecial(GROUP_NONE), pop.id);
				}
			}
			for (const conv of index.artifact.conversations) {
				const bucketId =
					measure?.type === "categories"
						? (measure.assignments[conv.id] ?? null)
						: null;
				if (bucketId && bucketLabels.has(bucketId)) {
					const target = merged.has(bucketId)
						? ensureSpecial(GROUP_SMALL)
						: createBucket(buckets, bucketId, {
								label: bucketLabels.get(bucketId) ?? bucketId,
							});
					addConversation(target, conv.id);
				} else {
					addConversation(ensureSpecial(GROUP_NONE), conv.id);
				}
			}
			break;
		}
	}

	const regular: MutableGroup[] = [];
	let smallBucket: MutableGroup | undefined;
	let noneBucket: MutableGroup | undefined;

	for (const bucket of buckets.values()) {
		if (bucket.popcornIds.length === 0 && bucket.conversationIds.length === 0) {
			continue;
		}
		if (bucket.key === GROUP_SMALL) {
			smallBucket = bucket;
		} else if (bucket.key === GROUP_NONE) {
			noneBucket = bucket;
		} else {
			regular.push(bucket);
		}
	}

	const orderRank = new Map<string, number>();
	if (dim.order) {
		dim.order.forEach((key, idx) => {
			if (!orderRank.has(key)) orderRank.set(key, idx);
		});
	}

	const compareNatural = (a: MutableGroup, b: MutableGroup): number => {
		switch (dim.by) {
			case "theme":
			case "category":
				return a.key.localeCompare(b.key);
			case "kind": {
				const ra = KIND_RANK.get(a.key) ?? 99;
				const rb = KIND_RANK.get(b.key) ?? 99;
				return ra - rb || a.key.localeCompare(b.key);
			}
			default: {
				const la = a.label ?? a.key;
				const lb = b.label ?? b.key;
				return la.localeCompare(lb) || a.key.localeCompare(b.key);
			}
		}
	};

	regular.sort((a, b) => {
		const ra = orderRank.get(a.key);
		const rb = orderRank.get(b.key);
		if (ra !== undefined && rb !== undefined) return ra - rb;
		if (ra !== undefined) return -1;
		if (rb !== undefined) return 1;
		return compareNatural(a, b);
	});

	const out: Group[] = regular.map(toGroup);
	if (smallBucket) out.push(toGroup(smallBucket));
	if (noneBucket) out.push(toGroup(noneBucket));
	return out;
}

/** Returns the score record for a scale dimension (node id to score or null). */
export function resolveScore(
	index: MapIndex,
	dim: ScoreDimension,
): Readonly<Record<string, number | null>> {
	const measure = index.measures.get(dim.measureId);
	if (!measure || measure.type !== "scale") return {};
	return measure.scores;
}
