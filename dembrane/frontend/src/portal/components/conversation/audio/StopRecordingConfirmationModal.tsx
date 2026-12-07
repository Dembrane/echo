import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import {
	CheckCircleIcon,
	FastForwardIcon,
	KeyboardIcon,
	MicrophoneIcon,
	SealCheckIcon,
} from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";

type StopRecordingConfirmationModalProps = {
	opened: boolean;
	close: () => void;
	isStopping: boolean;
	isUploading?: boolean;
	handleConfirmFinish: () => void;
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
	isUploading = false,
	handleConfirmFinish,
	handleResume,
	handleSwitchToText,
	showVerifyOnFinish = false,
	handleSkipVerification,
	handleVerify,
}: StopRecordingConfirmationModalProps) => {
	const isFinishDisabled = isStopping || isUploading;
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

				{isUploading && (
					<Group gap="xs" justify="flex-start">
						<Loader size="sm" />
						<Text size="sm" c="dimmed">
							<Trans id="participant.modal.uploading">Uploading audio...</Trans>
						</Text>
					</Group>
				)}

				<Stack gap="sm">
					<Button
						variant="filled"
						size="md"
						fullWidth
						onClick={handleKeepTalking}
						disabled={isStopping}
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
