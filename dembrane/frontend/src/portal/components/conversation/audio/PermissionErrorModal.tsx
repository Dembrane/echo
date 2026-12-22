import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Divider, Modal, Stack, Text } from "@mantine/core";
import { ArrowsClockwiseIcon, QuestionMarkIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { toast } from "@/components/common/Toaster";
import { checkPermissionError } from "@/lib/utils";

type PermissionErrorModalProps = {
	permissionError: string | null | undefined;
};

export const PermissionErrorModal = ({
	permissionError,
}: PermissionErrorModalProps) => {
	const [troubleShootingGuideOpened, setTroubleShootingGuideOpened] =
		useState(false);

	const handleCheckMicrophoneAccess = async () => {
		const permissionState = await checkPermissionError();
		if (["granted", "prompt"].includes(permissionState ?? "")) {
			window.location.reload();
		} else {
			toast.error(
				t`Microphone access is still denied. Please check your settings and try again.`,
			);
		}
	};

	return (
		<Modal
			opened={!!permissionError}
			onClose={() => true}
			centered
			fullScreen
			transitionProps={{ duration: 200, transition: "fade" }}
			withCloseButton={false}
		>
			<div className="h-full py-4">
				<Stack className="container mx-auto mt-4 max-w-2xl px-2" gap="lg">
					<Text size="md" className="max-w-prose">
						<Trans id="participant.alert.microphone.access.failure">
							Oops! It looks like microphone access was denied. No worries,
							though! We've got a handy troubleshooting guide for you. Feel free
							to check it out. Once you've resolved the issue, come back and
							visit this page again to check if your microphone is ready.
						</Trans>
					</Text>

					<Button
						data-testid="permission-error-modal-open-troubleshooting-guide-button"
						component="a"
						href="https://dembrane.notion.site/Troubleshooting-Microphone-Permissions-All-Languages-bd340257647742cd9cd960f94c4223bb?pvs=74"
						target="_blank"
						size="lg"
						leftSection={<QuestionMarkIcon size={20} />}
						variant={troubleShootingGuideOpened ? undefined : "filled"}
						onClick={() => setTroubleShootingGuideOpened(true)}
					>
						<Trans id="participant.button.open.troubleshooting.guide">
							Open troubleshooting guide
						</Trans>
					</Button>
					<Divider />
					<Button
						data-testid="permission-error-modal-check-microphone-access-button"
						size="lg"
						leftSection={<ArrowsClockwiseIcon size={20} />}
						variant={troubleShootingGuideOpened ? "filled" : undefined}
						onClick={handleCheckMicrophoneAccess}
					>
						<Trans id="participant.button.check.microphone.access">
							Check microphone access
						</Trans>
					</Button>
				</Stack>
			</div>
		</Modal>
	);
};
