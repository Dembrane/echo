import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Divider, Stack, Text, Title } from "@mantine/core";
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
 * The receipt on the finish page, under "Your receipt": decided items in deck order
 * (popcorns under their own heading), then every pending one under "Not checked yet".
 * The landscape slot is a read-only seam. Absent when the conversation has no receipt.
 */
export const ReceiptSection = ({
	conversationId,
	enabled,
	editMode = false,
}: {
	conversationId: string;
	/** Whether the project has Verify on; without it there is no receipt to ask for. */
	enabled: boolean;
	/** The page's Edit is on: every item shows its own controls. */
	editMode?: boolean;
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
			busy={busy(item.id)}
			editMode={editMode}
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
	const popcorns = decided.filter((i) => i.block === "popcorn");
	const pending = view.items.filter((i) => i.status === "pending");

	return (
		<Stack gap="lg" {...testId("portal-receipt-section")}>
			<Box
				className="border-t pt-4"
				style={{ borderColor: "var(--app-rule-color)" }}
			>
				<Title order={4}>
					<Trans id="participant.receipt.section.title">Your receipt</Trans>
				</Title>
			</Box>
			{decided.filter((i) => i.block !== "popcorn").map(render)}
			{popcorns.length > 0 && (
				<Stack gap="md" {...testId("portal-receipt-popcorns")}>
					<Title order={5}>{t`Popcorns`}</Title>
					{popcorns.map(render)}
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
