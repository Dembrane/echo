import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Menu,
	Stack,
	Text,
	Textarea,
	TextInput,
	UnstyledButton,
} from "@mantine/core";
import {
	ArrowDownIcon,
	ArrowUpIcon,
	ArrowUUpLeftIcon,
	CaretLeftIcon,
	CaretRightIcon,
	DotsThreeIcon,
	LockSimpleIcon,
	PencilSimpleIcon,
	PlayIcon,
	PlusIcon,
	TrashIcon,
} from "@phosphor-icons/react";
import { type Dispatch, useMemo, useState } from "react";
import { CHAPTER_MAX } from "@/features/report-v2/contract/contract.gen";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import classes from "./StoryPanel.module.css";
import {
	type Change,
	type Rehearsal,
	type RehearsalStep,
	type ResolvedStep,
	resolveStep,
} from "./story";
import { arrangement, Tool } from "./workspace/Tools";

export function stepLabel(resolved: ResolvedStep | null) {
	if (!resolved) return t`This step has changed`;
	const { view, snapshot } = resolved;
	if (view.selectedId && view.entity === "points")
		return snapshot.points[0]?.phrase;
	const conversation = snapshot.conversations[0];
	if (view.selectedId && conversation) {
		const code = String(conversation.number).padStart(2, "0");
		return conversation.title || t`Conversation ${code}`;
	}
	if (view.layout === "popcorn") return t`Popcorn`;
	if (view.layout === "timeline")
		return view.entity === "points"
			? t`Points over time`
			: t`Conversations over time`;
	if (view.layout === "connections") return t`Shared words`;
	if (view.layout === "frames" && view.entity === "points")
		return t`Key points by conversation`;
	return view.entity === "points" ? t`Key points` : t`Conversations`;
}

function EditStep({
	step,
	save,
	cancel,
	placeholder,
}: {
	step: RehearsalStep;
	save: (change: Change) => void;
	cancel: () => void;
	placeholder?: string;
}) {
	const { id, title, body } = step.chapter;
	const [name, setName] = useState(title ?? "");
	const [message, setMessage] = useState(body ?? "");
	return (
		<form
			className={classes.edit}
			onSubmit={(event) => {
				event.preventDefault();
				save({
					body: message.trim() || null,
					id,
					title: name.trim() || null,
					type: "edit",
				});
			}}
		>
			<Stack gap="sm">
				<TextInput
					label={t`Step title`}
					placeholder={placeholder}
					value={name}
					onChange={(event) => setName(event.currentTarget.value)}
					maxLength={120}
				/>
				<Textarea
					label={t`Speaker notes`}
					description={t`Only visible to the project team.`}
					autosize
					minRows={2}
					maxRows={8}
					value={message}
					onChange={(event) => setMessage(event.currentTarget.value)}
					maxLength={1200}
				/>
				<Group gap="xs">
					<Button type="submit" size="sm">
						<Trans>Done</Trans>
					</Button>
					<Button
						type="button"
						variant="subtle"
						color="gray"
						size="sm"
						onClick={cancel}
					>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</form>
	);
}

