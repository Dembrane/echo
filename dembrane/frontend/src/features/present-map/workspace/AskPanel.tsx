import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Divider,
	Group,
	Stack,
	Text,
	UnstyledButton,
} from "@mantine/core";
import {
	ArrowRightIcon,
	ArticleIcon,
	ClockIcon,
	GridFourIcon,
	HandPalmIcon,
} from "@phosphor-icons/react";
import { CHAPTER_MAX } from "@/features/report-v2/contract/contract.gen";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { stepLabel } from "../StoryPanel";
import { type RehearsalStep, resolveStep } from "../story";
import { Totals } from "./Tools";
import classes from "./workspace.module.css";

export interface AskPanelProps {
	snapshot: PilotSnapshot;
	open: (action: "people" | "timeline" | "objections" | "draft") => void;
	proposal: RehearsalStep[] | null;
	dismiss: () => void;
	accept: (steps: RehearsalStep[]) => void;
	used: number;
	focus?: () => void;
	focusLabel?: string;
}
export function AskPanel({
	snapshot,
	proposal,
	open,
	dismiss,
	accept,
	used,
	focus,
	focusLabel,
}: AskPanelProps) {
	const steps = proposal?.map((step) => resolveStep(step, snapshot)) ?? [];
	return (
		<Stack gap="md">
			{focus ? (
				<Group gap="xs" align="start">
					<Text size="sm" lineClamp={2} style={{ flex: 1 }} dir="auto">
						{focusLabel}
					</Text>
					<Button size="xs" variant="subtle" color="gray" onClick={focus}>
						<Trans>Use selection</Trans>
					</Button>
				</Group>
			) : (
				<Text size="sm" c="dimmed">
					<Totals
						points={snapshot.points.length}
						conversations={snapshot.conversations.length}
					/>
				</Text>
			)}
			{proposal ? (
				<>
					<Text size="lg">
						<Trans>Suggested story</Trans>
					</Text>
					<Text size="sm" c="dimmed">
						<Trans>
							These steps use the current selection. You can edit each one after
							adding it.
						</Trans>
					</Text>
					{proposal.map((s, i) => (
						<div key={s.chapter.id} className={classes.proposed}>
							<Text size="xs" c="dimmed">
								{String(i + 1).padStart(2, "0")}
							</Text>
							<Stack gap={4}>
								<Text>{s.chapter.title}</Text>
								<Text size="sm" c="dimmed" lineClamp={4}>
									{stepLabel(steps[i])}
								</Text>
							</Stack>
						</div>
					))}
					{used + steps.length > CHAPTER_MAX && (
						<Text size="sm">
							<Trans>
								This rehearsal is full. Remove a step to add another.
							</Trans>
						</Text>
					)}
					<Group gap="xs">
						<Button
							size="sm"
							disabled={
								!steps.length ||
								used + steps.length > CHAPTER_MAX ||
								steps.some((s) => !s)
							}
							onClick={() => accept(proposal)}
						>
							<Trans>Add steps to story</Trans>
						</Button>
						<Button size="sm" color="gray" variant="subtle" onClick={dismiss}>
							<Trans>Discard</Trans>
						</Button>
					</Group>
				</>
			) : (
				<>
					<Text size="lg">
						<Trans>What would you like to explore?</Trans>
					</Text>
					<div>
						{(
							[
								["people", GridFourIcon, t`How are stakeholders connected?`],
								["timeline", ClockIcon, t`What came up over time?`],
								["objections", HandPalmIcon, t`Which objections were raised?`],
								["draft", ArticleIcon, t`Suggest a sequence`],
							] as const
						).map(([id, I, label]) => (
							<UnstyledButton
								className={classes.prompt}
								key={id}
								onClick={() => open(id)}
								disabled={id === "draft" && !snapshot.points.length}
							>
								<I size={18} aria-hidden />
								<Text component="span" size="sm">
									{label}
								</Text>
								<ArrowRightIcon size={16} aria-hidden />
							</UnstyledButton>
						))}
						<Divider />
					</div>
				</>
			)}
		</Stack>
	);
}
