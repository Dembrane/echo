import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Paper, Stack, Text } from "@mantine/core";
import { ArrowSquareOutIcon } from "@phosphor-icons/react";

/** The label of the receipt link line at the end of the project context. */
export const receiptLinkLabel = () => t`Started from this receipt`;

interface ReceiptSeedNoticeProps {
	/** The receipt's title; null while it loads or when it has none. */
	title: string | null;
	/** The receipt could not be read: the handoff is gone, creating still works. */
	failed: boolean;
	/** "start": a template is still to be picked. "name": the fields are filled. */
	step: "start" | "name";
	onOpen: () => void;
	onDismiss: () => void;
}

/**
 * Create project opened from a receipt handed over by the portal (/start/receipt): which
 * receipt fills the name and context, a way to read it, and a way to start without it.
 */
export const ReceiptSeedNotice = ({
	title,
	failed,
	step,
	onOpen,
	onDismiss,
}: ReceiptSeedNoticeProps) => (
	<Paper withBorder p="md" data-testid="receipt-seed-notice">
		{failed ? (
			<Text size="sm" data-testid="receipt-seed-notice-failed">
				<Trans>
					The receipt could not be loaded. You can still create the project.
				</Trans>
			</Text>
		) : (
			<Stack gap="xs">
				<Text size="sm">
					{title ? (
						<Trans>Starting from your receipt: {title}.</Trans>
					) : (
						<Trans>Starting from your receipt.</Trans>
					)}{" "}
					{step === "start" ? (
						<Trans>
							Pick a template; the receipt goes into the project context.
						</Trans>
					) : (
						<Trans>The receipt is in the project context.</Trans>
					)}
				</Text>
				<Group gap="xs">
					<Button
						variant="subtle"
						size="xs"
						className="app-flush"
						leftSection={<ArrowSquareOutIcon size={16} aria-hidden />}
						onClick={onOpen}
						data-testid="receipt-seed-open"
					>
						<Trans>Open the receipt</Trans>
					</Button>
					<Button
						variant="subtle"
						color="gray"
						size="xs"
						onClick={onDismiss}
						data-testid="receipt-seed-dismiss"
					>
						<Trans>Start without it</Trans>
					</Button>
				</Group>
			</Stack>
		)}
	</Paper>
);
