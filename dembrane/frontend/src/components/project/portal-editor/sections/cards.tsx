import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Box,
	Button,
	Group,
	InputDescription,
	Menu,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	ArrowDownIcon,
	ArrowUpIcon,
	CaretDownIcon,
	ChatCircleTextIcon,
	CompassIcon,
	LightbulbIcon,
	PlusIcon,
	TrashIcon,
	UsersIcon,
} from "@phosphor-icons/react";
import { memo, useRef, useState } from "react";
import { Controller } from "react-hook-form";
import { FormLabel } from "@/components/form/FormLabel";
import { MarkdownWYSIWYG } from "@/components/form/MarkdownWYSIWYG/MarkdownWYSIWYG";
import {
	type CardImage,
	hostCardsOf,
	MAX_EXPLORE_STEPS,
	MAX_TALK_CARDS,
	talkSteps,
} from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { CardImageField } from "./CardImageField";
import styles from "./CardImageField.module.css";
import {
	type CardRow,
	cardFields,
	editorRows,
	exploreRow,
	hasContent,
	hostRow,
} from "./cardRows";
import { ExploreCardSettings } from "./ExploreCardSettings";
import { ExploreCardTry } from "./ExploreCardTry";
import {
	demographicsRow,
	FieldList,
	HostAnswerSettings,
} from "./HostAnswerSettings";
import { type JourneyChange, JourneyEnd } from "./JourneyEnd";
import { PlaylistStep } from "./PlaylistStep";

import { SplitCard } from "./SplitCard";
import { type OptionContent, plainLine, type SectionProps } from "./types";

const MemoizedMarkdownWYSIWYG = memo(MarkdownWYSIWYG);

