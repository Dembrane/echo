import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	Group,
	Stack,
	Text,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import {
	ArrowDownIcon,
	ArrowUpIcon,
	ArrowUUpLeftIcon,
	CaretLeftIcon,
	CaretRightIcon,
	PlusIcon,
	XIcon,
} from "@phosphor-icons/react";
import { type Dispatch, type ReactNode, useMemo } from "react";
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

function Tool({
	label,
	disabled,
	onClick,
	children,
}: {
	label: string;
	disabled?: boolean;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<Tooltip label={label} withArrow>
			<ActionIcon
				aria-label={label}
				variant="subtle"
				color="gray"
				size="lg"
				disabled={disabled}
				onClick={onClick}
			>
				{children}
			</ActionIcon>
		</Tooltip>
	);
}

function stepLabel(resolved: ResolvedStep | null) {
	if (!resolved) return t`This step has changed`;
	const selected = resolved.view.selectedId;
	if (selected && resolved.view.entity === "points")
		return resolved.snapshot.points[0]?.phrase;
	const conversation = resolved.snapshot.conversations[0];
	if (selected && conversation) {
		const number = String(conversation.number).padStart(2, "0");
		return conversation.title ?? t`Conversation ${number}`;
	}
	if (resolved.view.layout === "timeline")
		return resolved.view.entity === "points"
			? t`Points over time`
			: t`Conversations over time`;
	return resolved.view.entity === "points" ? t`Key points` : t`Conversations`;
}

export function StoryPanel({
	snapshot,
	story,
	dispatch,
	onAdd,
	following,
	onFollow,
	hidden,
	onHide,
}: {
	snapshot: PilotSnapshot;
	story: Rehearsal;
	dispatch: Dispatch<Change>;
	onAdd: (() => void) | null;
	following: boolean;
	onFollow: (active: boolean) => void;
	hidden: boolean;
	onHide: (hide: boolean) => void;
}) {
	const { steps, activeId, undo } = story;
	const index = steps.findIndex((s) => s.chapter.id === activeId);
	const current = steps[index];
	const full = steps.length >= CHAPTER_MAX;
	const views = useMemo(
		() => steps.map((s) => resolveStep(s, snapshot)),
		[snapshot, steps],
	);
	const choose = (step?: RehearsalStep) => {
		if (!step) return;
		dispatch({ id: step.chapter.id, type: "select" });
		onFollow(true);
	};
	if (hidden)
		return (
			<Group>
				<Button size="sm" onClick={() => onHide(false)}>
					<Trans>Show story</Trans>
				</Button>
				{current && (
					<Button
						size="sm"
						variant="subtle"
						onClick={() => {
							onHide(false);
							choose(current);
						}}
					>
						<Trans>Resume</Trans>
					</Button>
				)}
			</Group>
		);
	return (
		<Stack
			component="section"
			aria-label={t`Story`}
			gap="xs"
			className={classes.story}
		>
			<Group gap="xs" justify="space-between">
				<Text size="sm">
					<Trans>Rehearsal, kept in this tab</Trans>
				</Text>
				<Group gap="xs">
					<Tool
						label={t`Undo`}
						disabled={!undo.length}
						onClick={() => dispatch({ type: "undo" })}
					>
						<ArrowUUpLeftIcon size={18} />
					</Tool>
					<Button variant="subtle" size="sm" onClick={() => onHide(true)}>
						<Trans>Hide story</Trans>
					</Button>
					{!following && (
						<Button
							size="sm"
							leftSection={<PlusIcon size={16} />}
							onClick={onAdd ?? undefined}
							disabled={!onAdd || full}
						>
							<Trans>Add this view to story</Trans>
						</Button>
					)}
				</Group>
			</Group>
			{full && !following && (
				<Text c="dimmed" size="sm">
					<Trans>This rehearsal is full. Remove a step to add another.</Trans>
				</Text>
			)}
			{steps.length > 0 && (
				<ol className={classes.list}>
					{steps.map((step, i) => {
						const id = step.chapter.id;
						const order = i + 1;
						const resolved = views[i];
						return (
							<li
								key={id}
								className={classes.row}
								data-current={(following && id === activeId) || undefined}
							>
								<UnstyledButton
									className={classes.pick}
									onClick={() => choose(step)}
									aria-current={
										following && id === activeId ? "step" : undefined
									}
								>
									<Text component="span" size="sm" c="dimmed">
										{String(order).padStart(2, "0")}
									</Text>
									<Text component="span" truncate="end" size="sm">
										{stepLabel(resolved)}
									</Text>
									{resolved && !resolved.roomEligible && (
										<Text component="span" size="xs" c="dimmed">
											<Trans>Private</Trans>
										</Text>
									)}
								</UnstyledButton>
								<Group gap={0} wrap="nowrap">
									<Tool
										disabled={i === 0}
										label={t`Move step ${order} up`}
										onClick={() => dispatch({ delta: -1, id, type: "move" })}
									>
										<ArrowUpIcon size={16} />
									</Tool>
									<Tool
										disabled={i === steps.length - 1}
										label={t`Move step ${order} down`}
										onClick={() => dispatch({ delta: 1, id, type: "move" })}
									>
										<ArrowDownIcon size={16} />
									</Tool>
									<Tool
										label={t`Remove step ${order}`}
										onClick={() => dispatch({ id, type: "remove" })}
									>
										<XIcon size={16} />
									</Tool>
								</Group>
							</li>
						);
					})}
				</ol>
			)}
			{current && (
				<Group gap="xs" justify="space-between">
					{following ? (
						<>
							<Group gap="xs">
								<Tool
									disabled={index <= 0}
									label={t`Previous step`}
									onClick={() => choose(steps[index - 1])}
								>
									<CaretLeftIcon size={18} />
								</Tool>
								<Text size="sm" role="status">
									{index + 1} / {steps.length}
								</Text>
								<Tool
									disabled={index >= steps.length - 1}
									label={t`Next step`}
									onClick={() => choose(steps[index + 1])}
								>
									<CaretRightIcon size={18} />
								</Tool>
							</Group>
							<Button size="sm" onClick={() => onFollow(false)}>
								<Trans>Explore the Map</Trans>
							</Button>
						</>
					) : (
						<>
							<Button size="sm" onClick={() => choose(steps[0])}>
								<Trans>Rehearse from start</Trans>
							</Button>
							{index > 0 && (
								<Button
									size="sm"
									variant="subtle"
									onClick={() => choose(current)}
								>
									<Trans>Resume</Trans>
								</Button>
							)}
						</>
					)}
				</Group>
			)}
		</Stack>
	);
}
