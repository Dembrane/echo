import { t } from "@lingui/core/macro";
import { Button, Text } from "@mantine/core";
import { ProjectorScreenIcon, StopCircleIcon } from "@phosphor-icons/react";
import classes from "./Presentation.module.css";
import type { Status, useProjector } from "./screenChannel";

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

export function RoomControls({
	screen,
	disabled,
	compact,
}: {
	screen: ReturnType<typeof useProjector>;
	disabled?: boolean;
	compact?: boolean;
}) {
	const { status, active, open, close } = screen;
	const label = active ? t`Clear screen` : t`Show in room`;
	const Icon = active ? StopCircleIcon : ProjectorScreenIcon;
	const problem =
		status === "lost" || status === "unavailable" || status === "blank";
	return (
		<>
			<Text
				className={
					problem ? classes.problem : compact ? "sr-only" : classes.status
				}
				size="xs"
				c="dimmed"
				role="status"
			>
				{status ? statusText(status) : t`Room preview`}
			</Text>
			<Button
				size="sm"
				className={compact ? classes.project : undefined}
				onClick={active ? close : open}
				disabled={!active && disabled}
				aria-label={label}
				title={label}
				leftSection={<Icon size={18} aria-hidden />}
			>
				{label}
			</Button>
		</>
	);
}
