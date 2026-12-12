import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Group, Stack, Text, Title } from "@mantine/core";
import { SealCheckIcon } from "@phosphor-icons/react";
import { Fragment, type ReactNode } from "react";
import { toast } from "@/components/common/Toaster";
import type { ReceiptItemView } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import {
	useDecideReceiptItem,
	useEditReceiptItem,
	useReceipt,
} from "./hooks/receipt";
import { PrivateAbridgement } from "./PrivateAbridgement";
import { ReceiptItem } from "./ReceiptItem";

const RULE = { borderColor: "var(--app-rule-color)" };

/** One part of the receipt, ruled off from the one above it. */
const Part = ({ children, id }: { children: ReactNode; id?: string }) => (
	<Box className="border-t py-4" style={RULE} {...(id ? testId(id) : {})}>
		{children}
	</Box>
);

/**
 * The receipt on the finish page, under "Your receipt": decided items in deck order
 * (popcorns under their own heading), then every pending one under "Not checked yet".
 * It reads as one document: a header with the date of the last check, then each part
 * between rules. The landscape slot is a read-only seam. Absent when the conversation has
 * no receipt.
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

	const notSaved = () => {
		toast.error(t`Your change was not saved. Try again.`);
	};
	const busy = (id: string) =>
		(decide.isPending && decide.variables?.itemId === id) ||
		(edit.isPending && edit.variables?.itemId === id);

	const firstSummary = view.items.find((item) => item.block === "summary");
	const render = (item: ReceiptItemView) => (
		<Fragment key={item.id}>
			<ReceiptItem
				item={item}
				kinds={view.popcorn_kinds}
				busy={busy(item.id)}
				editMode={editMode}
				// mutateAsync, not mutate's callbacks: those fire only for the latest call.
				onDecide={(status) =>
					decide
						.mutateAsync({ itemId: item.id, rev: item.rev, status })
						.then(() => undefined, notSaved)
				}
				onSave={(change) =>
					edit
						.mutateAsync({
							approve: true,
							itemId: item.id,
							rev: item.rev,
							...change,
						})
						.then(
							() => true,
							() => {
								notSaved();
								return false;
							},
						)
				}
			/>
			{firstSummary === item && !editMode && (
				<PrivateAbridgement conversationId={conversationId} finished />
			)}
		</Fragment>
	);

	const decided = view.items.filter((i) => i.status !== "pending");
	const popcorns = decided.filter((i) => i.block === "popcorn");
	const pending = view.items.filter((i) => i.status === "pending");

	const checkedAt = decided
		.map((i) => i.decided_at)
		.filter((d): d is string => !!d)
		.sort()
		.at(-1);

	return (
		<Box
			className="border-b"
			style={RULE}
			{...testId("portal-receipt-section")}
		>
			<Group
				justify="space-between"
				align="center"
				wrap="nowrap"
				className="border-t-2 py-4"
				style={RULE}
			>
				<Title order={2}>
					<Trans id="participant.receipt.section.title">Your receipt</Trans>
				</Title>
				{checkedAt && (
					<Group
						gap="xs"
						wrap="nowrap"
						align="center"
						{...testId("portal-receipt-checked")}
					>
						<SealCheckIcon size={16} weight="light" aria-hidden />
						<Text size="sm" c="dimmed">
							{new Date(checkedAt).toLocaleDateString(i18n.locale, {
								day: "numeric",
								month: "long",
								year: "numeric",
							})}
						</Text>
					</Group>
				)}
			</Group>
			<Text size="sm" c="dimmed" mb="md">
				<Trans>
					Your host can see earlier versions, your feedback and cards you skip
					or leave out.
				</Trans>
			</Text>
			{decided
				.filter((i) => i.block !== "popcorn")
				.map((item) => (
					<Part key={item.id}>{render(item)}</Part>
				))}
			{popcorns.length > 0 && (
				<Part id="portal-receipt-popcorns">
					<Stack gap="lg">
						<Title order={5}>{t`Popcorns`}</Title>
						{popcorns.map(render)}
					</Stack>
				</Part>
			)}
			{pending.length > 0 && (
				<Part id="portal-receipt-not-checked">
					<Stack gap="lg">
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
				</Part>
			)}
			{view.landscape_status === "pending" && (
				<div {...testId("portal-receipt-landscape-slot")} />
			)}
		</Box>
	);
};
