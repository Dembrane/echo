import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Box,
	Button,
	Group,
	Paper,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	CheckSquareIcon,
	EyeIcon,
	HandHeartIcon,
	type Icon,
	LightbulbIcon,
	PencilSimpleIcon,
	QuestionIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { Markdown } from "@/components/common/Markdown";
import type {
	ReceiptItemView,
	ReceiptKind,
	ReceiptPlanEntry,
	ReceiptPopcornSnapshot,
	ReceiptRowsSnapshot,
	ReceiptTextSnapshot,
} from "@/lib/api";
import { testId } from "@/lib/testUtils";
import type { ReceiptItemEdit, ReceiptItemProps } from "./receiptItemTypes";

const TITLE_MAX = 60;

const KIND_ICON: Record<ReceiptKind, Icon> = {
	idea: LightbulbIcon,
	need: HandHeartIcon,
	observation: EyeIcon,
	question: QuestionIcon,
	todo: CheckSquareIcon,
};

export const kindLabel = (kind: ReceiptKind): string => {
	switch (kind) {
		case "need":
			return t`Need`;
		case "observation":
			return t`Observation`;
		case "idea":
			return t`Idea`;
		case "question":
			return t`Question`;
		case "todo":
			return t`To do`;
	}
};

/** A card's heading: Title, the summary's own label, Who took part, or the moment's kind. */
export const receiptItemLabel = (item: ReceiptItemView): string => {
	switch (item.block) {
		case "title":
			return t`Title`;
		case "summary":
			return item.label;
		case "demographics":
			return t`Who took part`;
		case "popcorn":
			return kindLabel(item.kind);
	}
};

/** A plan entry's name, for "<label> could not be written". */
export const planEntryLabel = (entry: ReceiptPlanEntry): string => {
	switch (entry.block) {
		case "title":
			return t`Title`;
		case "summary":
			return entry.label ?? entry.topic_key ?? t`Summary`;
		case "demographics":
			return t`Who took part`;
		case "popcorns":
			return t`Moments`;
	}
};

type Draft =
	| { text: string }
	| { phrase: string }
	| { rows: { key: string; value: string }[] };

const draftOf = (item: ReceiptItemView): Draft => {
	switch (item.block) {
		case "title":
		case "summary":
			return { text: item.text };
		case "popcorn":
			return { phrase: item.phrase };
		case "demographics":
			return { rows: item.rows.map(({ key, value }) => ({ key, value })) };
	}
};

const previousText = (previous: ReceiptItemView["previous"]): string | null => {
	if (!previous) return null;
	if ("text" in previous) return (previous as ReceiptTextSnapshot).text;
	if ("phrase" in previous) return (previous as ReceiptPopcornSnapshot).phrase;
	return (previous as ReceiptRowsSnapshot).rows
		.filter((r) => r.value)
		.map((r) => `${r.label}: ${r.value}`)
		.join(", ");
};

