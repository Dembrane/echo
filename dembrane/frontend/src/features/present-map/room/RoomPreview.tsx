import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Text } from "@mantine/core";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useReportsV2 } from "@/features/report-v2/api";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { ENABLE_REPORT_V2 } from "@/features/report-v2/flag";
import type { StartingTurn } from "../presentation/Popcorn";
import { type Rehearsal, resolveStep } from "../story";
import { Presentation } from "./Presentation";
import classes from "./Presentation.module.css";
import { RoomControls } from "./RoomControls";
import { frameFor, openingFrame, reportFrame } from "./roomFrame";
import { useProjector } from "./screenChannel";
import { useRoomRead } from "./useRoomRead";

export function ProjectRoom(props: Parameters<typeof RoomPreview>[0]) {
	const reports = useReportsV2(props.projectId, { enabled: ENABLE_REPORT_V2 });
	if (ENABLE_REPORT_V2 && reports.isPending)
		return <Text p="md" role="status">{t`Checking this view…`}</Text>;
	const published = !reports.isError
		? reports.data?.reports.find((r) => r.status === "published")?.id
		: undefined;
	return <RoomPreview {...props} live report={published} />;
}

export function RoomPreview({
	turn,
	report,
	opening = false,
	live = false,
	snapshot,
	projectId,
	story,
	onStep,
	onExit,
}: {
	turn?: StartingTurn;
	report?: number;
	opening?: boolean;
	live?: boolean;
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
	const [published, setPublished] = useState(
		!!report &&
			selected?.chapter.viewId === "connections" &&
			selected.chapter.stage.entityMode === "popcorns" &&
			!selected.playback &&
			!selected.chapter.stage.focusIds.length,
	);
	const reportId = published ? report : undefined;
	const frame = useMemo(() => {
		if (opening) return openingFrame(projectId, "conversations");
		const source = eligible && selected ? frameFor(projectId, selected) : null;
		if (!source) return null;
		return reportId
			? reportFrame(projectId, reportId)
			: live
				? { ...source, live: true as const }
				: source;
	}, [eligible, projectId, selected, reportId, live, opening]);
	const read = useRoomRead(frame);
	const screen = useProjector(read.state === "ready" ? frame : null);
	const move = (offset: -1 | 1) => {
		const step = story.steps[index + offset];
		if (step) onStep(step.chapter.id);
	};
	return (
		<div className={classes.preview}>
			<section className={classes.tools} aria-label={t`Room preview`}>
				<Button
					size="sm"
					color="gray"
					variant="subtle"
					leftSection={<CaretLeftIcon size={16} aria-hidden />}
					onClick={() => {
						screen.close();
						onExit();
					}}
				>{t`Back to rehearsal`}</Button>
				{report && (
					<Group gap={0} role="group" aria-label={t`Source`}>
						<Button
							color="gray"
							size="sm"
							variant="subtle"
							aria-pressed={!!reportId}
							onClick={() => setPublished(true)}
						>{t`Published story`}</Button>
						<Button
							color="gray"
							size="sm"
							variant="subtle"
							aria-pressed={!reportId}
							onClick={() => setPublished(false)}
						>{t`Live Map`}</Button>
					</Group>
				)}
				{story.steps.length > 1 && (
					<Group gap="xs">
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							leftSection={<CaretLeftIcon size={16} aria-hidden />}
							onClick={() => move(-1)}
							disabled={index <= 0}
						>{t`Previous`}</Button>
						<Text size="sm">
							{index + 1} / {story.steps.length}
						</Text>
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							rightSection={<CaretRightIcon size={16} aria-hidden />}
							onClick={() => move(1)}
							disabled={index >= story.steps.length - 1}
						>{t`Next`}</Button>
					</Group>
				)}
				<RoomControls screen={screen} disabled={read.state !== "ready"} />
			</section>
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
				<Presentation
					key={[frame.stepId, reportId].join(".")}
					turn={reportId ? undefined : turn}
					content={read.content}
					broadcast={screen.move}
				/>
			)}
		</div>
	);
}
