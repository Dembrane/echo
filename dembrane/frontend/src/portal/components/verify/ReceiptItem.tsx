import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Box, Button, Group, Stack, Text } from "@mantine/core";
import { PencilSimpleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Markdown } from "@/components/common/Markdown";
import type { ReceiptItemView } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import {
	PopcornBody,
	popcornIcon,
	popcornKicker,
} from "@/portal/routes/ParticipantSharedReceipt";
import {
	type Draft,
	draftOf,
	EditFields,
	emptyDraft,
	headingItem,
	KindInfo,
} from "./ReceiptCard";
import type { ReceiptItemProps } from "./receiptItemTypes";
import { receiptItemLabel } from "./receiptLabels";

const Heading = ({
	item,
	label = receiptItemLabel(item),
}: {
	item: ReceiptItemView;
	label?: string;
}) => {
	const KindIcon = item.block === "popcorn" ? popcornIcon(item.kind) : null;
	return (
		<Group gap="xs" wrap="nowrap" align="center">
			{KindIcon && <KindIcon size={20} weight="light" aria-hidden />}
			<Text size="sm" c="dimmed">
				{label}
			</Text>
			{item.block === "popcorn" && <KindInfo kind={item.kind} />}
		</Group>
	);
};

/** The receipt page's kicker: a popcorn reads its kind ("Need"), the rest as on the deck. */
const receiptKicker = (item: ReceiptItemView): string =>
	item.block === "popcorn" ? popcornKicker(item.kind) : receiptItemLabel(item);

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
					<PopcornBody phrase={item.phrase} quote={item.quote} td={td} />
				</Stack>
			);
	}
};

/**
 * One line of the receipt page. It reads as a finished document: only a pending item
 * offers Keep. In edit mode every item offers its edit, Leave out and Put back. An edit
 * opened in edit mode keeps its Save and Cancel after the page leaves edit mode.
 */
export const ReceiptItem = ({
	item,
	kinds,
	busy: parentBusy = false,
	editMode = false,
	onDecide,
	onSave,
}: ReceiptItemProps & {
	/** The page's Edit is on: show every item's own controls. */
	editMode?: boolean;
}) => {
	const [draft, setDraft] = useState<Draft | null>(null);
	const [startedOn, setStartedOn] = useState(item.rev);
	const [sending, setSending] = useState(false);
	const busy = parentBusy || sending;
	const isPopcorn = item.block === "popcorn";
	const heading = headingItem(item, draft);
	const pending = item.status === "pending";

	const save = async () => {
		if (busy || !draft || emptyDraft(draft)) return;
		setSending(true);
		try {
			if (await onSave(draft)) setDraft(null);
		} finally {
			setSending(false);
		}
	};
	const decide = async (choice: Parameters<typeof onDecide>[0]) => {
		if (busy) return;
		setSending(true);
		try {
			await onDecide(choice);
		} finally {
			setSending(false);
		}
	};

	return (
		<Stack gap="xs" {...testId(`portal-receipt-item-${item.id}`)}>
			<Heading item={heading} label={receiptKicker(heading)} />
			{draft ? (
				<EditFields
					item={item}
					kinds={kinds}
					draft={draft}
					saving={busy}
					startedOn={startedOn}
					onChange={setDraft}
				/>
			) : (
				<Wording item={item} struck={item.status === "dropped"} />
			)}
			{(draft || editMode || pending) && (
				<Group gap="sm" align="center">
					{draft ? (
						<>
							<Button
								size="sm"
								variant="filled"
								onClick={save}
								loading={busy}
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
								disabled={busy}
								{...testId("portal-receipt-cancel-button")}
							>
								<Trans id="participant.receipt.action.cancel">Cancel</Trans>
							</Button>
						</>
					) : (
						<>
							{pending && (
								<Button
									size="sm"
									variant="filled"
									onClick={() => decide("approved")}
									disabled={busy}
									{...testId("portal-receipt-keep-button")}
								>
									<Trans id="participant.receipt.action.keep">Keep</Trans>
								</Button>
							)}
							{!editMode ? null : item.status === "dropped" ? (
								<Button
									size="sm"
									variant="subtle"
									color="gray"
									onClick={() => decide("approved")}
									disabled={busy}
									{...testId("portal-receipt-put-back-button")}
								>
									<Trans id="participant.receipt.action.put_back">
										Put back
									</Trans>
								</Button>
							) : (
								(pending || isPopcorn) && (
									<Button
										size="sm"
										variant="subtle"
										color="gray"
										onClick={() => decide("dropped")}
										disabled={busy}
										{...testId("portal-receipt-leave-out-button")}
									>
										<Trans id="participant.receipt.action.leave_out">
											Leave out
										</Trans>
									</Button>
								)
							)}
							{editMode && item.status !== "dropped" && (
								<ActionIcon
									variant="subtle"
									color="gray"
									onClick={() => {
										setStartedOn(item.rev);
										setDraft(draftOf(item));
									}}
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
			)}
		</Stack>
	);
};
