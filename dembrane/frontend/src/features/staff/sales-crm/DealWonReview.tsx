import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group, Modal, Stack, Text } from "@mantine/core";
import type { CrmDeal, CrmDealStage } from "./api";

export function needsWonReview(from: CrmDealStage | null, to: CrmDealStage) {
	return to === "won" && from !== "won";
}

export function evidenceFor(deal: CrmDeal) {
	return {
		billingComplete: deal.billing_complete,
		dpaSigned: deal.dpa_signed,
		name: deal.name,
		offerSigned: (deal.signed_offers_count ?? 0) > 0,
		organisation: deal.org_name ?? deal.org_id,
	};
}

type Props = {
	name: string;
	organisation: string;
	dpaSigned?: boolean;
	offerSigned: boolean;
	billingComplete?: boolean;
	onCancel: () => void;
	onConfirm: () => void;
};

/** All ways of entering Won can start the same automatic mail flow. */
export function DealWonReview({
	name,
	organisation,
	dpaSigned,
	offerSigned,
	billingComplete,
	onCancel,
	onConfirm,
}: Props) {
	const ready = dpaSigned && offerSigned && billingComplete;
	return (
		<Modal
			opened
			onClose={onCancel}
			title={<Trans>Mark this deal as won?</Trans>}
		>
			<Stack gap="md">
				<Text fw={600}>
					{name} · {organisation}
				</Text>
				{!ready && (
					<Alert color="orange">
						<Stack gap="xs">
							{!dpaSigned && (
								<Trans>
									No signed data processing agreement (DPA) is confirmed.
								</Trans>
							)}
							{!offerSigned && (
								<Trans>No signed offer is linked to this deal.</Trans>
							)}
							{!billingComplete && (
								<Trans>Billing details have not been confirmed.</Trans>
							)}
						</Stack>
					</Alert>
				)}
				<Text size="sm">
					<Trans>
						Marking a deal won can start automatic emails. It does not record a
						signature or payment.
					</Trans>
				</Text>
				<Group gap="sm" justify="flex-end">
					<Button data-autofocus variant="default" onClick={onCancel}>
						<Trans>Cancel</Trans>
					</Button>
					<Button onClick={onConfirm}>
						{ready ? (
							<Trans>Confirm won</Trans>
						) : (
							<Trans>Mark won anyway</Trans>
						)}
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
