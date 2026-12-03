import { Trans } from "@lingui/react/macro";
import { Button, Modal } from "@mantine/core";
import { QrCodeIcon } from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";
import { MicrophoneCheck } from "./MicrophoneCheck";

interface ParticipantSettingsModalProps {
	opened: boolean;
	onClose: () => void;
	onMicTestSuccess?: (success: boolean) => void;
	/** When given, a last row opens the session QR (the recording screen has no header). */
	onShare?: () => void;
}

export function ParticipantSettingsModal({
	opened,
	onClose,
	onMicTestSuccess = () => {},
	onShare,
}: ParticipantSettingsModalProps) {
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={<Trans id="participant.settings.modal.title">Settings</Trans>}
			size="sm"
			padding="xl"
			centered
			{...testId("portal-settings-modal")}
		>
			<MicrophoneCheck
				onContinue={(_id: string) => {
					onClose();
				}}
				onMicTestSuccess={onMicTestSuccess}
				isInModal={true}
			/>
			{onShare && (
				<Button
					variant="subtle"
					mt="md"
					leftSection={<QrCodeIcon size={20} weight="light" />}
					onClick={onShare}
					{...testId("portal-header-share-button")}
				>
					<Trans id="participant.settings.session_qr">Session QR</Trans>
				</Button>
			)}
		</Modal>
	);
}
