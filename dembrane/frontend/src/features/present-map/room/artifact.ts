import { t } from "@lingui/core/macro";
import type {
	Chapter,
	PublicReportV2Artifact,
} from "@/features/report-v2/contract/contract.gen";
import type { MapSource } from "@/features/report-v2/types";
import { stepReferences } from "../story";
import { pilotIndex, viewIdOf, worded } from "../viewer/model";
import { suggestSequence } from "../workspace/sequence";
import type { RoomContent } from "./roomFrame";

/** The report reader takes an artifact. Build the live equivalent exclusively
 * from the independently authorised room read. Never copy a host chapter,
 * its notes or its search query across this boundary. */
export function roomArtifact(
	content: RoomContent,
	locale: string,
): PublicReportV2Artifact & MapSource {
	if (content.report) return content.report;
	const { view, snapshot } = content;
	const { artifact: source } = pilotIndex(snapshot, "", locale, true);
	const { popcorns } = source;
	const conversationsOnly = !popcorns.length && !!source.conversations.length;
	// In the workshop a conversation's lead phrase can serve as its card
	// preview. It is not a summary approved by those who took part.
	const conversations = source.conversations.map((c) => ({
		...c,
		summary: c.popcornIds.length ? null : c.summary,
	}));
	const pointOf = new Map(snapshot.points.map((p) => [p.id, p]));
	const chapters = suggestSequence(snapshot, view).map((step, i): Chapter => {
		const { chapter } = step;
		const { entity, layout, ids, selectedId, playback } = stepReferences(step);
		const point =
			chapter.sourcePopcornIds.length === 1
				? pointOf.get(chapter.sourcePopcornIds[0] ?? "")
				: null;
		return {
			...chapter,
			body: point
				? worded(point)
				: t`Open a contribution to see which conversation it came from and what else came up.`,
			id: `live-${i}`,
			stage: {
				...chapter.stage,
				savedView: { ids, layout, playback, selectedId },
			},
			viewId: viewIdOf({ entity, layout }),
		};
	});
	return {
		chapters,
		conversations,
		fitColumnTitles: true,
		kindSummaries: [],
		maxRowsPerColumn: source.maxRowsPerColumn,
		measures: [],
		meta: {
			ai: { story: false, themes: false, views: false },
			capped: snapshot.truncated || popcorns.length < snapshot.points.length,
			conversationRootId: conversations[0]?.id ?? "",
			counts: {
				conversations: conversations.length,
				popcorns: popcorns.length,
				themes: 0,
			},
			generatedAt: "",
			language: locale,
			rootId: popcorns[0]?.id ?? "",
			title: t`What people shared`,
			vectorSource: "lexical",
			verifyEnabled: conversationsOnly || popcorns.some((p) => p.verified),
		},
		popcorns,
		standaloneConversations: true,
		themes: [],
		version: 2,
		views: source.views
			.filter(
				(v) =>
					!conversationsOnly ||
					(v.entityModes.includes("conversations") && v.id !== "status"),
			)
			.map((v) => ({
				...v,
				...(conversationsOnly
					? { entityModes: ["conversations" as const] }
					: {}),
				title:
					v.id === "days"
						? t`Timeline`
						: v.id === "status"
							? t`Verification`
							: v.id === "connections"
								? t`Shared words`
								: v.title,
			})),
	};
}
