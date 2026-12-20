import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import {
	CaretLeftIcon,
	CaretRightIcon,
	ProjectorScreenIcon,
} from "@phosphor-icons/react";
import { useMemo } from "react";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { type Rehearsal, resolveStep } from "../story";
import { PilotViewer } from "../viewer";
import { frameFor } from "./roomFrame";
import { type Status, useProjector } from "./screenChannel";
import { useRoomRead } from "./useRoomRead";

function statusText(status: Status) {
	switch (status) {
		case "ready":
			return t`This step is on the room screen.`;
		case "opening":
			return t`Waiting for the room screen…`;
		case "checking":
			return t`Checking the room screen…`;
		case "lost":
			return t`The room screen did not respond. Allow pop-ups and try again.`;
		case "unavailable":
			return t`This browser could not open a room screen. You can still rehearse privately.`;
		case "blank":
			return t`The room screen is clear.`;
	}
}

export function RoomPreview({
	snapshot,
	projectId,
	story,
	onStep,
	onExit,
}: {
	snapshot: PilotSnapshot;
	projectId: string;
	story: Rehearsal;
	onStep: (id: string) => void;
	onExit: () => void;
}) {
	const index = story.steps.findIndex((s) => s.chapter.id === story.activeId);
	const selected = story.steps[index];
	const eligible =
		!!selected && !!resolveStep(selected, snapshot)?.roomEligible;
	const frame = useMemo(
		() => (eligible && selected ? frameFor(projectId, selected) : null),
		[eligible, projectId, selected],
	);
	const read = useRoomRead(frame);
	const screen = useProjector(read.state === "ready" ? frame : null);
	const move = (offset: -1 | 1) => {
		const step = story.steps[index + offset];
		if (step) onStep(step.chapter.id);
	};
	return (
		<Stack gap="sm">
			<Group justify="space-between">
				<Title order={3}>
					<Trans>Room preview</Trans>
				</Title>
				<Group gap="xs">
					<Button
						size="sm"
						variant="subtle"
						onClick={() => {
							screen.close();
							onExit();
						}}
					>
						<Trans>Back to rehearsal</Trans>
					</Button>
					{screen.active ? (
						<Button size="sm" onClick={screen.close}>
							<Trans>Clear screen</Trans>
						</Button>
					) : (
						<Button
							size="sm"
							disabled={read.state !== "ready"}
							leftSection={<ProjectorScreenIcon size={18} />}
							onClick={screen.open}
						>
							<Trans>Show in room</Trans>
						</Button>
					)}
				</Group>
			</Group>
			<Group gap="sm" justify="space-between">
				<Group gap="xs">
					<Button
						size="sm"
						variant="subtle"
						leftSection={<CaretLeftIcon size={16} />}
						onClick={() => move(-1)}
						disabled={index <= 0}
					>
						<Trans>Previous</Trans>
					</Button>
					<Text size="sm">
						{index + 1} / {story.steps.length}
					</Text>
					<Button
						size="sm"
						variant="subtle"
						rightSection={<CaretRightIcon size={16} />}
						onClick={() => move(1)}
						disabled={index >= story.steps.length - 1}
					>
						<Trans>Next</Trans>
					</Button>
				</Group>
				<Text size="sm" c="dimmed" role="status">
					{screen.status ? (
						statusText(screen.status)
					) : (
						<Trans>
							Show this step in a separate window on this computer. The room
							follows when you change steps.
						</Trans>
					)}
				</Text>
			</Group>
			{!frame ? (
				<Text role="status">
					<Trans>
						This step is private or has changed. Its contents cannot be shown in
						the room.
					</Trans>
				</Text>
			) : read.state === "checking" ? (
				<Text role="status">
					<Trans>Checking this view…</Trans>
				</Text>
			) : read.state === "blank" ? (
				<Text role="status">
					<Trans>
						This view is unavailable. Check your connection, access and source
						material.
					</Trans>
				</Text>
			) : (
				<PilotViewer
					key={frame.stepId}
					snapshot={read.content.snapshot}
					view={read.content.view}
					readOnly
					onChange={() => {}}
				/>
			)}
		</Stack>
	);
}
