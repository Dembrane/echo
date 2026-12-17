import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Box,
	Button,
	Group,
	InputDescription,
	Stack,
	Text,
	Textarea,
} from "@mantine/core";
import {
	ArrowDownIcon,
	ArrowUpIcon,
	LightbulbIcon,
	PlusIcon,
	TrashIcon,
} from "@phosphor-icons/react";
import { memo, useState } from "react";
import { Controller } from "react-hook-form";
import { FormLabel } from "@/components/form/FormLabel";
import { MarkdownWYSIWYG } from "@/components/form/MarkdownWYSIWYG/MarkdownWYSIWYG";
import {
	MAX_EXPLORE_STEPS,
	MAX_TALK_CARDS,
	parseTalkCards,
	serializeTalkCards,
	talkSteps,
} from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { SplitCard } from "./SplitCard";
import { type OptionContent, plainLine, type SectionProps } from "./types";

const MemoizedMarkdownWYSIWYG = memo(MarkdownWYSIWYG);

let lastRowId = 0;
const newRow = (body: string | null) => ({ body, id: ++lastRowId });

// A null body marks Explore. Blank host rows only exist while editing.
// Save the sequence as a unit so a reorder never overwrites the custom prompt.
const TalkCardsBuilder = ({
	page,
	readOnly,
}: Pick<SectionProps, "page" | "readOnly">) => {
	const v = page.values;
	const [rows, setRows] = useState(() =>
		talkSteps(
			parseTalkCards(v.default_conversation_description),
			v.is_get_reply_enabled,
			v.explore_card_positions,
		).map((step) => newRow(step.type === "host" ? step.card.body : null)),
	);
	const followUps = rows.filter((r) => r.body === null).length;
	const update = (next: typeof rows) => {
		setRows(next);
		const bodies: string[] = [];
		const positions: number[] = [];
		for (const { body } of next) {
			if (body === null) positions.push(bodies.length);
			else if (body.trim()) bodies.push(body.trim());
		}
		const saved = page.form.getValues();
		const existing = parseTalkCards(saved.default_conversation_description);
		const description =
			existing.length === bodies.length &&
			existing.every((c, i) => c.body === bodies[i])
				? saved.default_conversation_description
				: serializeTalkCards(bodies);
		const fields = {
			default_conversation_description: description,
			explore_card_positions: positions.length ? positions : null,
			is_get_reply_enabled: positions.length > 0,
		};
		for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
			page.form.setValue(key, fields[key], { shouldDirty: true });
		}
		page.saveNow({ ...saved, ...fields });
	};
	const move = (i: number, by: -1 | 1) => {
		const next = [...rows];
		[next[i], next[i + by]] = [next[i + by], next[i]];
		update(next);
	};
	return (
		<Stack gap="lg" {...testId("portal-editor-page-content-editor")}>
			{rows.length === 0 && (
				<Text size="sm" c="dimmed">
					<Trans>No cards yet.</Trans>
				</Text>
			)}
			{rows.map((row, i) => {
				const n = i + 2;
				return (
					<Stack
						key={row.id}
						gap="xs"
						{...testId(`portal-editor-talk-card-${i}`)}
					>
						<Group justify="space-between" wrap="nowrap" gap="sm">
							<Text size="sm">
								{row.body === null ? t`Card ${n} · Explore` : t`Card ${n}`}
							</Text>
							{!readOnly && (
								<Group gap={0} wrap="nowrap">
									<ActionIcon
										variant="transparent"
										aria-label={t`Move card ${n} up`}
										disabled={i === 0}
										onClick={() => move(i, -1)}
										{...testId(`portal-editor-talk-card-up-${i}`)}
									>
										<ArrowUpIcon size={16} />
									</ActionIcon>
									<ActionIcon
										variant="transparent"
										aria-label={t`Move card ${n} down`}
										disabled={i === rows.length - 1}
										onClick={() => move(i, 1)}
										{...testId(`portal-editor-talk-card-down-${i}`)}
									>
										<ArrowDownIcon size={16} />
									</ActionIcon>
									<ActionIcon
										variant="transparent"
										aria-label={t`Delete card ${n}`}
										onClick={() => update(rows.filter((_, j) => j !== i))}
										{...testId(`portal-editor-talk-card-remove-${i}`)}
									>
										<TrashIcon size={16} />
									</ActionIcon>
								</Group>
							)}
						</Group>
						{row.body === null ? (
							<Box
								p="sm"
								bg="var(--app-action-tint)"
								style={{ borderRadius: "var(--mantine-radius-md)" }}
								{...testId(`portal-editor-explore-step-${i}`)}
							>
								<Text size="sm">
									<Trans>
										dembrane asks one question based on what the group has said
										so far.
									</Trans>
								</Text>
							</Box>
						) : (
							<Textarea
								aria-label={t`Card ${n}`}
								autosize
								minRows={2}
								readOnly={readOnly}
								value={row.body}
								onChange={(e) => {
									const body = e.currentTarget.value;
									update(rows.map((r, j) => (j === i ? { ...r, body } : r)));
								}}
								{...testId(`portal-editor-talk-card-input-${i}`)}
							/>
						)}
						{!readOnly && row.body && (
							<SplitCard
								body={row.body}
								available={MAX_TALK_CARDS - (rows.length - followUps)}
								onSplit={(parts) => {
									const next = [...rows];
									next.splice(i, 1, ...parts.map(newRow));
									update(next);
								}}
							/>
						)}
						{row.body?.trim() && !row.body.includes("?") && (
							<Text
								size="sm"
								c="dimmed"
								className="flex items-start gap-1"
								{...testId(`portal-editor-talk-card-tip-${i}`)}
							>
								<LightbulbIcon
									size={16}
									weight="light"
									aria-hidden
									className="mt-0.5 flex-none"
								/>
								<Trans>
									Tip: ending with an open question helps the table talk
									together.
								</Trans>
							</Text>
						)}
					</Stack>
				);
			})}
			{!readOnly && (
				<Group gap="xs">
					{rows.length - followUps < MAX_TALK_CARDS && (
						<Button
							variant="outline"
							leftSection={<PlusIcon size={20} />}
							onClick={() => setRows([...rows, newRow("")])}
							{...testId("portal-editor-talk-card-add")}
						>
							<Trans>Add card</Trans>
						</Button>
					)}
					{followUps < MAX_EXPLORE_STEPS && (
						<Button
							variant="light"
							leftSection={<PlusIcon size={20} />}
							onClick={() => update([...rows, newRow(null)])}
							{...testId("portal-editor-explore-add")}
						>
							<Trans>Add Explore</Trans>
						</Button>
					)}
				</Group>
			)}
			<Text size="sm" fw={500}>
				{v.is_verify_enabled ? (
					<Trans>Last step · Review what you shared</Trans>
				) : (
					<Trans>Last step · Finish recording</Trans>
				)}
			</Text>
		</Stack>
	);
};

