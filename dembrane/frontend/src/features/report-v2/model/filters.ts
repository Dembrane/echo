import type {
	ConversationNode,
	Filters,
	MapIndex,
	PopcornNode,
	ReceiptKind,
	ReportProject,
	Theme,
	Verification,
} from "../types";

export const EMPTY_FILTERS: Filters = {
	buckets: [],
	conversationIds: [],
	kinds: [],
	projectIds: [],
	query: "",
	tags: [],
	themeIds: [],
	verification: [],
};

/**
 * Host only: a Popcorn its participant has not approved yet, and a conversation whose text is the
 * host's own summary, are "unverified". Public reports hold neither kind of Popcorn, and their
 * readers do not see the distinction, so everything there is "verified".
 */
export function popcornVerification(
	index: MapIndex,
	popcorn: PopcornNode,
): Verification {
	return (index.isHost || index.artifact.standaloneConversations) &&
		!popcorn.verified
		? "unverified"
		: "verified";
}

export function conversationVerification(
	index: MapIndex,
	conversation: ConversationNode,
): Verification {
	return index.isHost && conversation.provenance === "host"
		? "unverified"
		: "verified";
}

export interface FilterMatchResult {
	popcorns: Set<string>;
	conversations: Set<string>;
	all: Set<string>;
}

export interface AvailableFilterFacets {
	themes: readonly Theme[];
	kinds: readonly ReceiptKind[];
	conversations: readonly ConversationNode[];
	/** A map of 2+ projects: its projects. */
	projects: readonly ReportProject[];
	tags: readonly string[];
	/** Both values when the report holds both, else empty. */
	verification: readonly Verification[];
}

export function hasActiveFilters(filters: Filters): boolean {
	return (
		filters.resultIds !== undefined ||
		filters.themeIds.length > 0 ||
		filters.kinds.length > 0 ||
		filters.conversationIds.length > 0 ||
		filters.projectIds.length > 0 ||
		filters.tags.length > 0 ||
		filters.buckets.length > 0 ||
		filters.verification.length > 0 ||
		filters.query.trim().length > 0
	);
}

/**
 * Groups bucket filters by measureId so selections within one measure combine with OR
 * and distinct measures combine with AND.
 */
function groupBucketsByMeasure(
	buckets: Filters["buckets"],
): Map<string, Set<string>> {
	const grouped = new Map<string, Set<string>>();
	for (const { measureId, bucketId } of buckets) {
		const set = grouped.get(measureId);
		if (set) set.add(bucketId);
		else grouped.set(measureId, new Set([bucketId]));
	}
	return grouped;
}

function nodeMatchesBuckets(
	nodeId: string,
	bucketGroups: ReadonlyMap<string, ReadonlySet<string>>,
	index: MapIndex,
): boolean {
	for (const [measureId, allowed] of bucketGroups) {
		const measure = index.measures.get(measureId);
		if (!measure || measure.type !== "categories") return false;
		const assigned = measure.assignments[nodeId];
		if (!assigned || !allowed.has(assigned)) return false;
	}
	return true;
}

function popcornMatchesNonQuery(
	popcorn: PopcornNode,
	filters: Filters,
	bucketGroups: ReadonlyMap<string, ReadonlySet<string>>,
	index: MapIndex,
): boolean {
	if (
		filters.themeIds.length > 0 &&
		(popcorn.themeId === null || !filters.themeIds.includes(popcorn.themeId))
	) {
		return false;
	}
	if (filters.kinds.length > 0 && !filters.kinds.includes(popcorn.kind)) {
		return false;
	}
	if (
		filters.conversationIds.length > 0 &&
		!filters.conversationIds.includes(popcorn.conversationId)
	) {
		return false;
	}
	if (
		filters.projectIds.length > 0 &&
		!filters.projectIds.includes(
			index.conversations.get(popcorn.conversationId)?.projectId ?? "",
		)
	) {
		return false;
	}
	if (
		filters.tags.length > 0 &&
		!popcorn.tags.some((tag) => filters.tags.includes(tag))
	) {
		return false;
	}
	if (
		bucketGroups.size > 0 &&
		!nodeMatchesBuckets(popcorn.id, bucketGroups, index)
	) {
		return false;
	}
	if (
		filters.verification.length > 0 &&
		!filters.verification.includes(popcornVerification(index, popcorn))
	) {
		return false;
	}
	return true;
}

function popcornMatchesQuery(
	popcorn: PopcornNode,
	query: string,
	index: MapIndex,
): boolean {
	const conv = index.conversations.get(popcorn.conversationId);
	const parts = [
		popcorn.code,
		popcorn.phrase,
		index.isHost ? (popcorn.quote ?? "") : "",
		conv?.title ?? "",
	];
	return parts.join(" ").toLowerCase().includes(query);
}