export function StoryPanel({
	snapshot,
	story,
	dispatch,
	onAdd,
	following,
	onFollow,
	onDraft,
}: {
	snapshot: PilotSnapshot;
	story: Rehearsal;
	dispatch: Dispatch<Change>;
	onAdd: (() => void) | null;
	following: boolean;
	onFollow: (active: boolean) => void;
	onDraft: () => void;
}) {
	const { steps, activeId, undo } = story;
	const [edit, setEdit] = useState<string | null>(null);
	const index = steps.findIndex((s) => s.chapter.id === activeId);
	const views = useMemo(
		() => steps.map((s) => resolveStep(s, snapshot)),
		[steps, snapshot],
	);
	const choose = (i: number) => {
		const step = steps[i];
		if (!step) return;
		dispatch({ id: step.chapter.id, type: "select" });
		onFollow(true);
	};
	return (
		<Stack component="section" aria-label={t`Story`} gap="sm">
			{!steps.length && (
				<>
					<Text size="lg">
						<Trans>Where should the story begin?</Trans>
					</Text>
					<Text size="sm" c="dimmed">
						<Trans>
							Keep a view of the whole Map or select one contribution. Each step
							remembers what was on screen.
						</Trans>
					</Text>
				</>
			)}
			<Group gap="xs" justify="space-between">
				{!following ? (
					<Button
						size="sm"
						disabled={!onAdd || steps.length >= CHAPTER_MAX}
						onClick={onAdd ?? undefined}
						leftSection={<PlusIcon aria-hidden size={16} />}
					>
						<Trans>Add this view to story</Trans>
					</Button>
				) : (
					<Group gap={0} wrap="nowrap">
						<Tool
							icon={CaretLeftIcon}
							label={t`Previous step`}
							disabled={index <= 0}
							action={() => choose(index - 1)}
						/>
						<Text component="output">
							{index + 1} / {steps.length}
						</Text>
						<Tool
							icon={CaretRightIcon}
							label={t`Next step`}
							disabled={index === steps.length - 1}
							action={() => choose(index + 1)}
						/>
					</Group>
				)}
				<Tool
					icon={ArrowUUpLeftIcon}
					label={t`Undo`}
					disabled={!undo.length}
					action={() => {
						setEdit(null);
						dispatch({ type: "undo" });
					}}
				/>
			</Group>
			{steps.length >= CHAPTER_MAX && !following && (
				<Text size="xs" c="dimmed">
					<Trans>This rehearsal is full. Remove a step to add another.</Trans>
				</Text>
			)}
			{!steps.length && (
				<Button variant="subtle" color="gray" size="sm" onClick={onDraft}>
					<Trans>Suggest a sequence</Trans>
				</Button>
			)}
			{steps.length > 0 && (
				<>
					<ol className={classes.list}>
						{steps.map((step, i) => {
							const { id, title, body } = step.chapter;
							const order = i + 1;
							const resolved = views[i];
							const label = stepLabel(resolved);
							const [Icon, layout] = resolved
								? arrangement(resolved.view.layout, resolved.view.entity)
								: ([LockSimpleIcon, t`Source changed`] as const);
							return (
								<li
									key={id}
									className={classes.step}
									data-active={activeId === id || undefined}
								>
									<div className={classes.row}>
										<UnstyledButton
											className={classes.pick}
											onClick={() => choose(i)}
											aria-current={
												following && activeId === id ? "step" : undefined
											}
										>
											<Text component="span" size="xs" c="dimmed">
												{String(order).padStart(2, "0")}
											</Text>
											<span className={classes.copy}>
												<Text
													component="span"
													size="md"
													lineClamp={activeId === id ? undefined : 2}
												>
													{resolved && title ? title : label}
												</Text>
												<span className={classes.meta}>
													<Icon aria-hidden size={14} />
													{layout}
													{resolved && !resolved.roomEligible && (
														<LockSimpleIcon size={14} aria-label={t`Private`} />
													)}
												</span>
											</span>
										</UnstyledButton>
										<Menu position="bottom-end">
											<Menu.Target>
												<Button
													variant="subtle"
													color="gray"
													size="xs"
													aria-label={t`Step ${order} options`}
												>
													<DotsThreeIcon aria-hidden size={20} />
												</Button>
											</Menu.Target>
											<Menu.Dropdown>
												<Menu.Item
													disabled={!resolved}
													leftSection={
														<PencilSimpleIcon aria-hidden size={16} />
													}
													onClick={() => setEdit(id)}
												>{t`Edit step`}</Menu.Item>
												<Menu.Item
													disabled={i === 0}
													leftSection={<ArrowUpIcon aria-hidden size={16} />}
													onClick={() =>
														dispatch({ delta: -1, id, type: "move" })
													}
												>{t`Move step ${order} up`}</Menu.Item>
												<Menu.Item
													disabled={i === steps.length - 1}
													leftSection={<ArrowDownIcon aria-hidden size={16} />}
													onClick={() =>
														dispatch({ delta: 1, id, type: "move" })
													}
												>{t`Move step ${order} down`}</Menu.Item>
												<Menu.Item
													leftSection={<TrashIcon aria-hidden size={16} />}
													onClick={() => dispatch({ id, type: "remove" })}
												>{t`Remove step ${order}`}</Menu.Item>
											</Menu.Dropdown>
										</Menu>
									</div>
									{resolved &&
										(edit === id ? (
											<EditStep
												step={step}
												placeholder={label}
												cancel={() => setEdit(null)}
												save={(change) => {
													dispatch(change);
													setEdit(null);
												}}
											/>
										) : (
											activeId === id && (
												<div className={classes.notes}>
													{body && (
														<Text size="sm" dir="auto">
															{body}
														</Text>
													)}
													<Button
														size="xs"
														color="gray"
														variant="subtle"
														className="app-flush"
														onClick={() => setEdit(id)}
													>{t`Edit step`}</Button>
												</div>
											)
										))}
								</li>
							);
						})}
					</ol>
					<Group gap="xs">
						{following ? (
							<Button size="sm" onClick={() => onFollow(false)}>
								<Trans>Explore the Map</Trans>
							</Button>
						) : (
							<>
								<Button
									size="sm"
									color="gray"
									leftSection={<PlayIcon aria-hidden size={16} />}
									onClick={() => choose(0)}
								>
									<Trans>Rehearse from start</Trans>
								</Button>
								{index > 0 && (
									<Button
										size="sm"
										variant="subtle"
										onClick={() => choose(index)}
									>
										<Trans>Resume</Trans>
									</Button>
								)}
							</>
						)}
					</Group>
				</>
			)}
		</Stack>
	);
}
