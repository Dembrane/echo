import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { ArrowLeftIcon, ArrowsClockwiseIcon } from "@phosphor-icons/react";

interface VerifyArtefactErrorProps {
	receipt?: boolean;
	onReload: () => void;
	onGoBack: () => void;
	isReloading: boolean;
}

export const VerifyArtefactError = ({
	receipt,
	onReload,
	onGoBack,
	isReloading,
}: VerifyArtefactErrorProps) => {
	return (
		<Stack justify="center" gap="md" className="h-full px-4">
			<Title order={2}>
				{receipt ? (
					<Trans id="participant.review.reflect">
						What should people remember from this conversation?
					</Trans>
				) : (
					<Trans id="participant.outcome.error.title">
						Unable to load outcome
					</Trans>
				)}
			</Title>
			<Text c="dimmed">
				{receipt ? (
					<Trans id="participant.review.wait">
						Your review cards aren’t ready. Try again or go back to the
						conversation.
					</Trans>
				) : (
					<Trans id="participant.outcome.error.description">
						It looks like we couldn't load this outcome. This might be a
						temporary issue. You can try reloading or go back to select a
						different topic.
					</Trans>
				)}
			</Text>
			{/* Back in the left corner, the pill in the right corner (rules.css). */}
			<Group data-steps justify="space-between" gap="sm">
				<Button
					variant="subtle"
					color="gray"
					size="md"
					leftSection={<ArrowLeftIcon size={20} />}
					onClick={onGoBack}
					disabled={isReloading}
				>
					<Trans id="participant.concrete.artefact.action.button.go.back">
						Back
					</Trans>
				</Button>
				<Button
					variant="filled"
					size="md"
					onClick={onReload}
					loading={isReloading}
					disabled={isReloading}
					leftSection={<ArrowsClockwiseIcon size={20} />}
				>
					{receipt ? (
						<Trans id="participant.receipt.block.try_again">Try again</Trans>
					) : (
						<Trans id="participant.concrete.artefact.action.button.reload">
							Reload page
						</Trans>
					)}
				</Button>
			</Group>
		</Stack>
	);
};
