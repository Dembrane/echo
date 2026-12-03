import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Box,
	Button,
	Group,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	type Icon,
	ListBulletsIcon,
	TextTIcon,
	UsersThreeIcon,
} from "@phosphor-icons/react";
import clsx from "clsx";
import { type ReactNode, useRef, useState } from "react";
import { Markdown } from "@/components/common/Markdown";
import type {
	ReceiptItemView,
	ReceiptPopcornSnapshot,
	ReceiptRowsSnapshot,
	ReceiptTextSnapshot,
} from "@/lib/api";
import { testId } from "@/lib/testUtils";
import classes from "./ReceiptCard.module.css";
import type { ReceiptItemEdit, ReceiptItemNote } from "./receiptItemTypes";
import { KIND_ICON, kindLabel, receiptItemLabel } from "./receiptLabels";
import { diffLines } from "./summaryDiff";
import { type CardIntent, useCardGestures } from "./useCardGestures";

const TITLE_MAX = 60;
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

export const emptyDraft = (draft: Draft) =>
	"text" in draft
		? !draft.text.trim()
		: "phrase" in draft
			? !draft.phrase.trim()
			: false;

const previousText = (previous: ReceiptItemView["previous"]): string | null => {
	if (!previous) return null;
	if ("text" in previous) return (previous as ReceiptTextSnapshot).text;
	if ("phrase" in previous) return (previous as ReceiptPopcornSnapshot).phrase;
	return (previous as ReceiptRowsSnapshot).rows
		.filter((r) => r.value)
		.map((r) => `${r.label}: ${r.value}`)
		.join(", ");
};

const BLOCK_ICON: Record<"title" | "summary" | "demographics", Icon> = {
	demographics: UsersThreeIcon,
	summary: ListBulletsIcon,
	title: TextTIcon,
};

/** The card's name with its icon: Title, Summary, Who took part, or Popcorn · its kind. */
const Kicker = ({ item }: { item: ReceiptItemView }) => {
	const KindIcon =
		item.block === "popcorn" ? KIND_ICON[item.kind] : BLOCK_ICON[item.block];
	const kind = item.block === "popcorn" ? kindLabel(item.kind) : "";
	return (
		<Text size="md" className="inline-flex items-center gap-2">
			<KindIcon size={20} weight="light" aria-hidden className="flex-none" />
			{item.block === "popcorn" ? t`Popcorn · ${kind}` : receiptItemLabel(item)}
		</Text>
	);
};

/** The word of the gesture under way, in the head row while dragging. */
const Stamp = ({
	intent,
	popcorn,
}: {
	intent: CardIntent;
	popcorn: boolean;
}) => (
	<Text size="sm" className={classes.stamp} aria-hidden>
		{intent === "right" ? (
			popcorn ? (
				<Trans id="participant.receipt.action.keep">Keep</Trans>
			) : (
				<Trans id="participant.receipt.action.looks_right">Looks right</Trans>
			)
		) : intent === "left" ? (
			popcorn ? (
				<Trans id="participant.receipt.action.leave_out">Leave out</Trans>
			) : (
				<Trans id="participant.receipt.action.skip">Skip</Trans>
			)
		) : intent === "up" ? (
			<Trans id="participant.receipt.action.revise">Revise</Trans>
		) : (
			t`Edit`
		)}
	</Text>
);

const SummaryDiff = ({ before, after }: { before: string; after: string }) => {
	const [open, setOpen] = useState(false);
	const { removed, added } = diffLines(before, after);
	const n = Math.max(removed.length, added.length);
	if (n === 0) return null;
	return (
		<Stack gap="xs" align="flex-start">
			<Button
				variant="subtle"
				size="compact-sm"
				className="app-flush"
				aria-expanded={open}
				onClick={() => setOpen((o) => !o)}
				{...testId("portal-receipt-diff-toggle")}
			>
				{open ? (
					<Trans id="participant.receipt.diff.hide">Hide what changed</Trans>
				) : (
					<Trans id="participant.receipt.diff.show">
						Show what changed (
						<Plural value={n} one="# line" other="# lines" />)
					</Trans>
				)}
			</Button>
			{open && (
				<Stack
					gap="xs"
					py="sm"
					className="w-full border-y"
					style={RULE}
					{...testId("portal-receipt-diff")}
				>
					{removed.map((line, i) => (
						<Text key={`r${i}-${line}`} size="sm" c="dimmed" td="line-through">
							{line}
						</Text>
					))}
					{added.map((line, i) => (
						<Text key={`a${i}-${line}`} size="sm">
							<Box component="span" className={classes.added}>
								{line}
							</Box>
						</Text>
					))}
				</Stack>
			)}
		</Stack>
	);
};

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
							<Trans id="participant.receipt.card.who_nudge">
								Tell us out loud if you want to add or change any of these, then
								tap Revise.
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

