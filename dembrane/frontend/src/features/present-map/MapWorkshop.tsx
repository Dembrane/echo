import { Trans } from "@lingui/react/macro";
import { Stack, Text } from "@mantine/core";
import { useMemo, useState } from "react";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { StoryPanel } from "./StoryPanel";
import { captureStep, resolveStep } from "./story";
import type { useRehearsal } from "./useRehearsal";
import { initialPilotView, PilotViewer } from "./viewer";

export function MapWorkshop({
	snapshot,
	rehearsal,
}: {
	snapshot: PilotSnapshot;
	rehearsal: ReturnType<typeof useRehearsal>;
}) {
	const [view, setView] = useState(initialPilotView);
	const { story, following, dispatch } = rehearsal;
	const step = story.steps.find((s) => s.chapter.id === story.activeId);
	const resolved = useMemo(
		() => (step ? resolveStep(step, snapshot) : null),
		[step, snapshot],
	);
	const draft = useMemo(
		() => (following ? null : captureStep(snapshot, view, "draft")),
		[snapshot, view, following],
	);
	return (
		<Stack gap="sm">
			<StoryPanel
				{...rehearsal}
				snapshot={snapshot}
				onHide={(hide) => {
					if (hide && following && resolved) setView(resolved.view);
					rehearsal.onHide(hide);
				}}
				onAdd={
					draft
						? () =>
								dispatch({
									step: {
										...draft,
										chapter: { ...draft.chapter, id: crypto.randomUUID() },
									},
									type: "add",
								})
						: null
				}
			/>
			{following && resolved && !resolved.roomEligible && (
				<Text c="dimmed" size="sm">
					<Trans>
						This step is private because some of its sources cannot be shown in
						the room.
					</Trans>
				</Text>
			)}
			{following && !resolved ? (
				<Text role="status" size="sm">
					<Trans>
						A source changed or was removed. Explore the Map to choose a new
						view for this step.
					</Trans>
				</Text>
			) : following && resolved ? (
				<PilotViewer
					key={step?.chapter.id}
					snapshot={resolved.snapshot}
					view={resolved.view}
					readOnly
					onChange={() => {}}
				/>
			) : (
				<PilotViewer snapshot={snapshot} view={view} onChange={setView} />
			)}
		</Stack>
	);
}
