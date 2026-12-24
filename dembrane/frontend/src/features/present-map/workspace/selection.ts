import { t } from "@lingui/core/macro";
import type { AskSelection } from "@/features/ask/ProjectAsk";
import type {
	MapFocus,
	PilotSnapshot,
	StakeholderData,
} from "@/features/report-v2/contract/present-map.gen";
import type { ReportIndex } from "@/features/report-v2/types";
import type { Cell } from "../stakeholders/model";
import type { PilotView } from "../viewer/model";
import { worded } from "../viewer/model";

export function preparePair(
	data: StakeholderData,
	pair: Cell,
): AskSelection | null {
	const first = data.stakeholders[pair.a]?.name;
	const second = data.stakeholders[pair.b]?.name;
	if (!first || !second || !pair.quotes.length) return null;
	return {
		count: pair.conversations,
		focus: { ids: pair.quotes.map((q) => q.id), type: "passages" },
		label: `${first} × ${second}`,
		prompt: t`What do these conversations tell us about ${first} and ${second}? Distinguish what people said themselves from what others said about them.`,
	};
}

export function preparePoints(
	snapshot: PilotSnapshot,
	view: Pick<PilotView, "entity" | "selectedId">,
): AskSelection | null {
	const { entity, selectedId } = view;
	if (snapshot.audience !== "host") return null;
	const points = snapshot.points.filter(
		(p) =>
			!selectedId ||
			(entity === "points" ? p.id : p.conversationId) === selectedId,
	);
	const included = new Set(points.map((p) => p.conversationId));
	let focus: MapFocus;
	if (points.length) {
		if (
			!selectedId &&
			entity === "conversations" &&
			included.size !== snapshot.conversations.length
		)
			return null;
		focus = {
			refs: points.map(({ id, revision }) => ({ id, revision })),
			type: "points",
		};
	} else {
		if (entity !== "conversations") return null;
		const refs = [];
		for (const { id, revision } of snapshot.conversations) {
			if (selectedId && id !== selectedId) continue;
			if (!revision) return null;
			refs.push({ id, revision });
			included.add(id);
		}
		if (!refs.length) return null;
		focus = { refs, type: "conversations" };
	}
	const count = included.size;
	const sources = snapshot.conversations.flatMap((c) => {
		if (!included.has(c.id)) return [];
		const code = String(c.number).padStart(2, "0");
		return [c.title || t`Conversation ${code}`];
	});
	if (sources.length !== count) return null;
	if (selectedId && entity === "points") {
		const phrase = worded(points[0]);
		return {
			count,
			focus,
			label: phrase,
			prompt: `${t`What led to this point? What conditions or disagreements should we keep with it?`}\n\n${phrase}`,
			sources,
		};
	}
	if (selectedId) {
		const conversation = snapshot.conversations.find(
			(c) => c.id === selectedId,
		);
		if (!conversation) return null;
		const code = String(conversation.number).padStart(2, "0");
		return {
			count,
			focus,
			label: conversation.title ?? t`Conversation ${code}`,
			prompt: t`What did people want to change in this conversation? Keep their own words and include reservations.`,
			sources,
		};
	}
	return {
		count,
		focus,
		label: t`Map selection`,
		prompt: t`What comes up across these conversations? Show where experiences differ and cite the passages.`,
		sources,
	};
}

/** Match the exact objects seen on a report, which may be an older version.
 * A newer contribution must never silently become part of the selection. */
export function reportSelection(
	index: ReportIndex,
	snapshot: PilotSnapshot,
	ids: ReadonlySet<string>,
	view: Pick<PilotView, "entity" | "selectedId">,
) {
	if (!index.isHost || snapshot.audience !== "host" || !ids.size) return null;
	const points = snapshot.points.filter((p) => ids.has(p.id));
	if (
		points.length !== ids.size ||
		points.some((p) => {
			const item = index.popcorns.get(p.id);
			return (
				!item ||
				!item.verified ||
				!p.verified ||
				item.conversationId !== p.conversationId ||
				item.kind !== p.kind ||
				item.phrase !== p.phrase
			);
		})
	)
		return null;
	return preparePoints({ ...snapshot, points }, view);
}
