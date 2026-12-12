import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Button,
	Center,
	Group,
	Loader,
	Modal,
	Stack,
	Text,
} from "@mantine/core";
import {
	CheckCircleIcon,
	FastForwardIcon,
	KeyboardIcon,
	MicrophoneIcon,
	SealCheckIcon,
	WifiSlashIcon,
} from "@phosphor-icons/react";
import { TipBanner } from "@/components/common/TipBanner";
import { testId } from "@/lib/testUtils";

type StopRecordingConfirmationModalProps = {
	opened: boolean;
	close: () => void;
	/** Finishing: waiting for the audio and the finish to reach the server. */
	isStopping: boolean;
	isOnline?: boolean;
	/** This conversation's chunks since the page loaded: `sent` of `total`. */
	uploadProgress?: { sent: number; total: number };
	handleConfirmFinish: () => void;
	/** Also calls off a finish still waiting on the audio. */
	handleResume: () => void;
	handleSwitchToText: () => void;
	showVerifyOnFinish?: boolean;
	handleSkipVerification?: () => void;
	handleVerify?: () => void;
};

/**
 * Stop's one menu: Keep talking (primary), Review what you shared (when Verify is offered),
 * then tertiary actions at the bottom (Skip to the results / Finish and see results, and
 * Switch to text input), each with its icon.
 */
export const StopRecordingConfirmationModal = ({
	opened,
	close,
	isStopping,
	isOnline = true,
	uploadProgress = { sent: 0, total: 0 },
	handleConfirmFinish,
	handleResume,
	handleSwitchToText,
	showVerifyOnFinish = false,
	handleSkipVerification,
	handleVerify,
}: StopRecordingConfirmationModalProps) => {
	const { sent, total } = uploadProgress;
	const isComplete = sent === total;
	const isFinishDisabled = isStopping || !isOnline;
	const verify = showVerifyOnFinish && !!handleVerify;

	const handleKeepTalking = () => {
		handleResume();
		close();
	};

	return (
		<Modal
			opened={opened}
			onClose={() => {
				if (!isStopping) handleKeepTalking();
			}}
			closeOnClickOutside={!isStopping}
			closeOnEscape={!isStopping}
			centered
			title={<Trans id="participant.modal.now_paused.title">Now paused</Trans>}
			size="sm"
			padding="xl"
			{...testId("portal-audio-stop-modal")}
		>
			<Stack gap="lg">
				<Text size="md">
					<Trans id="participant.modal.now_paused.prompt">
						What would you like to do?
					</Trans>
				</Text>

				{!isOnline && (
					<TipBanner
						icon={WifiSlashIcon}
						message={t`Connection lost. Your audio will continue to be saved on device.`}
						color="yellow"
					/>
				)}

				{/* Stays once everything is sent, so it doesn't flash by. */}
				{total > 0 && (
					<Group
						gap="xs"
						justify="flex-start"
						py="xs"
						wrap="nowrap"
						{...testId("portal-audio-upload-progress")}
					>
						{/* One box for both icons, so the text starts in the same place. */}
						<Center w={20} h={20}>
							{isComplete ? (
								<CheckCircleIcon size={20} color="var(--app-success)" />
							) : (
								<Loader size={16} />
							)}
						</Center>
						<Text size="sm" c="dimmed">
							{isComplete ? (
								<Trans id="participant.modal.upload_complete">
									Upload complete: {sent} of{" "}
									<Plural value={total} one="# part" other="# parts" /> sent
								</Trans>
							) : isOnline ? (
								<Trans id="participant.modal.upload_in_progress">
									Uploading audio: {sent} of{" "}
									<Plural value={total} one="# part" other="# parts" /> sent
								</Trans>
							) : (
								<Trans id="participant.modal.upload_awaiting_connection">
									Awaiting connection: {sent} of{" "}
									<Plural value={total} one="# part" other="# parts" /> sent
								</Trans>
							)}
						</Text>
					</Group>
				)}

				<Stack gap="sm">
					<Button
						variant="filled"
						size="md"
						fullWidth
						onClick={handleKeepTalking}
						leftSection={
							<MicrophoneIcon size={20} weight="light" aria-hidden />
						}
						{...testId("portal-audio-stop-resume-button")}
					>
						<Trans id="participant.button.now_paused.keep_talking">
							Keep talking
						</Trans>
					</Button>

					{verify && (
						<Button
							variant="default"
							size="md"
							fullWidth
							onClick={handleVerify}
							disabled={isStopping}
							leftSection={
								<SealCheckIcon size={20} weight="light" aria-hidden />
							}
							{...testId("portal-audio-verify-button")}
						>
							<Trans id="participant.button.now_paused.review">
								Review what you shared
							</Trans>
						</Button>
					)}
				</Stack>

				<Stack gap="xs">
					{verify ? (
						<Button
							variant="subtle"
							color="gray"
							size="md"
							fullWidth
							onClick={handleSkipVerification ?? handleConfirmFinish}
							loading={isStopping}
							disabled={isFinishDisabled}
							leftSection={
								<FastForwardIcon size={20} weight="light" aria-hidden />
							}
							{...testId("portal-audio-verify-skip-button")}
						>
							<Trans id="participant.button.now_paused.skip">
								Skip to the results
							</Trans>
						</Button>
					) : (
						<Button
							variant="subtle"
							color="gray"
							size="md"
							fullWidth
							onClick={handleConfirmFinish}
							loading={isStopping}
							disabled={isFinishDisabled}
							leftSection={
								<CheckCircleIcon size={20} weight="light" aria-hidden />
							}
							{...testId("portal-audio-stop-finish-button")}
						>
							<Trans id="participant.button.now_paused.finish">
								Finish and see results
							</Trans>
						</Button>
					)}

					<Button
						variant="subtle"
						color="gray"
						size="md"
						fullWidth
						onClick={handleSwitchToText}
						disabled={isStopping}
						leftSection={<KeyboardIcon size={20} weight="light" aria-hidden />}
						{...testId("portal-audio-stop-switch-to-text-link")}
					>
						<Trans id="participant.link.switch.text">
							Switch to text input
						</Trans>
					</Button>
				</Stack>
			</Stack>
		</Modal>
	);
};
