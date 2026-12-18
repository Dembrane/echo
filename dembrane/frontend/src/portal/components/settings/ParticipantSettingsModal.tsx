import { Trans } from "@lingui/react/macro";
import { Anchor, Button, Modal } from "@mantine/core";
import { QrCodeIcon } from "@phosphor-icons/react";
import { PREVIEW_PR } from "@/config";
import { testId } from "@/lib/testUtils";
import { MicrophoneCheck } from "./MicrophoneCheck";

interface ParticipantSettingsModalProps {
	opened: boolean;
	onClose: () => void;
	onMicTestSuccess?: (success: boolean) => void;
	/** When given, a last row opens the session QR (the recording screen has no header). */
	onShare?: () => void;
}

// PR previews only, so the portal logo stays clean.
const PreviewNote = ({ number, url }: { number: number; url: string }) => (
	<div className="mt-6">
		<Anchor
			size="xs"
			c="dimmed"
			target="_blank"
			rel="noreferrer"
			href={url}
			className="inline-flex items-center"
			{...testId("portal-settings-preview-pr")}
		>
			<Trans>Preview of PR #{number}</Trans>
		</Anchor>
	</div>
);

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
			{PREVIEW_PR && <PreviewNote {...PREVIEW_PR} />}
		</Modal>
	);
}
