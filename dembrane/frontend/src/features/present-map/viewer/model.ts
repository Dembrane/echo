import { t } from "@lingui/core/macro";
import {
	type EntityMode,
	type GridView,
	RECEIPT_KINDS,
	type ReceiptKind,
} from "@/features/report-v2/contract/contract.gen";
import {
	MAP_LAYOUTS,
	type PilotConversation,
	type PilotPoint,
	type PilotSnapshot,
} from "@/features/report-v2/contract/present-map.gen";
import {
	sortConversations,
	sortPopcornsByKindThenImportance,
} from "@/features/report-v2/layout/columns";
import { resolveGroups } from "@/features/report-v2/model/dimensions";
import { buildIndex } from "@/features/report-v2/model/index";
import { SCREEN_ITEM_MAX } from "@/features/report-v2/model/screen";
import type {
	ConversationNode,
	MapIndex,
	PopcornNode,
} from "@/features/report-v2/types";
import { linkIndex } from "./sharedWords";

export { MAP_LAYOUTS };

/** What the viewer shows. The query stays private to this tab. */
export interface PilotView {
	layout: (typeof MAP_LAYOUTS)[number];
	entity: "points" | "conversations";
	/** A point's id or a conversation's id, depending on `entity`. */
	selectedId: string | null;
	query: string;
	/** Show one item at a time, with previous and next. */
	playback: boolean;
}

export const initialPilotView: PilotView = {
	entity: "points",
	layout: "columns",
	playback: false,
	query: "",
	selectedId: null,
};

/** Lower case and without accents, the same on every device: "Café" matches "cafe". */
const fold = (text: string) =>
	text
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{M}+/gu, "")
		.trim();

interface Shown {
	conversation: PilotConversation;
	/** "04": with leading zeroes for single digits, stable across searches. */
	code: string;
	/** The conversation's points that match, each with its code, "04.2". */
	points: { point: PilotPoint; code: string }[];
}

/**
 * The conversations and points a query leaves, in the snapshot's order. A point matches on its
 * own words and on its conversation's approved title and number. It never matches on evidence
 * or on translated labels, so the host, the room and every language get the same result.
 */
function shown(snapshot: PilotSnapshot, query: string): Shown[] {
	const terms = fold(query).split(/\s+/).filter(Boolean);
	const matches = (text: string) => {
		const key = fold(text);
		return terms.every((term) => key.includes(term));
	};
	// The renderer has a card budget. Apply it to matching points so a search
	// can still find the last result in a larger snapshot.
	const conversations = snapshot.conversations.slice(0, SCREEN_ITEM_MAX);

	const rows = new Map<string, Shown & { name: string; count: number }>();
	for (const conversation of conversations) {
		const code = `${conversation.number}`.padStart(2, "0");
		rows.set(conversation.id, {
			code,
			conversation,
			count: 0,
			name: `${conversation.title ?? ""} ${conversation.summary ?? ""} ${code}`,
			points: [],
		});
	}
	let room = SCREEN_ITEM_MAX;
	for (const point of snapshot.points) {
		const row = rows.get(point.conversationId);
		// A point without its conversation has no label to stand beside, so it is left out.
		if (!row) continue;
		row.count += 1;
		if (room && matches(`${point.phrase} ${row.name}`)) {
			row.points.push({
				code: `${row.code}.${point.number ?? row.count}`,
				point,
			});
			room -= 1;
		}
	}
	return [...rows.values()].filter(
		(row) => row.points.length > 0 || (!row.count && matches(row.name)),
	);
}

/**
 * The ids of every point the view's search leaves, whatever is selected or playing and in
 * either layout. The viewer draws exactly these.
 */
export function visiblePointIds(
	snapshot: PilotSnapshot,
	view: PilotView,
): string[] {
	return shown(snapshot, view.query).flatMap((row) =>
		row.points.map(({ point }) => point.id),
	);
}

export function visibleSnapshot(
	snapshot: PilotSnapshot,
	view: PilotView,
): PilotSnapshot {
	const rows = shown(snapshot, view.query);
	return {
		...snapshot,
		conversations: rows.flatMap((row) =>
			view.entity === "conversations" || row.points.length
				? [row.conversation]
				: [],
		),
		points: rows.flatMap((row) => row.points.map(({ point }) => point)),
	};
}

/** The day in a recording's timestamp, "2026-12-18", or null when it is missing or unreadable. */
function dayOf(recordedAt: string | null): string | null {
	const day = recordedAt?.slice(0, 10) ?? "";
	const date = new Date(`${day}T00:00:00Z`);
	return /^\d{4}-\d{2}-\d{2}$/.test(day) &&
		!Number.isNaN(date.getTime()) &&
		date.toISOString().startsWith(day)
		? day
		: null;
}

export const formatDay = (day: string, locale: string, year = true) =>
	new Intl.DateTimeFormat(locale || undefined, {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
		...(year && { year: "numeric" }),
	}).format(new Date(`${day}T00:00:00Z`));

/** The first approved point, or else the first point: the phrase a conversation is shown with. */
const leadOf = <T extends { verified: boolean }>(points: readonly T[]) =>
	points.find((point) => point.verified) ?? points[0];