const TalkCardsBuilder = (props: SectionProps) => {
	const { page, project, readOnly, cardPreview } = props;
	const v = page.values;
	const focusNew = useRef<string | null>(null);
	const [rows, setRows] = useState(() => editorRows(v, cardPreview?.openFirst));
	const followUps = rows.filter((r) => r.body === null).length;
	const select = (list: CardRow[], index: number, round = 0) => {
		const row = list[index];
		cardPreview?.select({
			id: row ? `${row.id}/${round}` : "title",
			mode: row?.explore?.overrides?.[round]?.mode ?? row?.explore?.mode,
			round: round || undefined,
			step: list.slice(0, index + 1).filter(hasContent).length,
		});
	};
	const update = (
		next: CardRow[],
		focus: number,
		round = 0,
		change: JourneyChange = {},
	) => {
		if (readOnly) return;
		setRows(next);
		if (focus >= 0) select(next, Math.min(focus, next.length - 1), round);
		const saved = page.form.getValues();
		// Commit source settings, their review order and the matching Explore
		// positions together. Incomplete field names remain local until valid.
		if (
			next.some(
				(r) =>
					r.host?.kind === "demographics" &&
					r.host.fields.some((f) => !f.label.trim()),
			)
		)
			return;
		const { journey, ...toggles } = change;
		const fields = { ...cardFields(next, saved, journey), ...toggles };
		for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
			page.form.setValue(key, fields[key], { shouldDirty: true });
		}
		page.saveNow({ ...saved, ...fields });
	};
	const move = (i: number, by: -1 | 1) => {
		const next = [...rows];
		[next[i], next[i + by]] = [next[i + by], next[i]];
		update(next, i + by);
	};
	return (
		<Stack gap="lg" {...testId("portal-editor-page-content-editor")}>
			<Controller
				name="default_conversation_title"
				control={page.form.control}
				render={({ field }) => (
					<PlaylistStep
						kind="title"
						label={t`Title`}
						description={t`Shown above the recording instructions.`}
						onSelect={() => select(rows, -1)}
					>
						<Box className={styles.fields}>
							<TextInput
								aria-label={t`Title`}
								placeholder={t`Welcome`}
								readOnly={readOnly}
								{...field}
								onFocus={() => select(rows, -1)}
								{...testId("portal-editor-page-title-input")}
							/>
						</Box>
					</PlaylistStep>
				)}
			/>
			{rows.map((row, i) => {
				const n = 2 + rows.slice(0, i).filter((r) => r.body !== null).length;
				const patch = (value: CardRow, round = 0) =>
					update(
						rows.map((r) => (r.id === row.id ? value : r)),
						i,
						round,
					);
				const choose = (round = 0) => select(rows, i, round);
				const actions = !readOnly && (
					<Group gap="xs" wrap="nowrap">
						<ActionIcon
							size="lg"
							variant="subtle"
							color="gray"
							aria-label={
								row.explore ? t`Move Explore up` : t`Move host question up`
							}
							disabled={i === 0}
							onClick={() => move(i, -1)}
							{...testId(`portal-editor-talk-card-up-${i}`)}
						>
							<ArrowUpIcon size={16} />
						</ActionIcon>
						<ActionIcon
							size="lg"
							variant="subtle"
							color="gray"
							aria-label={
								row.explore ? t`Move Explore down` : t`Move host question down`
							}
							disabled={i === rows.length - 1}
							onClick={() => move(i, 1)}
							{...testId(`portal-editor-talk-card-down-${i}`)}
						>
							<ArrowDownIcon size={16} />
						</ActionIcon>
						<ActionIcon
							size="lg"
							variant="subtle"
							color="gray"
							aria-label={
								row.explore ? t`Delete Explore` : t`Delete host question`
							}
							onClick={() =>
								update(
									rows.filter((_, j) => j !== i),
									i,
								)
							}
							{...testId(`portal-editor-talk-card-remove-${i}`)}
						>
							<TrashIcon size={16} />
						</ActionIcon>
					</Group>
				);
				return (
					<Stack
						key={row.id}
						gap="xs"
						{...testId(`portal-editor-talk-card-${i}`)}
					>
						{row.body === null ? (
							<Box {...testId(`portal-editor-explore-step-${i}`)}>
								<ExploreCardSettings
									cardNumber={i + 2}
									actions={actions}
									defaultOpen={row.open}
									onSelect={choose}
									value={row.explore}
									onChange={(explore, round) =>
										patch({ ...row, explore, inherited: false }, round)
									}
									readOnly={readOnly}
									last={!rows.slice(i + 1).some(hasContent)}
									verify={v.is_verify_enabled}
									tryAction={
										cardPreview && !readOnly
											? (settings, round) => (
													<ExploreCardTry
														key={round}
														projectId={project.id}
														id={`${row.id}/${round}`}
														language={v.language}
														settings={settings}
														preview={cardPreview}
														onSelect={() => choose(round)}
													/>
												)
											: null
									}
								/>
							</Box>
						) : (
							<CardImageField
								onSelect={() => choose()}
								verification={
									<HostAnswerSettings
										onSelect={() => choose()}
										readOnly={readOnly}
										row={row}
										verifyOn={v.is_verify_enabled}
										onChange={(host, enableVerify) =>
											update(
												rows.map((r) =>
													r.id === row.id ? { ...row, host } : r,
												),
												i,
												0,
												enableVerify && !v.is_verify_enabled
													? {
															is_verify_enabled: true,
															is_verify_on_finish_enabled: true,
														}
													: {},
											)
										}
									/>
								}
								cardNumber={n}
								title={
									row.host?.kind === "demographics"
										? t`Demographics`
										: undefined
								}
								actions={actions}
								image={row.image}
								readOnly={readOnly}
								source={
									row.image ? cardPreview?.images[row.image.id] : undefined
								}
								onChange={(image: CardImage | undefined) =>
									patch({ ...row, image })
								}
							>
								<Textarea
									size="md"
									ref={(el) => {
										if (el && focusNew.current === row.id) {
											focusNew.current = null;
											requestAnimationFrame(() => el.focus());
										}
									}}
									aria-label={
										row.host?.kind === "demographics"
											? t`Demographics question`
											: t`Host question`
									}
									placeholder={t`Write a question or add an image`}
									autosize
									minRows={1}
									readOnly={readOnly}
									value={row.body}
									onFocus={() => choose()}
									onChange={(e) =>
										patch({ ...row, body: e.currentTarget.value })
									}
									{...testId(`portal-editor-talk-card-input-${i}`)}
								/>
								{row.host?.kind === "demographics" && (
									<FieldList
										host={row.host}
										readOnly={readOnly}
										onChange={(host) => patch({ ...row, host })}
									/>
								)}
								{!readOnly && row.body && row.host?.kind !== "demographics" && (
									<SplitCard
										body={row.body}
										available={MAX_TALK_CARDS - (rows.length - followUps)}
										onSplit={(parts) => {
											const next = [...rows];
											next.splice(
												i,
												1,
												...parts.map((body, j) =>
													j === 0 ? { ...row, body } : hostRow(body),
												),
											);
											update(next, i);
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
							</CardImageField>
						)}
					</Stack>
				);
			})}
			{!readOnly &&
				(rows.length - followUps < MAX_TALK_CARDS ||
					followUps < MAX_EXPLORE_STEPS) && (
					<Group>
						<Menu
							styles={{
								item: { alignItems: "flex-start" },
								itemSection: { height: "1.5rem" },
							}}
							position="bottom-start"
							width={276}
							shadow="md"
							withinPortal
						>
							<Menu.Target>
								<Button
									leftSection={<PlusIcon size={16} />}
									rightSection={<CaretDownIcon size={16} />}
									{...testId("portal-editor-add-step")}
								>
									<Trans>Add step</Trans>
								</Button>
							</Menu.Target>
							<Menu.Dropdown>
								{rows.length - followUps < MAX_TALK_CARDS && (
									<Menu.Item
										leftSection={<ChatCircleTextIcon size={20} />}
										onClick={() => {
											const newRow = hostRow("");
											focusNew.current = newRow.id;
											setRows([...rows, newRow]);
										}}
										{...testId("portal-editor-talk-card-add")}
									>
										<Text size="sm">
											<Trans>Host question</Trans>
										</Text>
										<Text size="xs" c="dimmed">
											<Trans>Write a question or add an image.</Trans>
										</Text>
									</Menu.Item>
								)}
								{rows.length - followUps < MAX_TALK_CARDS && (
									<Menu.Item
										leftSection={<UsersIcon size={20} />}
										onClick={() =>
											update([...rows, demographicsRow()], rows.length)
										}
										{...testId("portal-editor-demographics-add")}
									>
										<Text size="sm">
											<Trans>Demographics</Trans>
										</Text>
										<Text size="xs" c="dimmed">
											<Trans>Ask for details the group can check later.</Trans>
										</Text>
									</Menu.Item>
								)}
								{followUps < MAX_EXPLORE_STEPS && (
									<Menu.Item
										leftSection={<CompassIcon size={20} />}
										onClick={() =>
											update(
												[
													...rows,
													exploreRow(
														v,
														followUps === 0 && !!v.get_reply_prompt,
														true,
													),
												],
												rows.length,
											)
										}
										{...testId("portal-editor-explore-add")}
									>
										<Text size="sm">Explore</Text>
										<Text size="xs" c="dimmed">
											<Trans>Generate follow-up questions.</Trans>
										</Text>
									</Menu.Item>
								)}
							</Menu.Dropdown>
						</Menu>
					</Group>
				)}
			<JourneyEnd
				props={props}
				rows={rows}
				onChange={(diff) => update(rows, -1, 0, diff)}
				onUnlink={(id) =>
					update(
						rows.map((r) =>
							r.id === id && r.host
								? { ...r, host: { ...r.host, verify: null } }
								: r,
						),
						-1,
					)
				}
			/>
		</Stack>
	);
};

/** The host's cards in one line: none, the only one, or how many. */
const cardsSummary = (v: SectionProps["page"]["values"]) => {
	const cards = talkSteps(
		hostCardsOf(v.default_conversation_description, v.portal_card_settings),
		v.is_get_reply_enabled,
		v.explore_card_positions,
	);
	if (cards.length === 0) return t`No cards yet`;
	if (cards.length === 1)
		return cards[0].type === "host"
			? plainLine(cards[0].card.body) || t`Image`
			: t`Explore`;
	return plural(cards.length, { one: "# step", other: "# steps" });
};

export const cardsOption = (props: SectionProps): OptionContent => {
	const { project, page, readOnly } = props;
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
				body: <TalkCardsBuilder {...props} />,
				summary: cardsSummary(v),
				title: t`Playlist`,
			};
};
