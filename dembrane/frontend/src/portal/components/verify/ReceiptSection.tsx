import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Divider, Stack, Text, Title } from "@mantine/core";
import { toast } from "@/components/common/Toaster";
import type { ReceiptItemView } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import {
	useDecideReceiptItem,
	useEditReceiptItem,
	useReceipt,
} from "./hooks/receipt";
import { ReceiptItem } from "./ReceiptItem";

/**
 * The receipt on the finish page: decided items in deck order, then every pending one
 * under "Not checked yet". Absent when the conversation has no receipt.
 */
export const ReceiptSection = ({
	conversationId,
	enabled,
}: {
	conversationId: string;
	/** Whether the project has Verify on; without it there is no receipt to ask for. */
	enabled: boolean;
}) => {
	const { data: view } = useReceipt(conversationId, enabled);
	const decide = useDecideReceiptItem(conversationId);
	const edit = useEditReceiptItem(conversationId);

	if (!view || view.items.length === 0) return null;

	const notSaved = () => toast.error(t`Your change was not saved. Try again.`);
	const busy = (id: string) =>
		(decide.isPending && decide.variables?.itemId === id) ||
		(edit.isPending && edit.variables?.itemId === id);

	const render = (item: ReceiptItemView) => (
		<ReceiptItem
			key={item.id}
			item={item}
			variant="receipt"
			busy={busy(item.id)}
			// mutateAsync, not mutate's callbacks: those fire only for the latest call.
			onDecide={(status) =>
				decide
					.mutateAsync({ itemId: item.id, rev: item.rev, status })
					.catch(notSaved)
			}
			onSave={(change) =>
				edit
					.mutateAsync({
						approve: true,
						itemId: item.id,
						rev: item.rev,
						...change,
					})
					.catch(notSaved)
			}
		/>
	);

	const decided = view.items.filter((i) => i.status !== "pending");
	const moments = decided.filter((i) => i.block === "popcorn");
	const pending = view.items.filter((i) => i.status === "pending");

	return (
		<Stack gap="lg" {...testId("portal-receipt-section")}>
			{decided.filter((i) => i.block !== "popcorn").map(render)}
			{moments.length > 0 && (
				<Stack gap="md" {...testId("portal-receipt-moments")}>
					<Title order={5}>{t`Moments`}</Title>
					{moments.map(render)}
				</Stack>
			)}
			{pending.length > 0 && (
				<Stack gap="md" {...testId("portal-receipt-not-checked")}>
					<Stack gap="xs">
						<Title order={5}>
							<Trans id="participant.receipt.not_checked.title">
								Not checked yet
							</Trans>
						</Title>
						<Text size="sm" c="dimmed">
							<Trans id="participant.receipt.not_checked.hint">
								These are left out unless you keep them.
							</Trans>
						</Text>
					</Stack>
					{pending.map(render)}
				</Stack>
			)}
			{view.landscape_status === "pending" && (
				<div {...testId("portal-receipt-landscape-slot")} />
			)}
			<Divider />
		</Stack>
	);
};