/** The host's cards in one line: none, the only one, or how many. */
const cardsSummary = (v: SectionProps["page"]["values"]) => {
	const cards = talkSteps(
		parseTalkCards(v.default_conversation_description),
		v.is_get_reply_enabled,
		v.explore_card_positions,
	);
	if (cards.length === 0) return t`No cards yet`;
	if (cards.length === 1)
		return cards[0].type === "host"
			? plainLine(cards[0].card.body)
			: t`Explore`;
	return plural(cards.length, { one: "# card", other: "# cards" });
};

export const cardsOption = ({
	project,
	page,
	readOnly,
}: SectionProps): OptionContent => {
	const { control, formState } = page.form;
	const v = page.values;
	const nothing = t`Nothing yet`;
	return project.is_card_portal_enabled === false
		? {
				body: (
					<Stack gap="xs">
						<FormLabel
							label={t`Page content`}
							isDirty={formState.dirtyFields.default_conversation_description}
							error={formState.errors.default_conversation_description?.message}
						/>
						<InputDescription>
							{t`This page is shown to participants when they start a conversation after they successfully complete the tutorial.`}
						</InputDescription>
						<Controller
							name="default_conversation_description"
							control={control}
							render={({ field }) => (
								<Box {...testId("portal-editor-page-content-editor")}>
									<MemoizedMarkdownWYSIWYG
										markdown={field.value}
										onChange={field.onChange}
										readOnly={readOnly}
									/>
								</Box>
							)}
						/>
					</Stack>
				),
				summary: plainLine(v.default_conversation_description ?? "") || nothing,
				title: t`Page content`,
			}
		: {
				body: (
					<Stack gap="xs">
						<FormLabel
							label={t`Conversation cards`}
							isDirty={formState.dirtyFields.default_conversation_description}
							error={formState.errors.default_conversation_description?.message}
						/>
						<InputDescription>
							{t`Card 1 explains how to record. Add your own cards and up to five Explore questions in the order you want.`}
						</InputDescription>
						<TalkCardsBuilder page={page} readOnly={readOnly} />
					</Stack>
				),
				summary: cardsSummary(v),
				title: t`Conversation cards`,
			};
};
