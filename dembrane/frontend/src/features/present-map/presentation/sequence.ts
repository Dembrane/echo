import { t } from "@lingui/core/macro";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import type { MapIndex, ReceiptKind } from "@/features/report-v2/types";

export interface Piece {
	id: string;
	group: string;
	label: string;
	text: string;
	kind?: ReceiptKind;
	marker: string;
	at: string;
	/** Visual offset within a known recording, never shown as a time of speech. */
	offsetMs?: number;
	translations?: readonly { language: string; text: string }[];
}

/** Colour follows the conversation, including after a filter or a switch to titles. */
const markers = [
	"#00FFFF",
	"#1EFFA1",
	"#FFC2FF",
	"#F4FF81",
	"#FFD166",
	"#FF9AA2",
];
export function marker(number: number) {
	const i = Math.max(0, number - 1);
	return markers[i] ?? `hsl(${Math.round((i * 137.508) % 360)} 95% 80%)`;
}

export function tilt(id: string) {
	let h = 0;
	for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
	return ((Math.abs(h) % 9) - 4) * 0.55;
}

/** A point can match by its own words without the conversation title matching.
 * Its source must still be reachable, without bringing along all its siblings. */
export function withSources(index: MapIndex, ids: ReadonlySet<string> | null) {
	if (!ids) return null;
	const result = new Set(ids);
	for (const id of ids) {
		const owner = index.popcorns.get(id)?.conversationId;
		if (owner) result.add(owner);
	}
	return result;
}

/** Match the same contribution across views. A trip to the conversation and back
 * should return to the exact point, provided it still belongs to the selection. */
export function relatedFocus(
	index: MapIndex,
	allowed: ReadonlySet<string> | null,
	to: "points" | "conversations",
	id: string | null | undefined,
	lastPoint?: string | null,
) {
	if (!id) return null;
	const owner = index.popcorns.get(id)?.conversationId ?? id;
	if (!index.conversations.has(owner)) return null;
	if (to === "conversations")
		return !allowed || allowed.has(owner) ? owner : null;
	const point = id === owner ? lastPoint : id;
	if (
		point &&
		index.popcorns.get(point)?.conversationId === owner &&
		(!allowed || allowed.has(point))
	)
		return point;
	return (
		index.conversationMembers
			.get(owner)
			?.find((p) => !allowed || allowed.has(p)) ?? null
	);
}

/** A crop belongs to the sequence it came from. Opening a title from a
 * cropped phrase must never let a hidden sibling back in. Cropping titles,
 * on the other hand, keeps the matching points from those conversations. */
export function programSelection(
	index: MapIndex,
	matches: ReadonlySet<string> | null,
	subset: readonly string[] | null,
) {
	const allowed = withSources(index, matches);
	if (!subset) return allowed;
	const selection = new Set<string>();
	for (const id of subset) {
		if (allowed && !allowed.has(id)) continue;
		const point = index.popcorns.get(id);
		if (point) {
			selection.add(id);
			selection.add(point.conversationId);
		} else if (index.conversations.has(id)) {
			selection.add(id);
			for (const member of index.conversationMembers.get(id) ?? []) {
				if (!allowed || allowed.has(member)) selection.add(member);
			}
		}
	}
	return selection;
}

/** A short, literal opening for a summary without a title. The complete
 * approved text stays on its slide, including any qualifications. */
export function openingLine(summary: string) {
	const line = (summary.trim().split(/\r?\n/, 1)[0] ?? "").replace(
		/^[-*•]\s+/u,
		"",
	);
	const chars = Array.from(line);
	if (chars.length <= 160) return line;
	const lead = chars.slice(0, 159).join("");
	const end = lead.lastIndexOf(" ");
	return `${(end >= 80 ? lead.slice(0, end) : lead).trimEnd()}…`;
}

export function piecesOf(
	index: MapIndex,
	entity: "points" | "conversations",
	allowed?: ReadonlySet<string> | null,
	source?: PilotSnapshot,
): Piece[] {
	const result: Piece[] = [];
	const originals = new Map(source?.points.map((p) => [p.id, p]));
	const times = new Map(source?.conversations.map((c) => [c.id, c]));
	for (const c of index.conversations.values()) {
		const { code } = c;
		const label = t`Conversation ${code}`;
		const common = {
			at: times.get(c.id)?.recordedAt ?? c.recordedAt,
			group: c.id,
			marker: marker(Number(code) || 1),
		};
		if (entity === "conversations") {
			if (!allowed || allowed.has(c.id)) {
				const summary = times.get(c.id)?.summary;
				const first = index.popcorns.get(
					index.conversationMembers
						.get(c.id)
						?.find((id) => !allowed || allowed.has(id)) ?? "",
				);
				result.push({
					...common,
					id: c.id,
					label,
					text:
						c.title ||
						(summary && openingLine(summary)) ||
						first?.phrase ||
						label,
				});
			}
		} else {
			const members = index.conversationMembers.get(c.id) ?? [];
			const duration = times.get(c.id)?.durationSeconds;
			for (const [i, id] of members.entries()) {
				if (allowed && !allowed.has(id)) continue;
				const p = index.popcorns.get(id);
				if (!p) continue;
				const sourcePoint = originals.get(id);
				result.push({
					...common,
					at: sourcePoint?.spokenAt ?? common.at,
					id,
					kind: p.kind,
					label: c.title || label,
					offsetMs:
						!sourcePoint?.spokenAt && duration && common.at.includes("T")
							? ((i + 0.5) * duration * 1000) / members.length
							: 0,
					text: p.phrase,
					translations: sourcePoint?.translations,
				});
			}
		}
	}
	return result;
}