/** Word for word only inside quotation marks, as on the Present screen. */
export const worded = ({ phrase, verbatim }: PilotPoint) =>
	verbatim && !/^["“„«‘']/.test(phrase.trim()) ? t`“${phrase}”` : phrase;

const KINDS: readonly string[] = RECEIPT_KINDS;
/** A missing or newer kind. The map draws no icon for it and names it "Key point". */
export const kindOf = (point: PilotPoint) =>
	(KINDS.includes(point.kind ?? "") ? point.kind : "popcorn") as ReceiptKind;

export const viewIdOf = ({
	layout,
	entity,
}: Pick<PilotView, "layout" | "entity">) =>
	layout === "timeline"
		? "days"
		: layout === "popcorn" || layout === "local"
			? "connections"
			: layout !== "columns"
				? layout
				: entity === "points"
					? "kinds"
					: "status";

/**
 * The snapshot as the report map reads it. Columns sort points by kind and conversations by
 * what participants verified; the timeline sorts both by day. Evidence stays out: this index
 * goes to the layout worker.
 */
export function pilotIndex(
	snapshot: PilotSnapshot,
	query: string,
	locale: string,
	withConnections = false,
) {
	const rows = shown(snapshot, query);
	const days = [
		...new Set(rows.flatMap((row) => dayOf(row.conversation.recordedAt) ?? [])),
	].sort();
	const withYear = new Set(days.map((day) => day.slice(0, 4))).size > 1;
	const dayLabel = (day: string | null) =>
		day ? formatDay(day, locale, withYear) : t`No date`;
	const status = {
		empty: t`No key points yet`,
		unverified: t`Not verified yet`,
		verified: t`With verified points`,
	};

	const popcorns: PopcornNode[] = [];
	const conversations = rows.map((row): ConversationNode => {
		const day = dayOf(row.conversation.recordedAt);
		const lead = leadOf(row.points.map(({ point }) => point));
		for (const { point, code } of row.points)
			popcorns.push({
				code,
				conversationId: row.conversation.id,
				demographics: [],
				echoes: [],
				id: point.id,
				// Keeps a column in the snapshot's order.
				importanceRank: popcorns.length,
				kind: kindOf(point),
				mstNeighbors: [],
				phrase: worded(point),
				quote: null,
				rev: 1,
				tags: [],
				themeId: null,
				verified: point.verified,
			});
		return {
			code: row.code,
			createdAt: day ?? "",
			// The groups a conversation and its points stand in, named for the reader.
			demographics: [
				{
					key: "status",
					label: "",
					value: !lead
						? status.empty
						: lead.verified
							? status.verified
							: status.unverified,
				},
				{ key: "day", label: "", value: dayLabel(day) },
			],
			id: row.conversation.id,
			mstNeighbors: [],
			popcornIds: row.points.map(({ point }) => point.id),
			primaryThemeId: "",
			// The map draws a card on unverified words with dashed rules.
			provenance: lead && !lead.verified ? "host" : "verified",
			recordedAt: day ?? "",
			similar: [],
			// A real phrase beside "Conversation 04".
			summary: lead ? worded(lead) : (row.conversation.summary ?? null),
			tags: [],
			textKey: "",
			themeIds: [],
			// Only the title a participant approved. The map names the rest "Conversation 04".
			title: row.conversation.title?.trim() ?? "",
		};
	});

	const grid = (
		id: string,
		entityModes: EntityMode[],
		x: GridView["x"],
	): GridView => ({
		entityModes,
		id,
		origin: "base",
		title: null,
		type: "grid",
		x,
	});
	const by = (key: string, order: string[]): GridView["x"] => ({
		by: "demographic",
		key,
		kind: "group",
		order,
	});
	if (withConnections) linkIndex(popcorns, conversations);
	return buildIndex({
		conversations,
		// Keep days and kinds in reading order on a single horizontal axis.
		fitColumnTitles: true,
		// Marks this as a map that tells verified points from unverified ones.
		host: true,
		maxRowsPerColumn: Math.ceil(
			Math.sqrt(popcorns.length || conversations.length || 1),
		),
		measures: [],
		popcorns,
		standaloneConversations: true,
		themes: [],
		views: [
			...(withConnections
				? [
						{
							entityModes: ["popcorns", "conversations"] as EntityMode[],
							id: "connections",
							origin: "base" as const,
							title: null,
							type: "tree" as const,
						},
					]
				: []),
			{
				entityModes: ["popcorns", "conversations"],
				id: "frames",
				order: conversations.map((c) => c.id),
				origin: "base",
				title: null,
				type: "frames",
			},
			grid("kinds", ["popcorns"], { by: "kind", kind: "group" }),
			grid(
				"status",
				["conversations"],
				by("status", [status.verified, status.unverified, status.empty]),
			),
			grid(
				"days",
				["popcorns", "conversations"],
				by("day", [...days.map(dayLabel), dayLabel(null)]),
			),
		],
	});
}

/** The shown items in the order the layout places them: column by column, row by row. */
export function playOrder(
	index: MapIndex,
	viewId: string,
	entity: PilotView["entity"],
): string[] {
	const view = index.viewById.get(viewId);
	if (view?.type === "tree" || view?.type === "frames") {
		return entity === "points"
			? [...index.popcorns.keys()]
			: [...index.conversations.keys()];
	}
	if (view?.type !== "grid" || view.x.kind !== "group") return [];
	return resolveGroups(index, view.x).flatMap((group) =>
		entity === "points"
			? group.popcornIds
					.flatMap((id) => index.popcorns.get(id) ?? [])
					.sort(sortPopcornsByKindThenImportance)
					.map((point) => point.id)
			: group.conversationIds
					.flatMap((id) => index.conversations.get(id) ?? [])
					.sort(sortConversations)
					.map((conversation) => conversation.id),
	);
}