export const EditFields = ({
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

export interface CardMoves {
	onLeft: () => void;
	onRight: () => void;
	onUp: () => void;
	onDown: () => void;
}

/**
 * One card on the deck's stage: the open card, its inline editor while a draft is open,
 * and the four gestures. The actions themselves are in the Dock (ReceiptDock.tsx); the
 * gestures call the same handlers.
 */
export const ReceiptCard = ({
	item,
	note,
	draft,
	onDraft,
	canRevise,
	reviseHint,
	canVertical,
	demo,
	moves,
}: {
	item: ReceiptItemView;
	note: ReceiptItemNote | null;
	/** The open edit, or null. */
	draft: Draft | null;
	onDraft: (draft: Draft) => void;
	/** False shows "Recording is paused". */
	canRevise: boolean;
	/** The tap guard held Revise back. */
	reviseHint: boolean;
	/** The stage does not scroll: vertical gestures are the card's. */
	canVertical: boolean;
	/** Play the four-way demo once. */
	demo: boolean;
	moves: CardMoves;
}) => {
	const ref = useRef<HTMLDivElement>(null);
	const editing = draft !== null;
	const intent = useCardGestures(ref, {
		canVertical,
		enabled: !editing,
		...moves,
	});
	const isPopcorn = item.block === "popcorn";
	const revised = item.last_source === "voice_revise" && !!item.previous;
	const before = revised ? previousText(item.previous) : null;
	// What to do with a Title or Summary, until another line below says it.
	const guide =
		(item.block === "title" || item.block === "summary") &&
		!editing &&
		canRevise &&
		!reviseHint &&
		note === null;

	let body: ReactNode = <Wording item={item} />;
	if (editing)
		body = <EditFields item={item} draft={draft} onChange={onDraft} />;

	return (
		<Stack gap="md" className="flex-1">
			{guide && (
				// One wording whatever the stage's height: Revise and a swipe right always work.
				<Text size="md" c="dimmed" {...testId("portal-receipt-card-guide")}>
					<Trans id="participant.receipt.card.guide">
						Read this aloud together. If something should change, say it and tap
						Revise. If it looks right, swipe right.
					</Trans>
				</Text>
			)}
			<Box
				ref={ref}
				className={clsx(
					classes.card,
					demo && classes.demo,
					isPopcorn && "border-y",
				)}
				py={isPopcorn ? "lg" : "sm"}
				style={{
					...RULE,
					touchAction: editing ? "auto" : canVertical ? "none" : "pan-y",
				}}
				// The demo stops the moment the card is touched.
				onPointerDown={(e) => e.currentTarget.classList.remove(classes.demo)}
				{...testId(`portal-receipt-card-${item.block}`)}
				data-item={item.id}
			>
				<Stack gap="md">
					<Group justify="space-between" wrap="nowrap" align="center">
						<Kicker item={item} />
						{intent ? (
							<Stamp intent={intent} popcorn={isPopcorn} />
						) : (
							revised &&
							!editing && (
								<Text
									size="xs"
									className="inline-flex items-center bg-[var(--app-action-tint)] px-1"
								>
									<Trans id="participant.receipt.card.updated_tag">
										Updated
									</Trans>
								</Text>
							)
						)}
					</Group>
					{body}
					{before && !editing && item.block === "summary" && (
						<SummaryDiff before={before} after={item.text} />
					)}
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
				</Stack>
			</Box>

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
		</Stack>
	);
};