export interface Moment {
	piece: Piece;
	at: number | null;
	position: number;
	startsSitting: boolean;
}
const tenMinutes = 600_000;
/** A room projection only gives us days. Spread coincident points within their
 * own bin for playability, without inventing timestamps for the reader. */
export function timeline(items: readonly Piece[]): Moment[] {
	const events = items
		.map((piece, i) => {
			const time = Date.parse(piece.at);
			const at = Number.isFinite(time) ? time : null;
			return {
				at,
				i,
				piece,
				position: 0,
				sortAt: at == null ? null : at + (piece.offsetMs ?? 0),
				startsSitting: false,
			};
		})
		.sort(
			(a, b) =>
				(a.sortAt ?? Number.POSITIVE_INFINITY) -
					(b.sortAt ?? Number.POSITIVE_INFINITY) || a.i - b.i,
		);
	let span = 0;
	for (let i = 1; i < events.length; i++) {
		const prev = events[i - 1]?.sortAt;
		const next = events[i]?.sortAt;
		const gap =
			next == null || prev == null
				? prev == null
					? 0
					: tenMinutes
				: next - prev;
		span +=
			gap > tenMinutes
				? tenMinutes * Math.min(6, 1 + Math.log2(gap / tenMinutes))
				: gap;
		const e = events[i];
		if (e) {
			e.position = span;
			e.startsSitting = gap > tenMinutes;
		}
	}
	// Keep every dot individually reachable even with coarse or unavailable times.
	const step = span / Math.max(1, events.length - 1);
	return events.map(({ piece, at, position, startsSitting }, i) => ({
		at,
		piece,
		position:
			events.length === 1
				? 0.5
				: span
					? (position + i * step * 0.36) / (span * 1.36)
					: i / (events.length - 1),
		startsSitting: i === 0 || startsSitting,
	}));
}

export type PlayOrder = "shuffle" | "time";

export class Sequence {
	private count = 0;
	private touched = new Map<string, number>();
	private turns = new Map<string, number>();
	private previous: string | null = null;
	private priority: string[] = [];
	request(id: string) {
		this.priority = [id, ...this.priority.filter((p) => p !== id)];
	}
	/** Calling next never consumes a turn. A phrase may have to wait for space. */
	next(
		items: readonly Piece[],
		active: ReadonlySet<string>,
		order: PlayOrder,
		owed?: ReadonlyMap<string, number>,
	) {
		const available = items.filter((p) => !active.has(p.id));
		if (!available.length) return;
		const manual = this.priority.length
			? available.find((p) => p.id === this.priority[0])
			: undefined;
		if (manual) return manual;
		if (order === "time") {
			const start = items.findIndex((p) => p.id === this.previous) + 1;
			for (let i = 0; i < items.length; i++) {
				const p = items[(start + i) % items.length];
				if (p && !active.has(p.id)) return p;
			}
			return;
		}
		// Avoid repeating a busy table. Within each conversation, choose the
		// least recently seen phrase. A new contribution outranks a repeat.
		const rank = (piece: Piece) =>
			[
				owed?.has(piece.id) ? -1 : Number(this.touched.has(piece.id)),
				this.turns.get(piece.group) ?? 0,
				this.touched.get(piece.id) ?? 0,
			] as const;
		return available.reduce((winner, p) => {
			const a = rank(p);
			const b = rank(winner);
			return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) < 0 ? p : winner;
		});
	}
	land(piece: Piece, manual = false) {
		this.count++;
		this.touched.set(piece.id, this.count);
		this.turns.set(piece.group, this.count);
		this.priority = this.priority.filter((id) => id !== piece.id);
		if (!manual) this.previous = piece.id;
	}
	prune(items: readonly Piece[]) {
		const ids = new Set(items.map((p) => p.id));
		const groups = new Set(items.map((p) => p.group));
		for (const id of this.touched.keys())
			if (!ids.has(id)) this.touched.delete(id);
		for (const id of this.turns.keys())
			if (!groups.has(id)) this.turns.delete(id);
		this.priority = this.priority.filter((id) => ids.has(id));
	}
}
