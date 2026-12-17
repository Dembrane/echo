import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Box,
	Button,
	Group,
	InputDescription,
	NativeSelect,
	Stack,
	Text,
	Textarea,
	TextInput,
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
	MAX_TALK_CARDS,
	parseTalkCards,
	serializeTalkCards,
} from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { plainLine, type SectionContent, type SectionProps } from "./types";

const MemoizedMarkdownWYSIWYG = memo(MarkdownWYSIWYG);

let lastRowId = 0;
const newRow = (body: string) => ({ body, id: ++lastRowId });

/**
 * The host's own Talk cards, after Card 1 (how to record), kept in
 * `default_conversation_description` with `---` between cards. The rows live here, so
 * an empty card stays on screen while the host types; only the filled ones are saved.
 */
const TalkCardsBuilder = ({
	value,
	onChange,
	readOnly,
}: {
	value: string;
	onChange: (value: string) => void;
	readOnly: boolean;
}) => {
	const [rows, setRows] = useState(() =>
		parseTalkCards(value).map((c) => newRow(c.body)),
	);
	const update = (next: typeof rows) => {
		setRows(next);
		onChange(serializeTalkCards(next.map((r) => r.body)));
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
							<Text size="sm">{t`Card ${n}`}</Text>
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
						{row.body.trim() && !row.body.includes("?") && (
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
			{!readOnly && rows.length < MAX_TALK_CARDS && (
				<Box>
					<Button
						variant="outline"
						leftSection={<PlusIcon size={20} />}
						onClick={() => setRows([...rows, newRow("")])}
						{...testId("portal-editor-talk-card-add")}
					>
						<Trans>Add card</Trans>
					</Button>
				</Box>
			)}
		</Stack>
	);
};

/** The host's cards in one line: none, the only one, or how many. */
const cardsSummary = (description: string) => {
	const cards = parseTalkCards(description);
	if (cards.length === 0) return t`No cards yet`;
	if (cards.length === 1) return plainLine(cards[0].body);
	return plural(cards.length, { one: "# card", other: "# cards" });
};

export const languageOptions = () => [
	{ label: t`English`, value: "en" },
	{ label: t`Dutch`, value: "nl" },
	{ label: t`German`, value: "de" },
	{ label: t`Spanish`, value: "es" },
	{ label: t`French`, value: "fr" },
	{
		label: t`Italian (only ECHO features, transcription and summaries)`,
		value: "it",
	},
	{
		label: t`Ukrainian (only ECHO features, transcription and summaries)`,
		value: "uk",
	},
	{
		label: t`Czech (only ECHO features, transcription and summaries)`,
		value: "cs",
	},
];

const tutorialOptions = () => [
	{
		label: t`Default - no tutorial (only privacy statements)`,
		value: "none",
	},
	{ label: t`Basic (essential tutorial slides)`, value: "basic" },
	{ label: t`Advanced (tips and best practices)`, value: "advanced" },
];

/** Welcome: the portal's language, the tutorial cards, the recording screen's title, the host's Talk cards and the recording instructions. */
export const useWelcomeOptions = ({
	project,
	page,
	readOnly,
}: SectionProps): SectionContent => {
	const { control, formState } = page.form;
	const v = page.values;
	const languages = languageOptions();
	const tutorials = tutorialOptions();
	const nothing = t`Nothing yet`;
	return {
		options: {
			description:
				project.is_card_portal_enabled === false
					? {
							body: (
								<Stack gap="xs">
									<FormLabel
										label={t`Page content`}
										isDirty={
											formState.dirtyFields.default_conversation_description
										}
										error={
											formState.errors.default_conversation_description?.message
										}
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
							summary:
								plainLine(v.default_conversation_description ?? "") || nothing,
							title: t`Page content`,
						}
					: {
							body: (
								<Stack gap="xs">
									<FormLabel
										label={t`Conversation cards`}
										isDirty={
											formState.dirtyFields.default_conversation_description
										}
										error={
											formState.errors.default_conversation_description?.message
										}
									/>
									<InputDescription>
										{t`Card 1 is always your welcome and recording instructions. Add the questions or prompts you want groups to talk through next.`}
									</InputDescription>
									<Controller
										name="default_conversation_description"
										control={control}
										render={({ field }) => (
											<TalkCardsBuilder
												value={field.value}
												onChange={field.onChange}
												readOnly={readOnly}
											/>
										)}
									/>
								</Stack>
							),
							summary: cardsSummary(v.default_conversation_description ?? ""),
							title: t`Conversation cards`,
						},
			instructions: {
				body: (
					<InputDescription {...testId("portal-editor-instructions-note")}>
						{t`Card 1 always shows how to record, including keeping the screen lit so the phone does not pause recording.`}
					</InputDescription>
				),
				summary: t`Always shown on Card 1`,
				title: t`Instructions`,
			},
			language: {
				body: (
					<Controller
						name="language"
						control={control}
						render={({ field }) => (
							<NativeSelect
								label={
									<FormLabel
										label={t`Language`}
										isDirty={formState.dirtyFields.language}
										error={formState.errors.language?.message}
									/>
								}
								description={t`This language will be used for the participant portal.`}
								data={languages}
								{...field}
								{...testId("portal-editor-language-select")}
							/>
						)}
					/>
				),
				summary:
					languages.find((l) => l.value === v.language)?.label ?? v.language,
				title: t`Language`,
			},
			title: {
				body: (
					<Controller
						name="default_conversation_title"
						control={control}
						render={({ field }) => (
							<TextInput
								label={
									<FormLabel
										label={t`Page title`}
										isDirty={formState.dirtyFields.default_conversation_title}
										error={formState.errors.default_conversation_title?.message}
									/>
								}
								description={t`Shown at the top of the recording screen. Leave it empty to show "Welcome".`}
								placeholder={t`Welcome`}
								{...field}
								{...testId("portal-editor-page-title-input")}
							/>
						)}
					/>
				),
				summary: v.default_conversation_title?.trim() || t`Welcome`,
				title: t`Page title`,
			},
			tutorial: {
				body: (
					<Controller
						name="default_conversation_tutorial_slug"
						control={control}
						render={({ field }) => (
							<NativeSelect
								label={
									<FormLabel
										label={t`Select tutorial`}
										isDirty={
											formState.dirtyFields.default_conversation_tutorial_slug
										}
										error={
											formState.errors.default_conversation_tutorial_slug
												?.message
										}
									/>
								}
								description={t`Select the instructions that will be shown to participants when they start a conversation`}
								data={tutorials}
								{...field}
								{...testId("portal-editor-tutorial-select")}
							/>
						)}
					/>
				),
				summary:
					tutorials.find(
						(o) => o.value === v.default_conversation_tutorial_slug,
					)?.label ?? "",
				title: t`Tutorial cards`,
			},
		},
	};
};
