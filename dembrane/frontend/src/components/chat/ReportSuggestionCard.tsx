import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text } from "@mantine/core";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { useLocation, useParams } from "react-router";
import { SuggestionCardFrame } from "@/components/common/SuggestionCardFrame";
import { useProjectAsk } from "@/features/ask/ProjectAsk";
import type { ReportProposal } from "@/features/ask/reportProposal";
import { projectHref } from "@/features/present-map/paths";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";

export function ReportSuggestionCard({
	proposal,
	projectId,
}: {
	proposal: ReportProposal;
	projectId: string;
}) {
	const ask = useProjectAsk();
	const { workspaceId } = useParams();
	const { pathname } = useLocation();
	const navigate = useI18nNavigate();
	if (!ask.enabled || !workspaceId || proposal.projectId !== projectId)
		return null;
	const path = `${projectHref(projectId, workspaceId)}/present/map`;
	return (
		<SuggestionCardFrame compact tight testId="agentic-report-suggestion">
			<Stack gap="xs" align="start">
				<Text size="sm" c="dimmed">
					<Trans>Suggested views</Trans>
				</Text>
				{proposal.steps.map((step, i) => (
					<Text dir="auto" key={step.stepId} size="sm">
						{i + 1}. {step.title}
					</Text>
				))}
				<Button
					size="xs"
					rightSection={<ArrowRightIcon size={16} aria-hidden />}
					onClick={() => {
						ask.review(proposal);
						if (!pathname.endsWith(path)) navigate(path);
					}}
				>
					<Trans>Review views on the Map</Trans>
				</Button>
			</Stack>
		</SuggestionCardFrame>
	);
}
