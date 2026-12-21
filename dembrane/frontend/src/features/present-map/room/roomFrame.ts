import { z } from "zod4";
import {
	POPCORN_MAX,
	PublicReportV2Artifact,
} from "@/features/report-v2/contract/contract.gen";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import {
	type RehearsalStep,
	type ResolvedStep,
	resolveReferences,
	stepReferences,
} from "../story";
import { initialPilotView, MAP_LAYOUTS } from "../viewer/model";

import { MapPosition, node } from "./position";

const revision = z.string().regex(/^[A-Za-z0-9_-]{20}$/);

/** The only information allowed across the window boundary. No chapter
 * title, filter text, passages, messages or host snapshot cross with it. */
export const RoomFrame = z
	.object({
		entity: z.enum(["points", "conversations"]),
		ids: z.array(node).max(POPCORN_MAX),
		layout: z.enum(MAP_LAYOUTS),
		live: z.literal(true).optional(),
		playback: z.boolean(),
		projectId: z.string().uuid(),
		reportId: z.number().int().positive().optional(),
		revisions: z.array(revision).max(POPCORN_MAX),
		selectedId: node.nullable(),
		stepId: z.string().regex(/^[a-z0-9-]{1,40}$/),
	})
	.strict()
	.refine((frame) =>
		frame.reportId !== undefined
			? !frame.live &&
				!frame.playback &&
				!frame.selectedId &&
				!frame.ids.length &&
				!frame.revisions.length
			: frame.ids.length > 0
				? frame.ids.length === frame.revisions.length
				: frame.live === true &&
					!frame.revisions.length &&
					frame.layout === "popcorn" &&
					frame.stepId === "opening" &&
					!frame.playback &&
					!frame.selectedId,
	);
export type RoomFrame = z.infer<typeof RoomFrame>;

/** Navigation and playback never contain words or grant access to data.
 * The room maps view positions and opaque ids into its own current index. */
export const RoomPosition = z.strictObject({
	branch: node.nullable(),
	cue: z
		.strictObject({
			id: node,
			serial: z.number().int().nonnegative(),
			toggle: z.boolean(),
		})
		.nullable(),
	entity: z.enum(["points", "conversations"]),
	local: z.literal(true).optional(),
	map: MapPosition,
	order: z.enum(["shuffle", "time"]),
	paused: z.boolean(),
	program: z
		.array(
			z.strictObject({
				entering: z.boolean(),
				face: z.number().int().min(0).max(100),
				fading: z.boolean(),
				id: node,
				keyed: z.boolean(),
				lead: z.boolean(),
				serial: z.number().int().positive(),
			}),
		)
		.max(5)
		.nullable(),
	rail: z.boolean(),
	selected: node.nullable(),
	subset: z
		.array(node)
		.max(POPCORN_MAX * 2)
		.nullable(),
	surface: z.enum(["map", "popcorn", "slides"]),
});
export type RoomPosition = z.infer<typeof RoomPosition>;
export type RoomContent = ResolvedStep & { report?: PublicReportV2Artifact };

export function openingFrame(
	projectId: string,
	entity: RoomFrame["entity"] = "points",
): RoomFrame {
	return {
		entity,
		ids: [],
		layout: "popcorn",
		live: true,
		playback: false,
		projectId,
		revisions: [],
		selectedId: null,
		stepId: "opening",
	};
}

/** The published artifact supplies its own eligible ids. A private dashboard
 * never needs to send a copy of them just to open it. */
export function reportFrame(projectId: string, reportId: number): RoomFrame {
	return {
		entity: "points",
		ids: [],
		layout: "connections",
		playback: false,
		projectId,
		reportId,
		revisions: [],
		selectedId: null,
		stepId: `report-${reportId}`,
	};
}

export function frameFor(
	projectId: string,
	step: RehearsalStep,
): RoomFrame | null {
	const parsed = RoomFrame.safeParse({ projectId, ...stepReferences(step) });
	return parsed.success ? parsed.data : null;
}

