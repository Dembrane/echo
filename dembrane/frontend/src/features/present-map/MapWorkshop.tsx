import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Switch, Text } from "@mantine/core";
import { useMemo, useState } from "react";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { RoomPreview } from "./room/RoomPreview";
import { StoryPanel } from "./StoryPanel";
import { captureStep, resolveStep } from "./story";
import type { useRehearsal } from "./useRehearsal";
import { initialPilotView, PilotViewer } from "./viewer";

export function MapWorkshop({
	projectId,
	snapshot,
	rehearsal,
}: {
	snapshot: PilotSnapshot;
	projectId: string;
	rehearsal: ReturnType<typeof useRehearsal>;
}) {
	const [view, setView] = useState(initialPilotView);
	const [preview, setPreview] = useState(false);
	const [roomOnly, setRoomOnly] = useState(false);
	const eligible = useMemo(() => {
		const points = snapshot.points.filter((p) => p.roomEligible);
		const ids = new Set(points.map((p) => p.conversationId));
		return {
			...snapshot,
			conversations: snapshot.conversations.filter((c) => ids.has(c.id)),
			points,
		};
	}, [snapshot]);
	const filtered = roomOnly ? eligible : snapshot;
	const { story, following, dispatch } = rehearsal;
	const step = story.steps.find((s) => s.chapter.id === story.activeId);
	const resolved = useMemo(
		() => (step ? resolveStep(step, snapshot) : null),
		[step, snapshot],
	);
	const draft = useMemo(
		() => (following ? null : captureStep(filtered, view, "draft")),
		[filtered, view, following],
	);
	if (preview && step)
		return (
			<RoomPreview
				snapshot={snapshot}
				projectId={projectId}
				story={story}
				onStep={(id) => dispatch({ id, type: "select" })}
				onExit={() => setPreview(false)}
			/>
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
			{following && resolved?.roomEligible && (
				<Group>
					<Button size="sm" onClick={() => setPreview(true)}>
						<Trans>Preview for the room</Trans>
					</Button>
				</Group>
			)}
			{!following &&
				(roomOnly ||
					(eligible.points.length > 0 &&
						eligible.points.length < snapshot.points.length)) && (
					<Switch
						checked={roomOnly}
						onChange={(event) => {
							setRoomOnly(event.currentTarget.checked);
							setView({ ...view, playback: false, selectedId: null });
						}}
						label={<Trans>Only show points available to the room</Trans>}
					/>
				)}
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
				<PilotViewer snapshot={filtered} view={view} onChange={setView} />
			)}
		</Stack>
	);
}
