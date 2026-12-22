import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Badge, Button, Group, Stack, Text } from "@mantine/core";
import { CheckIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useParams } from "react-router";
import { SuggestionCardFrame } from "@/components/common/SuggestionCardFrame";
import { toast } from "@/components/common/Toaster";
import {
	useProjectGoal,
	useSaveProjectGoalMutation,
} from "@/components/goal/hooks";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useWorkspace } from "@/hooks/useWorkspace";
import { maySee } from "@/lib/roles";
import { testId } from "@/lib/testUtils";

export type GoalSuggestion = {
	projectId: string;
	content: string;
};

export const GoalSuggestionCard = ({
	suggestion,
	chatId,
	onApplied,
}: {
	suggestion: GoalSuggestion;
	chatId?: string;
	onApplied?: () => void | Promise<void>;
}) => {
	const { workspace } = useWorkspace();
	// Applying changes the project.
	const canApply = maySee(workspace, "project:update");
	const { workspaceId } = useParams<{ workspaceId: string }>();
	const navigate = useI18nNavigate();
	const goalQuery = useProjectGoal(suggestion.projectId);
	const saveGoalMutation = useSaveProjectGoalMutation(suggestion.projectId);
	const [dismissed, setDismissed] = useState(false);
	const [appliedLocally, setAppliedLocally] = useState(false);
	const normalizedSuggestion = suggestion.content.trim();
	const applied = useMemo(
		() =>
			appliedLocally ||
			(goalQuery.data?.current?.content ?? "").trim() === normalizedSuggestion,
		[appliedLocally, goalQuery.data?.current?.content, normalizedSuggestion],
	);

	const handleApply = async () => {
		if (!normalizedSuggestion) {
			toast.error(t`Add goal text before applying.`);
			return;
		}
		try {
			// A goal applied from the assistant's proposal keeps its
			// interview provenance (and the chat it came from).
			await saveGoalMutation.mutateAsync({
				chat_id: chatId,
				content: normalizedSuggestion,
				set_by: "interview",
			});
			setAppliedLocally(true);
			await onApplied?.();
		} catch {
			// The mutation surfaces its own error toast.
		}
	};

	if (applied) {
		return (
			<SuggestionCardFrame
				compact
				tight
				testId="agentic-goal-suggestion-applied"
			>
				<Group gap="xs" wrap="nowrap">
					<CheckIcon
						size={16}
						className="shrink-0"
						style={{ color: "var(--app-action)" }}
					/>
					<Text size="sm">
						<Trans>Saved as this project's goal.</Trans>
					</Text>
					{workspaceId ? (
						<Button
							variant="subtle"
							size="compact-xs"
							onClick={() =>
								navigate(
									`/w/${workspaceId}/projects/${suggestion.projectId}/brief`,
								)
							}
							{...testId("agentic-goal-suggestion-view")}
						>
							<Trans>View</Trans>
						</Button>
					) : null}
				</Group>
			</SuggestionCardFrame>
		);
	}

	return (
		<SuggestionCardFrame testId="agentic-goal-suggestion">
			<Stack gap="sm">
				<Group justify="space-between" wrap="nowrap">
					<Text size="sm">
						<Trans>Suggested project goal</Trans>
					</Text>
					{dismissed ? (
						<Badge size="xs">
							<Trans>Dismissed</Trans>
						</Badge>
					) : null}
				</Group>

				{!dismissed ? (
					<Text size="sm" fs="italic" style={{ whiteSpace: "pre-wrap" }}>
						"{normalizedSuggestion}"
					</Text>
				) : null}

				<Group justify="flex-start" gap="sm">
					{!dismissed && canApply ? (
						<Button
							variant="filled"
							size="xs"
							loading={saveGoalMutation.isPending}
							onClick={() => void handleApply()}
							{...testId("goal-proposal-apply-button")}
						>
							<Trans>Apply</Trans>
						</Button>
					) : null}
					{!dismissed ? (
						<Button
							data-testid="goal-suggestion-card-dismiss-button"
							variant="subtle"
							color="gray"
							size="xs"
							onClick={() => setDismissed(true)}
						>
							<Trans>Dismiss</Trans>
						</Button>
					) : (
						<Button
							data-testid="goal-suggestion-card-review-again-button"
							variant="subtle"
							color="gray"
							size="xs"
							onClick={() => setDismissed(false)}
						>
							<Trans>Review again</Trans>
						</Button>
					)}
				</Group>
			</Stack>
		</SuggestionCardFrame>
	);
};