// Even a valid command cannot author a label or restore a point. Only the
// server's current room projection can supply the words on screen.
export function resolveRoom(
	frame: RoomFrame,
	raw: PilotSnapshot & { report?: unknown },
): RoomContent | null {
	if (raw?.audience !== "room" || (frame.live && frame.reportId)) return null;
	const { report: published, ...snapshot } = raw;
	const conversationsOnly =
		frame.live &&
		!frame.ids.length &&
		frame.entity === "conversations" &&
		!frame.reportId &&
		frame.stepId === "opening";
	if (
		snapshot.canOpenConversations !== undefined ||
		snapshot.joinUrl !== undefined ||
		((!conversationsOnly || snapshot.points.length) &&
			snapshot.conversations.some((c) => c.summary !== undefined)) ||
		snapshot.points.some(
			(p) =>
				!p.roomEligible ||
				p.evidence !== null ||
				p.possibleSource !== undefined ||
				p.spokenAt !== undefined,
		) ||
		snapshot.conversations.some(
			(c) => c.durationSeconds !== undefined || c.revision !== undefined,
		)
	)
		return null;
	// Only the deliberate opening of a live stage may remain on a waiting
	// screen. A withdrawn or expired selection must always clear the screen.
	if (!snapshot.points.length) {
		if (conversationsOnly && snapshot.conversations.length) {
			if (
				published !== undefined ||
				snapshot.awaiting ||
				frame.layout !== "popcorn" ||
				snapshot.conversations.some(
					(c) =>
						(!c.title?.trim() && !c.summary?.trim()) ||
						(c.recordedAt !== null &&
							!/^\d{4}-\d{2}-\d{2}$/.test(c.recordedAt)),
				)
			)
				return null;
			return {
				roomEligible: true,
				snapshot,
				view: {
					...initialPilotView,
					entity: "conversations",
					layout: "popcorn",
				},
			};
		}
		if (
			!frame.live ||
			frame.ids.length ||
			frame.reportId ||
			published !== undefined ||
			snapshot.awaiting !== "first" ||
			snapshot.conversations.length ||
			frame.layout !== "popcorn"
		)
			return null;
		return {
			roomEligible: true,
			snapshot,
			view: { ...initialPilotView, layout: "popcorn" },
		};
	}
	// A live room follows the server's eligible list. A selection or saved
	// step, in contrast, must match every id and revision the host chose.
	if (frame.reportId && (frame.selectedId || frame.playback)) return null;
	const result = resolveReferences(
		frame.live || frame.reportId
			? {
					...frame,
					...(conversationsOnly ? { entity: "points" as const } : {}),
					ids: snapshot.points.map((p) => p.id),
					revisions: snapshot.points.map((p) => p.revision),
				}
			: frame,
		snapshot,
	);
	if (
		!result?.roomEligible ||
		result.snapshot.points.some((p) => p.evidence !== null) ||
		result.snapshot.conversations.some(
			(c) => c.recordedAt !== null && !/^\d{4}-\d{2}-\d{2}$/.test(c.recordedAt),
		)
	)
		return null;
	if (!frame.reportId) return published === undefined ? result : null;
	const parsed = PublicReportV2Artifact.strict().safeParse(published);
	if (!parsed.success) return null;
	const report = parsed.data;
	const points = new Map(result.snapshot.points.map((p) => [p.id, p]));
	const conversations = new Set(result.snapshot.conversations.map((c) => c.id));
	if (
		!report.popcorns.length ||
		report.projects?.length ||
		report.popcorns.some((p) => {
			const match = points.get(p.id);
			return (
				!match ||
				!match.verified ||
				!p.verified ||
				p.quote !== null ||
				p.demographics.length > 0 ||
				p.phrase !== match.phrase ||
				p.conversationId !== match.conversationId
			);
		}) ||
		report.conversations.some(
			(c) => !conversations.has(c.id) || c.demographics.length > 0,
		)
	)
		return null;
	return { ...result, report };
}
