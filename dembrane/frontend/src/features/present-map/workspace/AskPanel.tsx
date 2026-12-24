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
import { stepLabel } from "../SavedViewsPanel";
import { resolveStep, type SavedView } from "../story";
import { arrangement, Totals } from "./Tools";
import classes from "./workspace.module.css";

export interface AskPanelProps {
	snapshot: PilotSnapshot;
	open: (action: "people" | "timeline" | "objections" | "draft") => void;
	proposal: SavedView[] | null;
	dismiss: () => void;
	accept: (steps: SavedView[]) => void;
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
			{proposal ? null : focus ? (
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
						<Trans>Suggested views</Trans>
					</Text>
					{steps.some((s) => !s) ? (
						<Text size="sm" role="status">
							<Trans>
								Some sources changed. Ask for new views before adding them.
							</Trans>
						</Text>
					) : (
						<Text size="sm" c="dimmed">
							<Trans>
								You can edit these views before saving. Nothing is published.
							</Trans>
						</Text>
					)}
					{proposal.map((s, i) => {
						const resolved = steps[i];
						const layout =
							resolved &&
							arrangement(resolved.view.layout, resolved.view.entity)[1];
						return (
							<div key={s.chapter.id} className={classes.proposed}>
								<Text size="xs" c="dimmed">
									{String(i + 1).padStart(2, "0")}
								</Text>
								<Stack gap={4}>
									{resolved && <Text dir="auto">{s.chapter.title}</Text>}
									{resolved && s.chapter.body && (
										<Text size="sm" dir="auto">
											{s.chapter.body}
										</Text>
									)}
									<Text size="sm" c="dimmed" lineClamp={4}>
										{layout && `${layout} · `}
										{stepLabel(steps[i])}
									</Text>
								</Stack>
							</div>
						);
					})}
					{used + steps.length > CHAPTER_MAX && (
						<Text size="sm">
							<Trans>Remove a view to add another.</Trans>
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
							<Trans>Add views</Trans>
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
								["draft", ArticleIcon, t`Suggest views`],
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
