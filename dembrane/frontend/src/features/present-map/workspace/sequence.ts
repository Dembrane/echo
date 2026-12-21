import { t } from "@lingui/core/macro";
import type {
	PilotPoint,
	PilotSnapshot,
} from "@/features/report-v2/contract/present-map.gen";
import { captureStep, type RehearsalStep } from "../story";
import { initialPilotView, type PilotView } from "../viewer/model";

/** An editable running order, not a conclusion or a popularity ranking.
 * Resolve the wording at display time so stale results cannot live on in a draft. */
export function suggestSequence(snapshot: PilotSnapshot, view: PilotView) {
	const steps: RehearsalStep[] = [];
	const add = (scene: PilotView, title: string) => {
		const captured = captureStep(snapshot, scene, crypto.randomUUID());
		if (captured)
			steps.push({ ...captured, chapter: { ...captured.chapter, title } });
	};
	if (snapshot.points.length > 1) {
		add(
			{ ...initialPilotView, entity: view.entity, layout: view.layout },
			t`What did people bring up?`,
		);
	}
	const points = snapshot.points;
	const included = new Set<string>();
	const speakers = new Set<string>();
	const pick = (test: (point: PilotPoint) => boolean, title: string) => {
		const choices = points.filter((p) => !included.has(p.id) && test(p));
		const selected =
			choices.find((p) => !speakers.has(p.conversationId) && p.verified) ??
			choices.find((p) => !speakers.has(p.conversationId)) ??
			choices[0];
		if (!selected) return;
		included.add(selected.id);
		speakers.add(selected.conversationId);
		add({ ...initialPilotView, selectedId: selected.id }, title);
	};
	if (view.selectedId)
		pick(
			(p) =>
				(view.entity === "points" ? p.id : p.conversationId) ===
				view.selectedId,
			t`A closer look`,
		);
	else if (points.some((p) => p.kind === "need"))
		pick((p) => p.kind === "need", t`What do people need?`);
	else
		pick(
			(p) => p.kind !== "objection" && p.kind !== "question",
			t`A starting point`,
		);
	if (points.some((p) => p.kind === "objection" && !included.has(p.id)))
		pick((p) => p.kind === "objection", t`What gives people pause?`);
	else
		pick(
			(p) => !speakers.has(p.conversationId) && p.kind !== "question",
			t`Another conversation`,
		);
	if (points.some((p) => p.kind === "question" && !included.has(p.id)))
		pick((p) => p.kind === "question", t`What is still open?`);
	else
		pick((p) => p.kind === "idea" || p.kind === "todo", t`What could we try?`);
	if (!steps.length) pick(() => true, t`A closer look`);
	return steps;
}