function conversationMatchesQuery(
	conversation: ConversationNode,
	query: string,
): boolean {
	const parts = [
		conversation.code,
		conversation.title,
		conversation.summary ?? "",
	];
	return parts.join(" ").toLowerCase().includes(query);
}

/**
 * Combines facets with AND and choices within each facet with OR.
 * Returns null when no filter is active.
 */
export function matchFilters(
	index: MapIndex,
	filters: Filters,
): FilterMatchResult | null {
	if (!hasActiveFilters(filters)) return null;
	if (filters.resultIds) {
		const popcorns = new Set(
			filters.resultIds.filter((id) => index.popcorns.has(id)),
		);
		const conversations = new Set(
			filters.resultIds.filter((id) => index.conversations.has(id)),
		);
		return {
			all: new Set([...popcorns, ...conversations]),
			conversations,
			popcorns,
		};
	}

	const query = filters.query.trim().toLowerCase();
	const bucketGroups = groupBucketsByMeasure(filters.buckets);
	const popcorns = new Set<string>();
	const conversations = new Set<string>();

	for (const popcorn of index.artifact.popcorns) {
		if (!popcornMatchesNonQuery(popcorn, filters, bucketGroups, index)) {
			continue;
		}
		if (query && !popcornMatchesQuery(popcorn, query, index)) continue;
		popcorns.add(popcorn.id);
	}

	const hasOtherPopcornFacets =
		filters.themeIds.length > 0 ||
		filters.kinds.length > 0 ||
		filters.tags.length > 0;
	const noBucketFilters = new Map<string, ReadonlySet<string>>();

	for (const conversation of index.artifact.conversations) {
		if (
			filters.conversationIds.length > 0 &&
			!filters.conversationIds.includes(conversation.id)
		) {
			continue;
		}
		if (
			filters.projectIds.length > 0 &&
			!filters.projectIds.includes(conversation.projectId ?? "")
		) {
			continue;
		}
		if (query && !conversationMatchesQuery(conversation, query)) {
			continue;
		}
		// A conversation is kept by its own state: the dashed cards are exactly the matches.
		if (
			filters.verification.length > 0 &&
			!filters.verification.includes(
				conversationVerification(index, conversation),
			)
		) {
			continue;
		}
		if (
			bucketGroups.size > 0 &&
			!nodeMatchesBuckets(conversation.id, bucketGroups, index)
		) {
			continue;
		}

		if (hasOtherPopcornFacets) {
			const childPopcorns: PopcornNode[] = [];
			for (const pid of conversation.popcornIds) {
				const p = index.popcorns.get(pid);
				if (p) childPopcorns.push(p);
			}

			if (childPopcorns.length > 0) {
				if (
					!childPopcorns.some((p) =>
						popcornMatchesNonQuery(p, filters, noBucketFilters, index),
					)
				) {
					continue;
				}
			} else {
				if (filters.kinds.length > 0) continue;
				if (
					filters.themeIds.length > 0 &&
					!conversation.themeIds.some((tid) => filters.themeIds.includes(tid))
				) {
					continue;
				}
				if (
					filters.tags.length > 0 &&
					!conversation.tags.some((tag) => filters.tags.includes(tag))
				) {
					continue;
				}
			}
		}

		conversations.add(conversation.id);
	}

	const all = new Set<string>(popcorns);
	for (const id of conversations) all.add(id);
	// A project node matches while any of its conversations does.
	for (const [projectId, members] of index.projectMembers) {
		if (members.some((id) => conversations.has(id))) all.add(projectId);
	}

	return { all, conversations, popcorns };
}

/**
 * Returns the choosable values for each filter facet.
 * A facet with nothing to choose (empty, or only 1 partition for mandatory fields) is empty.
 */
export function availableFilterFacets(index: MapIndex): AvailableFilterFacets {
	const tagSet = new Set<string>();
	for (const conversation of index.artifact.conversations) {
		for (const tag of conversation.tags) tagSet.add(tag);
	}
	for (const popcorn of index.artifact.popcorns) {
		for (const tag of popcorn.tags) tagSet.add(tag);
	}

	const kinds = Array.from(index.kindMembers.keys());

	const seen = new Set<Verification>();
	for (const popcorn of index.artifact.popcorns) {
		seen.add(popcornVerification(index, popcorn));
	}
	for (const conversation of index.artifact.conversations) {
		seen.add(conversationVerification(index, conversation));
	}

	return {
		conversations:
			index.artifact.conversations.length > 1
				? index.artifact.conversations
				: [],
		kinds: kinds.length > 1 ? kinds : [],
		projects: [...index.projects.values()],
		tags: Array.from(tagSet).sort((a, b) => a.localeCompare(b)),
		themes: index.artifact.themes.length > 1 ? index.artifact.themes : [],
		verification: seen.size > 1 ? ["verified", "unverified"] : [],
	};
}