const Heading = ({ item }: { item: ReceiptItemView }) => {
	const KindIcon = item.block === "popcorn" ? KIND_ICON[item.kind] : null;
	return (
		<Group gap="xs" wrap="nowrap">
			{KindIcon && <KindIcon size={20} weight="light" aria-hidden />}
			<Text size="sm" c="dimmed">
				{receiptItemLabel(item)}
			</Text>
		</Group>
	);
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
				<Stack gap="xs" td={td}>
					{item.rows.map((row) => (
						<Group key={row.key} gap="sm" wrap="nowrap" align="flex-start">
							<Text size="sm" c="dimmed" className="w-1/3 flex-shrink-0">
								{row.label}
							</Text>
							<Text size="md">{row.value || "-"}</Text>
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
							className="bg-[var(--app-action-tint)] box-decoration-clone"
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

const EditFields = ({
	item,
	draft,
	onChange,
}: {
	item: ReceiptItemView;
	draft: Draft;
	onChange: (draft: Draft) => void;
}) => {
	if ("rows" in draft && item.block === "demographics")
		return (
			<Stack gap="sm">
				{item.rows.map((row, index) => (
					<TextInput
						key={row.key}
						label={row.label}
						value={draft.rows[index]?.value ?? ""}
						onChange={(e) => {
							const value = e.currentTarget.value.replace(/\n/g, " ");
							onChange({
								rows: draft.rows.map((r, i) =>
									i === index ? { ...r, value } : r,
								),
							});
						}}
						{...testId(`portal-receipt-edit-row-${row.key}`)}
					/>
				))}
			</Stack>
		);
	if ("phrase" in draft)
		return (
			<TextInput
				aria-label={receiptItemLabel(item)}
				value={draft.phrase}
				onChange={(e) => onChange({ phrase: e.currentTarget.value })}
				{...testId("portal-receipt-edit-field")}
			/>
		);
	if ("text" in draft && item.block === "title")
		return (
			<TextInput
				aria-label={receiptItemLabel(item)}
				value={draft.text}
				maxLength={TITLE_MAX}
				description={`${[...draft.text].length} / ${TITLE_MAX}`}
				inputWrapperOrder={["label", "input", "description"]}
				onChange={(e) => onChange({ text: e.currentTarget.value })}
				{...testId("portal-receipt-edit-field")}
			/>
		);
	if ("text" in draft)
		return (
			<Textarea
				aria-label={receiptItemLabel(item)}
				value={draft.text}
				autosize
				minRows={4}
				onChange={(e) => onChange({ text: e.currentTarget.value })}
				{...testId("portal-receipt-edit-field")}
			/>
		);
	return null;
};

const emptyDraft = (draft: Draft) =>
	"text" in draft
		? !draft.text.trim()
		: "phrase" in draft
			? !draft.phrase.trim()
			: false;

/**
 * One receipt item. On the deck it is a card with its action bar pinned above the footer;
 * on the receipt page it is one line with its own small actions.
 */
export const ReceiptItem = ({
	item,
	variant,
	note = null,
	canRevise = true,
	reviseHint = false,
	busy = false,
	onDecide,
	onSave,
	onRevise,
}: ReceiptItemProps) => {
	const [draft, setDraft] = useState<Draft | null>(null);
	const editing = draft !== null;
	const isPopcorn = item.block === "popcorn";
	const revised = item.last_source === "voice_revise" && !!item.previous;
	const before =
		variant === "deck" && revised ? previousText(item.previous) : null;

	const save = () => {
		if (!draft || emptyDraft(draft)) return;
		onSave(draft as ReceiptItemEdit);
		setDraft(null);
	};

	const editButton = (
		<Button
			size="lg"
			px="lg"
			onClick={() => setDraft(draftOf(item))}
			disabled={busy}
			aria-label={t`Edit`}
			{...testId("portal-receipt-edit-button")}
		>
			<PencilSimpleIcon size={20} weight="light" />
		</Button>
	);

	const editActions = (
		<>
			<Button
				size={variant === "deck" ? "lg" : "sm"}
				variant="filled"
				className={variant === "deck" ? "flex-1" : undefined}
				onClick={save}
				disabled={busy || !draft || emptyDraft(draft)}
				{...testId("portal-receipt-save-button")}
			>
				<Trans id="participant.receipt.action.save">Save</Trans>
			</Button>
			<Button
				size={variant === "deck" ? "lg" : "sm"}
				variant="subtle"
				color="gray"
				onClick={() => setDraft(null)}
				{...testId("portal-receipt-cancel-button")}
			>
				<Trans id="participant.receipt.action.cancel">Cancel</Trans>
			</Button>
		</>
	);

	const body: ReactNode = editing ? (
		<EditFields item={item} draft={draft} onChange={setDraft} />
	) : (
		<Wording item={item} struck={item.status === "dropped"} />
	);

	if (variant === "receipt") {
		return (
			<Stack gap="xs" {...testId(`portal-receipt-item-${item.id}`)}>
				<Heading item={item} />
				{body}
				<Group gap="sm">
					{editing ? (
						editActions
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
									<Trans id="participant.receipt.action.put_back">
										Put back
									</Trans>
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
	}

	return (
		<Stack gap="lg" className="flex-grow">
			<Paper
				withBorder
				p="lg"
				{...testId(`portal-receipt-card-${item.block}`)}
				data-item={item.id}
			>
				<Stack gap="md">
					<Heading item={item} />
					{revised && !editing && (
						<Text size="sm" c="var(--app-action)">
							<Trans id="participant.receipt.card.updated">
								Updated from what you said
							</Trans>
						</Text>
					)}
					{before && !editing && (
						<Text size="sm" c="dimmed" td="line-through">
							{before}
						</Text>
					)}
					{body}
				</Stack>
			</Paper>

			<Stack gap="xs" aria-live="polite">
				{note === "no_feedback" && (
					<Text size="sm" c="dimmed">
						<Trans id="participant.receipt.card.no_feedback">
							We could not hear a change. Say it again, then tap Revise.
						</Trans>
					</Text>
				)}
				{note === "error" && (
					<Text size="sm" c="dimmed">
						<Trans id="participant.receipt.card.revise_failed">
							This card could not be rewritten. Try again, or edit it by typing.
						</Trans>
					</Text>
				)}
				{reviseHint && (
					<Text size="sm" c="dimmed">
						<Trans id="participant.receipt.card.say_it">
							Say out loud what should change, then tap Revise.
						</Trans>
					</Text>
				)}
				{!canRevise && !editing && (
					<Text size="sm" c="dimmed">
						<Trans id="participant.receipt.card.paused">
							Recording is paused
						</Trans>
					</Text>
				)}
			</Stack>

			<Group
				gap="sm"
				bg="var(--app-background)"
				className="sticky bottom-[var(--portal-footer-height,0px)] mt-auto w-full border-t py-4"
				style={{ borderColor: "var(--app-rule-color)" }}
			>
				{editing ? (
					editActions
				) : (
					<>
						<Button
							size="lg"
							variant="filled"
							className="w-full sm:w-auto sm:flex-1"
							onClick={() => onDecide("approved")}
							disabled={busy}
							{...testId("portal-receipt-approve-button")}
						>
							{isPopcorn ? (
								<Trans id="participant.receipt.action.keep">Keep</Trans>
							) : (
								<Trans id="participant.receipt.action.looks_right">
									Looks right
								</Trans>
							)}
						</Button>
						<Button.Group className="flex-1">
							<Button
								size="lg"
								className="flex-1"
								onClick={onRevise}
								disabled={busy || !canRevise || !onRevise}
								{...testId("portal-receipt-revise-button")}
							>
								<Trans id="participant.receipt.action.revise">Revise</Trans>
							</Button>
							{editButton}
						</Button.Group>
						{isPopcorn && (
							<Button
								size="lg"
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
						)}
					</>
				)}
			</Group>
		</Stack>
	);
};
