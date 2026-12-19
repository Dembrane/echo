import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Box, Button, Group, Text } from "@mantine/core";
import {
	GearSixIcon,
	MicrophoneIcon,
	PauseIcon,
	StopIcon,
} from "@phosphor-icons/react";
import { Logo } from "@/components/common/Logo";
import { testId } from "@/lib/testUtils";
import { portalButtons } from "@/portal/components/frame/portalButtons";
import { type ChannelTone, LiveSpline } from "./LiveSpline";

/** mm:ss, with hours in front when there are any. */
export const formatRecordingTime = (seconds: number): string => {
	const s = Math.max(0, Math.floor(seconds));
	const pad = (n: number) => n.toString().padStart(2, "0");
	const hours = Math.floor(s / 3600);
	const rest = `${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
	return hours > 0 ? `${pad(hours)}:${rest}` : rest;
};

export interface PortalChannelProps {
	state: "idle" | "live" | "held";
	/** Shown in "live" and "held". */
	seconds: number;
	/** The recorder's non-resetting level read (peekAudioLevel). */
	level: () => number;
	/** Unused: the line follows `level` over time. Still accepted so callers need no change. */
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
 * line and Stop; the settings gear always. The controls share a single row.
 */
export const PortalChannel = ({
	state,
	seconds,
	level,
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
			className="flex-none border-b py-1 pr-1 pl-4"
			style={{ borderColor: "var(--app-rule-color)" }}
			data-portal-channel
			data-state={state}
		>
			<Logo hideTitle hideEnvBadge h="36px" className="flex-none" />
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
					<LiveSpline level={level} tone={tone} paused={state === "held"} />
				</>
			) : (
				<Box className="flex-1" />
			)}
			{recording && onStop && (
				<Button
					onClick={onStop}
					{...portalButtons.channel}
					className="shrink-0"
					data-wrap
					variant="filled"
					color="red"
					leftSection={<StopIcon size={16} weight="light" />}
					disabled={stopDisabled}
					loading={stopLoading}
					{...testId("portal-audio-stop-button")}
				>
					<Trans id="participant.button.stop">Stop</Trans>
				</Button>
			)}
			{!recording && onRecord && (
				<Button
					onClick={onRecord}
					{...portalButtons.channel}
					className="shrink-0"
					px="md"
					leftSection={<MicrophoneIcon size={16} weight="light" />}
					loading={recordLoading}
					{...testId("portal-channel-record-button")}
				>
					<Trans id="participant.button.record">Record</Trans>
				</Button>
			)}
			<ActionIcon
				onClick={onSettings}
				title={t`Settings`}
				aria-label={t`Settings`}
				size="xl"
				className="flex-none"
				{...testId("portal-header-settings-button")}
			>
				<GearSixIcon size={20} weight="light" />
			</ActionIcon>
		</Group>
	);
};
