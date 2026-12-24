import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Box,
	Button,
	CloseButton,
	Group,
	NativeSelect,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	type Icon,
	InfoIcon,
	ListBulletsIcon,
	TextTIcon,
	UsersThreeIcon,
	WarningCircleIcon,
} from "@phosphor-icons/react";
import clsx from "clsx";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { InfoTip } from "@/components/common/InfoTip";
import { Markdown } from "@/components/common/Markdown";
import type {
	ReceiptItemView,
	ReceiptKind,
	ReceiptPopcornSnapshot,
	ReceiptRowsSnapshot,
	ReceiptTextSnapshot,
} from "@/lib/api";
import { kindDescription } from "@/lib/receiptKind";
import { testId } from "@/lib/testUtils";
import { useCardVisit } from "@/portal/hooks/useCardVisit";
import { DeckCard } from "../frame/DeckCard";
import {
	EditedTag,
	GeneratedTag,
	type ModelAction,
} from "../frame/GeneratedTag";
import { StageTip } from "../frame/StageTip";
import { PrivateAbridgement } from "./PrivateAbridgement";
import classes from "./ReceiptCard.module.css";
import type { ReceiptItemEdit, ReceiptItemNote } from "./receiptItemTypes";
import { kindLabel, popcornIcon, receiptItemLabel } from "./receiptLabels";
import { changed, diffRows } from "./summaryDiff";
import { type CardIntent, useCardGestures } from "./useCardGestures";

const TITLE_MAX = 60;
const POPCORN_MAX = 140;
const RULE = { borderColor: "var(--app-rule-color)" };

/** A typed change being made, in the item's own shape. */
export type Draft = ReceiptItemEdit;

