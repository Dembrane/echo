import { z } from "zod4";
import {
	MAP_LAYOUTS,
	MapStoryStep,
} from "@/features/report-v2/contract/present-map.gen";

// The chat event carries one copy of each reference, even if eight views
// use the same material. Expand it once, at the same boundary as saved views.
const proposed = z.strictObject({
	project_id: z.string().min(1),
	refs: z
		.array(z.strictObject({ id: z.string(), revision: z.string() }))
		.min(3)
		.max(3000),
	type: z.literal("map_report_proposal"),
	views: z
		.array(
			z.strictObject({
				body: z.string().nullable(),
				entity: z.enum(["points", "conversations"]),
				indices: z.array(z.number().int().min(0).max(2999)).min(1).max(3000),
				layout: z.enum(MAP_LAYOUTS),
				title: z.string(),
			}),
		)
		.min(1)
		.max(8),
	visible_to_user: z.literal(true),
});

export type ReportProposal = {
	projectId: string;
	steps: MapStoryStep[];
};

/** Do not accept partial or malformed proposals, or render the model's
 * arguments as an action before the tool has resolved the references. */
export function parseReportProposal(
	output: unknown,
): ReportProposal | undefined {
	const parsed = proposed.safeParse(output);
	if (!parsed.success) return;
	const { project_id: projectId, refs, views } = parsed.data;
	if (new Set(refs.map((r) => r.id)).size !== refs.length) return;
	const steps: MapStoryStep[] = [];
	const used = new Set<number>();
	for (const { indices, ...view } of views) {
		const step = MapStoryStep.safeParse({
			...view,
			ids: indices.map((i) => refs[i]?.id),
			playback: false,
			revisions: indices.map((i) => refs[i]?.revision),
			selectedId: null,
			stepId: `proposed-${steps.length + 1}`,
		});
		if (!step.success) return;
		for (const i of indices) used.add(i);
		steps.push(step.data);
	}
	if (used.size !== refs.length) return;
	return { projectId, steps };
}
