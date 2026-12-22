import { Trans } from "@lingui/react/macro";
import { Anchor, Modal } from "@mantine/core";
import { useLocation } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { useRefreshMyTickets } from "@/features/support/api";
import { AskForm } from "./Questions";

/** Ask a question, and where to follow it once sent. */
export function AskDialog({
	orgId,
	opened,
	onClose,
	onSent,
	prefill,
	aiProvider,
}: {
	orgId: string;
	opened: boolean;
	onClose: () => void;
	onSent?: (ticketId: string) => void;
	prefill?: { subject: string; body: string };
	aiProvider?: "scaleway" | "google";
}) {
	const refresh = useRefreshMyTickets();
	const { pathname } = useLocation();
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={<Trans>Ask a question</Trans>}
			size="lg"
			data-testid="ask-modal"
		>
			<AskForm
				orgId={orgId}
				side="customer"
				bare
				prefill={prefill}
				{...(aiProvider && { aiProvider })}
				onDone={(sent) => {
					onClose();
					if (!sent) return;
					onSent?.(sent.id);
					refresh();
					toast.success(() => (
						<>
							<Trans>Question sent.</Trans>{" "}
							<Trans>
								Follow it on{" "}
								<Anchor
									data-testid="ask-dialog-support-link"
									component={I18nLink}
									to={`/support/${sent.id}`}
									state={{ back: pathname, from: pathname }}
									inherit
								>
									Support
								</Anchor>
								.
							</Trans>
						</>
					));
				}}
			/>
		</Modal>
	);
}