export const draftOf = (item: ReceiptItemView): Draft => {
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

/** Only the heading follows an unsaved type change. Keep the original item and revision for the save. */
export const headingItem = (item: ReceiptItemView, draft: Draft | null) =>
	item.block === "popcorn" && draft && "kind" in draft && draft.kind
		? { ...item, kind: draft.kind }
		: item;

export const emptyDraft = (draft: Draft) =>
	"text" in draft
		? !draft.text.trim()
		: "phrase" in draft
			? !draft.phrase.trim()
			: false;

type Version =
	| ReceiptTextSnapshot
	| ReceiptPopcornSnapshot
	| ReceiptRowsSnapshot
	| ReceiptItemView;

/** A version's wording as one line of text: the item now, or its `previous`. */
const wordingText = (w: Version): string => {
	if ("text" in w) return w.text;
	if ("phrase" in w) return w.phrase;
	return (w as ReceiptRowsSnapshot).rows
		.filter((r) => r.value)
		.map((r) => `${r.label}: ${r.value}`)
		.join(", ");
};

const squash = (text: string) => text.trim().replace(/\s+/g, " ");

/**
 * A voice rewrite that came back with the same wording it had before. The server records
 * every rewrite as a new version, even one that changed nothing.
 */
export const reviseChangedNothing = (item: ReceiptItemView): boolean => {
	if (item.last_source !== "voice_revise" || !item.previous) return false;
	if (item.block === "popcorn") {
		// The kind and the quote are on the card too.
		const p = item.previous as ReceiptPopcornSnapshot;
		return (
			squash(p.phrase) === squash(item.phrase) &&
			p.kind === item.kind &&
			(p.quote ?? "") === (item.quote ?? "")
		);
	}
	const before = wordingText(item.previous);
	const after = wordingText(item);
	return item.block === "summary"
		? !changed(diffRows(before, after))
		: squash(before) === squash(after);
};

/** What the model last did with the card, or null when it has no part in the wording. */
export const modelAction = (item: ReceiptItemView): ModelAction | null => {
	switch (item.last_source) {
		case "manual_edit":
			return null;
		case "voice_revise":
			return reviseChangedNothing(item) ? "no_change" : "rewritten";
		default:
			// A title or summary is the model's own writing. A popcorn, and who took part,
			// are picked out of what people said; an empty form holds nothing yet.
			if (item.block === "title" || item.block === "summary")
				return "generated";
			return item.block === "popcorn" || item.rows.some((row) => row.value)
				? "extracted"
				: null;
	}
};

const BLOCK_ICON: Record<"title" | "summary" | "demographics", Icon> = {
	demographics: UsersThreeIcon,
	summary: ListBulletsIcon,
	title: TextTIcon,
};

export const KindInfo = ({ kind }: { kind: ReceiptKind }) => (
	<InfoTip
		label={t`What does this type mean?`}
		testId="portal-receipt-kind-info"
	>
		{kindDescription(kind)}
	</InfoTip>
);

/** The card's name with its icon: Title, Summary, Who took part, or Popcorn · its kind. */
const Kicker = ({ item }: { item: ReceiptItemView }) => {
	const KindIcon =
		item.block === "popcorn" ? popcornIcon(item.kind) : BLOCK_ICON[item.block];
	const kind = item.block === "popcorn" ? kindLabel(item.kind) : "";
	return (
		<Group gap="xs" wrap="nowrap" align="flex-start">
			<Text size="md" className="inline-flex items-start gap-2">
				<KindIcon
					size={20}
					weight="light"
					aria-hidden
					className="h-[1lh] flex-none"
				/>
				{item.block === "popcorn"
					? t`Popcorn · ${kind}`
					: receiptItemLabel(item)}
			</Text>
			{item.block === "popcorn" && <KindInfo kind={item.kind} />}
		</Group>
	);
};

/** The word of the gesture under way, in the head row while dragging. */
const Stamp = ({ intent }: { intent: CardIntent }) => (
	<Text size="sm" className={classes.stamp} aria-hidden>
		{intent === "right" ? (
			<Trans id="participant.receipt.action.approve">Approve</Trans>
		) : (
			<Trans>Rewrite</Trans>
		)}
	</Text>
);

/** The Summary with the rewrite's added and removed lines marked in place. */
const SummaryDiff = ({ before, after }: { before: string; after: string }) => (
	<Stack gap={4} {...testId("portal-receipt-diff")}>
		{diffRows(before, after).map(({ kind, line }, i) => {
			const key = `${i}-${line}`;
			const content = <Markdown className="prose-md" content={line} />;
			if (kind === "add")
				return (
					<Box key={key} component="ins" className={classes.added}>
						{content}
					</Box>
				);
			if (kind === "remove")
				return (
					<Box key={key} component="del" className={classes.removed}>
						{content}
					</Box>
				);
			return (
				<Box key={key} className={classes.same}>
					{content}
				</Box>
			);
		})}
	</Stack>
);

/** A line on the card about the last Rewrite, with its icon. */
const CardNote = ({
	icon: NoteIcon,
	children,
	id,
}: {
	icon: Icon;
	children: ReactNode;
	id: string;
}) => (
	<Text size="sm" className="inline-flex items-center gap-2" {...testId(id)}>
		<NoteIcon size={18} weight="light" aria-hidden className="flex-none" />
		<span>{children}</span>
	</Text>
);

/** The item's wording on the card. */
const Wording = ({ item }: { item: ReceiptItemView }) => {
	switch (item.block) {
		case "title":
			return <Text size="xl">{item.text}</Text>;
		case "summary":
			return <Markdown className="prose-md" content={item.text} />;
		case "demographics":
			return (
				<Stack gap="sm">
					{item.rows.some((row) => !row.value) && (
						<Text size="md">
							<Trans id="participant.receipt.card.who_nudge_rewrite">
								Tell us out loud if you want to add or change any of these, then
								tap Rewrite.
							</Trans>
						</Text>
					)}
					<Box>
						{item.rows.map((row) => (
							<Group
								key={row.key}
								gap="sm"
								wrap="nowrap"
								align="baseline"
								py="xs"
								className="border-b"
								style={RULE}
							>
								<Text size="sm" c="dimmed" className="w-[44%] flex-none">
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
					</Box>
				</Stack>
			);
		case "popcorn":
			return (
				<Stack gap="md">
					<Text size="xl" lh={1.28}>
						<Box component="span" className={clsx(classes.marker, "px-2")}>
							{item.phrase}
						</Box>
					</Text>
					{item.quote && (
						<Text size="md" c="dimmed">
							“{item.quote}”
						</Text>
					)}
				</Stack>
			);
	}
};

type EditProps = {
	item: ReceiptItemView;
	kinds?: readonly ReceiptKind[];
	draft: Draft;
	onChange: (draft: Draft) => void;
	saving?: boolean;
	startedOn?: number;
};

export const EditFields = (props: EditProps) => (
	<Stack gap="sm" className="ph-no-capture">
		<fieldset disabled={props.saving} className={classes.fields}>
			{props.item.block === "popcorn" && (
				<legend className="sr-only">
					{receiptItemLabel(headingItem(props.item, props.draft))}
				</legend>
			)}
			<Inputs {...props} />
		</fieldset>
		{props.startedOn !== undefined &&
			props.item.rev !== props.startedOn &&
			!props.saving && (
				<Stack gap={4} role="alert">
					<Text size="sm">
						<Trans>
							This card changed. Compare the latest wording below before saving
							your edit.
						</Trans>
					</Text>
					<Wording item={props.item} />
				</Stack>
			)}
	</Stack>
);

// Match the input's native length limit, including pasted text.
function countNearLimit(value: string, limit: number) {
	return value.length >= Math.ceil(limit * 0.9)
		? `${value.length} / ${limit}`
		: undefined;
}

const Inputs = ({
	item,
	draft,
	onChange,
	startedOn,
	kinds = [],
}: EditProps) => {
	if ("rows" in draft && item.block === "demographics")
		return (
			<>
				{item.rows.map((row, index) => (
					<TextInput
						size="lg"
						key={row.key}
						label={row.label}
						rightSection={
							draft.rows[index]?.value ? (
								<CloseButton
									size="xl"
									title={t`Skip ${row.label}`}
									aria-label={t`Skip ${row.label}`}
									onClick={() =>
										onChange({
											rows: draft.rows.map((r, i) =>
												i === index ? { ...r, value: "" } : r,
											),
										})
									}
								/>
							) : null
						}
						placeholder={t`Leave blank to skip`}
						maxLength={500}
						description={countNearLimit(draft.rows[index]?.value ?? "", 500)}
						inputWrapperOrder={["label", "input", "description"]}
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
			</>
		);
	if ("phrase" in draft && item.block === "popcorn") {
		const selected = draft.kind ?? item.kind;
		const choices = kinds.includes(item.kind) ? kinds : [item.kind, ...kinds];
		const KindIcon = popcornIcon(selected);
		return (
			<>
				{choices.length > 1 ? (
					<NativeSelect
						size="lg"
						aria-label={t`Popcorn type`}
						description={
							startedOn !== undefined ? kindDescription(selected) : undefined
						}
						leftSection={<KindIcon size={20} weight="light" aria-hidden />}
						value={selected}
						data={choices.map((kind) => ({
							label: kindLabel(kind),
							value: kind,
						}))}
						onChange={(event) => {
							const kind = choices.find((k) => k === event.currentTarget.value);
							if (kind) onChange({ ...draft, kind });
						}}
						{...testId("portal-receipt-edit-kind")}
					/>
				) : (
					<Group gap="sm" align="flex-start">
						<KindIcon size={20} weight="light" aria-hidden />
						<Text size="sm">{kindLabel(selected)}</Text>
					</Group>
				)}
				<Textarea
					autosize
					minRows={1}
					aria-label={t`Popcorn`}
					value={draft.phrase}
					maxLength={POPCORN_MAX}
					description={countNearLimit(draft.phrase, POPCORN_MAX)}
					inputWrapperOrder={["label", "input", "description"]}
					onChange={(e) =>
						onChange({
							...draft,
							phrase: e.currentTarget.value.replace(/\n/g, " "),
						})
					}
					{...testId("portal-receipt-edit-field")}
				/>
			</>
		);
	}
	if ("text" in draft && item.block === "title")
		return (
			<TextInput
				size="lg"
				aria-label={receiptItemLabel(item)}
				value={draft.text}
				maxLength={TITLE_MAX}
				description={countNearLimit(draft.text, TITLE_MAX)}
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
				maxLength={4000}
				description={countNearLimit(draft.text, 4000)}
				inputWrapperOrder={["label", "input", "description"]}
				onChange={(e) => onChange({ text: e.currentTarget.value })}
				{...testId("portal-receipt-edit-field")}
			/>
		);
	return null;
};

export interface CardMoves {
	onLeft: () => void;
	onRight: () => void;
}

/**
 * What the Summary left out of what was said, under it: anyone who wants one of these in
 * can say so and rewrite the card.
 */
const LeftOut = ({ items }: { items: string[] }) => (
	<Stack
		gap="xs"
		className={classes.leftOut}
		{...testId("portal-receipt-left-out")}
	>
		<Text size="sm">
			<Trans id="participant.receipt.card.left_out_label">
				Also heard, not in the summary
			</Trans>
		</Text>
		<Box component="ul" className={classes.leftOutList}>
			{items.map((line, i) => (
				<Text key={`${i}-${line}`} component="li" size="sm" c="dimmed">
					{line}
				</Text>
			))}
		</Box>
	</Stack>
);

/**
 * One card on the deck's stage: the open card, its inline editor while a draft is open,
 * and the swipes left and right. Its buttons (ReceiptDock.tsx) sit in its footer and the
 * Dock; the swipes call the same handlers.
 */
export const ReceiptCard = ({
	conversationId,
	item,
	kinds,
	note,
	draft,
	startedOn,
	saving,
	onDraft,
	canRevise,
	reviseHint,
	cardRef,
	onShown,
	swipeHint,
	enter,
	footer,
	moves,
}: {
	conversationId?: string;
	item: ReceiptItemView;
	kinds?: readonly ReceiptKind[];
	note: ReceiptItemNote | null;
	/** The open edit, or null. */
	draft: Draft | null;
	startedOn?: number;
	saving?: boolean;
	onDraft: (draft: Draft) => void;
	/** False shows "Recording is paused". */
	canRevise: boolean;
	/** The tap guard held Rewrite back. */
	reviseHint: boolean;
	/** The card's element, held by the deck so its buttons can say how the card leaves. */
	cardRef: RefObject<HTMLDivElement | null>;
	/** Called once the card is on the page, which can be a frame after the deck rendered it. */
	onShown: () => void;
	swipeHint: boolean;
	/** How the card comes in: lifted off the stack, or back from the side it left on. Not set: it is the same card again. */
	enter?: "next" | "left" | "right";
	/** The card's own buttons; hidden while editing. */
	footer?: ReactNode;
	moves: CardMoves;
}) => {
	// Once, when the card mounts.
	useEffect(onShown, []);
	useCardVisit(conversationId, `${item.id}/${item.rev}`, {
		item_id: item.id,
		rev: item.rev,
		type: "shown",
	});
	const editing = draft !== null;
	const intent = useCardGestures(cardRef, { enabled: !editing, ...moves });
	const revised =
		item.last_source === "voice_revise" &&
		!!item.previous &&
		!reviseChangedNothing(item);
	const action = modelAction(item);
	const before = revised && item.previous ? wordingText(item.previous) : null;
	// A revised Summary shows its changes in place until "Clean view".
	const [clean, setClean] = useState(false);
	const inlineDiff = before !== null && item.block === "summary" && !editing;
	// What to do with a card, until another line below says it.
	const guide = !editing && canRevise && !reviseHint && note === null;
	// Track 1 adds left_out to the Summary; read it safely until then.
	const leftOut: string[] =
		item.block === "summary" &&
		"left_out" in item &&
		Array.isArray(item.left_out)
			? item.left_out.filter((l): l is string => typeof l === "string" && !!l)
			: [];

	let body: ReactNode = <Wording item={item} />;
	if (inlineDiff && !clean)
		body = <SummaryDiff before={before} after={item.text} />;
	if (editing)
		body = (
			<EditFields
				item={item}
				kinds={kinds}
				draft={draft}
				startedOn={startedOn}
				saving={saving}
				onChange={onDraft}
			/>
		);

	return (
		<Stack gap="md" className="flex-1">
			<DeckCard
				ref={cardRef}
				// A summary screen always follows the last card.
				hasNext
				enter={enter}
				hint={swipeHint && !editing}
				footer={editing ? undefined : footer}
				className={classes.card}
				style={{
					// The stage scrolls; only a sideways drag is the card's.
					touchAction: editing ? "auto" : "pan-y",
				}}
				{...testId(`portal-receipt-card-${item.block}`)}
				data-item={item.id}
			>
				<Stack gap="md">
					<Group justify="space-between" wrap="nowrap" align="center">
						<Kicker item={headingItem(item, draft)} />
						{intent && (intent === "right" || canRevise) ? (
							<Stamp intent={intent} />
						) : editing ? null : (
							<Group
								gap="xs"
								justify="flex-end"
								align="center"
								miw="min-content"
							>
								{inlineDiff && (
									<Button
										variant="subtle"
										size="sm"
										data-wrap
										px="sm"
										onClick={() => setClean((c) => !c)}
										{...testId("portal-receipt-diff-toggle")}
									>
										{clean ? (
											<Trans id="participant.receipt.diff.show_changes">
												Show changes
											</Trans>
										) : (
											<Trans id="participant.receipt.diff.clean_view">
												Clean view
											</Trans>
										)}
									</Button>
								)}
								{action && <GeneratedTag action={action} />}
								{item.last_source === "manual_edit" && <EditedTag />}
							</Group>
						)}
					</Group>
					{body}
					{leftOut.length > 0 && !editing && <LeftOut items={leftOut} />}
					{before && !editing && item.block !== "summary" && (
						<Text size="sm" c="dimmed">
							<Trans id="participant.receipt.card.previously">
								Previously:
							</Trans>{" "}
							<Box component="span" td="line-through">
								{before}
							</Box>
						</Text>
					)}
					{note === "no_feedback" && !editing && (
						<CardNote icon={InfoIcon} id="portal-receipt-note-no-change">
							<Trans id="participant.receipt.card.no_change_heard_rewrite">
								No change heard yet. Say what should change, then tap Rewrite.
							</Trans>
						</CardNote>
					)}
					{note === "audio_pending" && !editing && (
						<CardNote icon={WarningCircleIcon} id="portal-receipt-note-audio">
							<Trans>
								The latest audio didn’t arrive in time. Say the change again
								when you’re connected, or tap Edit.
							</Trans>
						</CardNote>
					)}
					{note === "error" && !editing && (
						<CardNote
							icon={WarningCircleIcon}
							id="portal-receipt-note-revise-failed"
						>
							<Trans id="participant.receipt.card.rewrite_failed_now">
								Could not update this card just now. Tap Rewrite again, or tap
								Edit.
							</Trans>
						</CardNote>
					)}
				</Stack>
			</DeckCard>
			{guide && leftOut.length > 0 && (
				<StageTip
					storageKey="dembrane:tip:verify-left-out"
					name="portal-receipt-left-out-tip"
				>
					<Trans id="participant.receipt.card.left_out_hint">
						Want any of these kept? Say it out loud and tap Rewrite.
					</Trans>
				</StageTip>
			)}
			{conversationId &&
				item.block === "summary" &&
				(item.id === "summary" || item.id.startsWith("summary:")) &&
				!editing && <PrivateAbridgement conversationId={conversationId} />}
			{guide && !leftOut.length && (
				<StageTip
					storageKey="dembrane:tip:verify-guide"
					name="portal-receipt-card-guide"
				>
					<Trans id="participant.receipt.card.guide_rewrite">
						Say what should change, then swipe left to rewrite. Swipe right to
						approve.
					</Trans>
				</StageTip>
			)}

			<Stack gap="xs" aria-live="polite">
				{reviseHint && (
					<Text size="sm" c="dimmed">
						<Trans id="participant.receipt.card.say_it_rewrite">
							Say out loud what should change, then tap Rewrite.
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
		</Stack>
	);
};
