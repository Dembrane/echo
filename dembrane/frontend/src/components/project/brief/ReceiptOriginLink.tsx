import { t } from "@lingui/core/macro";
import { Button, Group, Text } from "@mantine/core";
import { ArrowSquareOutIcon } from "@phosphor-icons/react";
import { PARTICIPANT_BASE_URL } from "@/config";

const escaped = PARTICIPANT_BASE_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The portal's read-only receipt, as lib/receiptHandoff.ts receiptLinkOf writes it, with an
// optional language in front of the project id.
const RECEIPT_LINK = new RegExp(
	`${escaped}/(?:[a-z]{2}(?:-[A-Z]{2})?/)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/receipt\\?k=r1\\.[A-Za-z0-9_-]{20,200}`,
);

/** The first receipt link in a project context, or null. Found by its address, not its label. */
export const findReceiptLink = (context: string | null | undefined) =>
	context?.match(RECEIPT_LINK)?.[0] ?? null;

/**
 * A project started from a portal receipt keeps the receipt's link as the last line of its
 * context. This line on the brief opens it. A button, so the token is never in an href.
 */
export const ReceiptOriginLink = ({
	context,
}: {
	context: string | null | undefined;
}) => {
	const link = findReceiptLink(context);
	if (!link) return null;
	return (
		<Group gap="xs" wrap="wrap" data-testid="project-brief-receipt">
			<Text size="sm">{t`This project started from a receipt.`}</Text>
			<Button
				variant="subtle"
				size="xs"
				className="app-flush"
				leftSection={<ArrowSquareOutIcon size={16} aria-hidden />}
				onClick={() => window.open(link, "_blank", "noopener")}
				data-testid="project-brief-receipt-open"
			>
				{t`Open the receipt`}
			</Button>
		</Group>
	);
};
