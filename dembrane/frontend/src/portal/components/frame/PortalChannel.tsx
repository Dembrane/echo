import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Box, Button, Group, Text } from "@mantine/core";
import {
	GearSixIcon,
	MicrophoneIcon,
	PauseIcon,
	StopIcon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Logo } from "@/components/common/Logo";
import { testId } from "@/lib/testUtils";
import { type ChannelTone, LiveSpline } from "./LiveSpline";

/** mm:ss, with hours in front when there are any. */
export const formatRecordingTime = (seconds: number): string => {
	const s = Math.max(0, Math.floor(seconds));
	const pad = (n: number) => n.toString().padStart(2, "0");
	const hours = Math.floor(s / 3600);
	const rest = `${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
	return hours > 0 ? `${pad(hours)}:${rest}` : rest;
};

/**
 * A 44 px tap area around a compact pill. Mantine's Button clips its own overflow, so the
 * tap is taken here: a click on the pill bubbles up, a tap beside it lands here. The button
 * inside stays the keyboard and screen reader target and has no handler of its own.
 */
const TouchTarget = ({
	onTap,
	disabled,
	children,
}: {
	onTap: () => void;
	disabled: boolean;
	children: ReactNode;
}) => (
	<Box
		className="inline-flex min-h-11 flex-none cursor-pointer items-center"
		onClick={disabled ? undefined : onTap}
		data-touch-target
	>
		{children}
	</Box>
);

export interface PortalChannelProps {
	state: "idle" | "live" | "held";
	/** Shown in "live" and "held". */
	seconds: number;
	/** The recorder's non-resetting level read (peekAudioLevel). */
	level: () => number;
	/** The recorder's voice-band spectrum (getFrequencyData). Without it the line follows `level`. */
	frequencyData?: () => Uint8Array | null;
	tone: ChannelTone;
	/** "live" and "held". */
	onStop?: () => void;
	stopDisabled?: boolean;
	stopLoading?: boolean;
	/** "idle", when given: a compact Record where Stop sits. */
	onRecord?: () => void;
	recordLoading?: boolean;
	onSettings: () => void;
}

/**
 * The top band of the recording screen: the logo, and while recording the time, the live
 * line and Stop; the settings gear always. One 48 px row.
 */
export const PortalChannel = ({
	state,
	seconds,
	level,
	frequencyData,
	tone,
	onStop,
	stopDisabled,
	stopLoading,
	onRecord,
	recordLoading,
	onSettings,
}: PortalChannelProps) => {
	const recording = state !== "idle";
	return (
		<Group
			gap="sm"
			wrap="nowrap"
			align="center"
			className="h-12 flex-none border-b px-4"
			style={{ borderColor: "var(--app-rule-color)" }}
			data-portal-channel
			data-state={state}
		>
			<Logo hideTitle hideEnvBadge h="24px" className="flex-none" />
			{recording ? (
				<>
					<Box
						aria-hidden
						className="h-4 w-px flex-none"
						style={{ background: "var(--app-rule-color)" }}
					/>
					<Group
						gap="xs"
						wrap="nowrap"
						align="center"
						className="flex-none"
						{...testId("portal-audio-recording-timer")}
					>
						{state === "held" ? (
							<PauseIcon size={16} weight="light" />
						) : (
							<Box
								aria-hidden
								className="h-2 w-2 animate-pulse rounded-full motion-reduce:animate-none"
								style={{ background: "var(--app-danger)" }}
							/>
						)}
						<Text size="sm" className="tabular-nums">
							{formatRecordingTime(seconds)}
						</Text>
					</Group>
					<LiveSpline
						level={level}
						frequencyData={frequencyData}
						tone={tone}
						paused={state === "held"}
					/>
				</>
			) : (
				<Box className="flex-1" />
			)}
			{recording && onStop && (
				<TouchTarget onTap={onStop} disabled={!!(stopDisabled || stopLoading)}>
					<Button
						size="compact-sm"
						variant="filled"
						color="red"
						leftSection={<StopIcon size={16} weight="light" />}
						disabled={stopDisabled}
						loading={stopLoading}
						{...testId("portal-audio-stop-button")}
					>
						<Trans id="participant.button.stop">Stop</Trans>
					</Button>
				</TouchTarget>
			)}
			{!recording && onRecord && (
				<TouchTarget onTap={onRecord} disabled={!!recordLoading}>
					<Button
						size="compact-sm"
						leftSection={<MicrophoneIcon size={16} weight="light" />}
						loading={recordLoading}
						{...testId("portal-channel-record-button")}
					>
						<Trans id="participant.button.record">Record</Trans>
					</Button>
				</TouchTarget>
			)}
			<ActionIcon
				onClick={onSettings}
				title={t`Settings`}
				aria-label={t`Settings`}
				className="flex-none"
				{...testId("portal-header-settings-button")}
			>
				<GearSixIcon size={20} weight="light" />
			</ActionIcon>
		</Group>
	);
};
