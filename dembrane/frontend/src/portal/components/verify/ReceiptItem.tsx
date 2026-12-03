import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Box, Button, Group, Stack, Text } from "@mantine/core";
import { PencilSimpleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Markdown } from "@/components/common/Markdown";
import type { ReceiptItemView } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import { type Draft, draftOf, EditFields, emptyDraft } from "./ReceiptCard";
import type { ReceiptItemProps } from "./receiptItemTypes";
import { KIND_ICON, kindLabel, receiptItemLabel } from "./receiptLabels";

const Heading = ({
	item,
	label = receiptItemLabel(item),
}: {
	item: ReceiptItemView;
	label?: string;
}) => {
	const KindIcon = item.block === "popcorn" ? KIND_ICON[item.kind] : null;
	return (
		<Group gap="xs" wrap="nowrap" align="center">
			{KindIcon && <KindIcon size={20} weight="light" aria-hidden />}
			<Text size="sm" c="dimmed">
				{label}
			</Text>
		</Group>
	);
};

/** The receipt page's kicker: a popcorn reads "Popcorn · <kind>", the rest as on the deck. */
const receiptKicker = (item: ReceiptItemView): string => {
	if (item.block !== "popcorn") return receiptItemLabel(item);
	const kind = kindLabel(item.kind);
	return t({
		id: "participant.receipt.popcorn_kicker",
		message: `Popcorn · ${kind}`,
	});
};

/** The item's wording as it reads. */
const Wording = ({
	item,
	struck,
}: {
	item: ReceiptItemView;
	struck: boolean;
}) => {
	const td = struck ? "line-through" : undefined;
	switch (item.block) {
		case "title":
			return (
				<Text size="xl" td={td}>
					{item.text}
				</Text>
			);
		case "summary":
			return (
				<Box td={td}>
					<Markdown className="prose-md" content={item.text} />
				</Box>
			);
		case "demographics":
			return (
				<Stack gap={0} td={td}>
					{item.rows.map((row) => (
						<Group
							key={row.key}
							gap="sm"
							wrap="nowrap"
							align="flex-start"
							py="xs"
							className="border-b"
							style={{ borderColor: "var(--app-rule-color)" }}
						>
							<Text size="sm" c="dimmed" className="w-[44%] flex-shrink-0">
								{row.label}
							</Text>
							{row.value ? (
								<Text size="md">{row.value}</Text>
							) : (
								<Text size="md" c="dimmed">
									<Trans id="participant.receipt.card.not_said">
										Not said yet
									</Trans>
								</Text>
							)}
						</Group>
					))}
				</Stack>
			);
		case "popcorn":
			return (
				<Stack gap="xs">
					<Text size="lg" td={td}>
						<Box
							component="span"
							className="bg-[var(--app-success-tint)] box-decoration-clone px-2"
						>
							{item.phrase}
						</Box>
					</Text>
					{item.quote && (
						<Text size="sm" c="dimmed" td={td}>
							“{item.quote}”
						</Text>
					)}
				</Stack>
			);
	}
};

/** One line of the receipt page, with its own small actions. */
export const ReceiptItem = ({
	item,
	busy = false,
	onDecide,
	onSave,
}: ReceiptItemProps) => {
	const [draft, setDraft] = useState<Draft | null>(null);
	const isPopcorn = item.block === "popcorn";

	const save = () => {
		if (!draft || emptyDraft(draft)) return;
		onSave(draft);
		setDraft(null);
	};

	return (
		<Stack gap="xs" {...testId(`portal-receipt-item-${item.id}`)}>
			<Heading item={item} label={receiptKicker(item)} />
			{draft ? (
				<EditFields item={item} draft={draft} onChange={setDraft} />
			) : (
				<Wording item={item} struck={item.status === "dropped"} />
			)}
			<Group gap="sm" align="center">
				{draft ? (
					<>
						<Button
							size="sm"
							variant="filled"
							onClick={save}
							disabled={busy || emptyDraft(draft)}
							{...testId("portal-receipt-save-button")}
						>
							<Trans id="participant.receipt.action.save">Save</Trans>
						</Button>
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							onClick={() => setDraft(null)}
							{...testId("portal-receipt-cancel-button")}
						>
							<Trans id="participant.receipt.action.cancel">Cancel</Trans>
						</Button>
					</>
				) : (
					<>
						{item.status === "pending" && (
							<Button
								size="sm"
								variant="filled"
								onClick={() => onDecide("approved")}
								disabled={busy}
								{...testId("portal-receipt-keep-button")}
							>
								<Trans id="participant.receipt.action.keep">Keep</Trans>
							</Button>
						)}
						{item.status === "dropped" ? (
							<Button
								size="sm"
								variant="subtle"
								color="gray"
								onClick={() => onDecide("approved")}
								disabled={busy}
								{...testId("portal-receipt-put-back-button")}
							>
								<Trans id="participant.receipt.action.put_back">Put back</Trans>
							</Button>
						) : (
							(item.status === "pending" || isPopcorn) && (
								<Button
									size="sm"
									variant="subtle"
									color="gray"
									onClick={() => onDecide("dropped")}
									disabled={busy}
									{...testId("portal-receipt-leave-out-button")}
								>
									<Trans id="participant.receipt.action.leave_out">
										Leave out
									</Trans>
								</Button>
							)
						)}
						{item.status !== "dropped" && (
							<ActionIcon
								variant="subtle"
								color="gray"
								onClick={() => setDraft(draftOf(item))}
								disabled={busy}
								aria-label={t`Edit`}
								{...testId("portal-receipt-edit-button")}
							>
								<PencilSimpleIcon size={20} weight="light" />
							</ActionIcon>
						)}
					</>
				)}
			</Group>
		</Stack>
	);
};
