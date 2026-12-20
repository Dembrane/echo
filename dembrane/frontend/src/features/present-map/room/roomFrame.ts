import { z } from "zod";
import { POPCORN_MAX } from "@/features/report-v2/contract/contract.gen";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import {
	type RehearsalStep,
	type ResolvedStep,
	resolveReferences,
	stepReferences,
} from "../story";

const node = z.string().regex(/^[A-Za-z0-9_-]{12}$/);
const revision = z.string().regex(/^[A-Za-z0-9_-]{20}$/);

/** The only information allowed across the window boundary. No chapter
 * title, filter text, passages, messages or host snapshot cross with it. */
export const RoomFrame = z
	.object({
		entity: z.enum(["points", "conversations"]),
		ids: z.array(node).min(1).max(POPCORN_MAX),
		layout: z.enum(["columns", "timeline"]),
		playback: z.boolean(),
		projectId: z.string().uuid(),
		revisions: z.array(revision).min(1).max(POPCORN_MAX),
		selectedId: node.nullable(),
		stepId: z.string().regex(/^[a-z0-9-]{1,40}$/),
	})
	.strict();
export type RoomFrame = z.infer<typeof RoomFrame>;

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
	snapshot: PilotSnapshot,
): ResolvedStep | null {
	if (snapshot?.audience !== "room") return null;
	const result = resolveReferences(frame, snapshot);
	if (
		!result?.roomEligible ||
		result.snapshot.points.some((p) => p.evidence !== null) ||
		result.snapshot.conversations.some(
			(c) => c.recordedAt !== null && !/^\d{4}-\d{2}-\d{2}$/.test(c.recordedAt),
		)
	)
		return null;
	return result;
}
