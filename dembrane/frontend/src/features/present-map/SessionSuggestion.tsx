import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader, Stack, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { I18nLink } from "@/components/common/i18nLink";
import { useProjectById } from "@/components/project/hooks";
import { ProjectHostGuideLink } from "@/components/project/ProjectHostGuideLink";
import { ENABLE_MONITOR } from "@/config";
import type { MonitorSummary } from "@/hooks/useConversationMonitor";
import { bff } from "@/lib/bff";
import { hostGuideText } from "@/routes/project/HostGuidePage";

type SuggestionProps = {
	projectId: string;
	workspaceId: string;
	preserveDraft: boolean;
	onDraft?: (text: string) => void;
};

// A single snapshot on request. No stream, polling, transcript or chat request.
export default function SessionSuggestion({
	projectId,
	workspaceId,
	preserveDraft,
	onDraft,
}: SuggestionProps) {
	const project = useProjectById({
		projectId,
		query: {
			fields: [
				"id",
				"language",
				"host_guide",
				"default_conversation_ask_for_participant_name",
			],
		},
	});
	const status = useQuery({
		enabled: ENABLE_MONITOR,
		gcTime: 0,
		queryFn: ({ signal }) =>
			bff.get<{ summary: MonitorSummary | null }>(
				"/conversations/monitor/summary",
				{ project_id: projectId },
				{ cache: "no-store", signal },
			),
		queryKey: ["project", projectId, "session-help"],
		refetchOnReconnect: false,
		refetchOnWindowFocus: false,
		retry: false,
	});
	const summary = status.isSuccess ? status.data.summary : null;
	const loading = status.isLoading || (!summary?.total && project.isLoading);
	const firstStep = project.isSuccess ? guideStep(project.data) : null;

	return (
		<Stack gap="xs">
			{loading ? (
				<Loader size="sm" />
			) : (
				<>
					<Text c="dimmed" size="sm">
						{summary?.total ? (
							<Trans>Based on the latest Monitor counts</Trans>
						) : firstStep ? (
							<Trans>From your Host guide</Trans>
						) : (
							<Trans>Session tip</Trans>
						)}
					</Text>
					<Text>{sessionTip(summary, firstStep)}</Text>
				</>
			)}
			<Group gap="xs">
				<ProjectHostGuideLink projectId={projectId} newTab={preserveDraft} />
				{summary && (
					<Button
						component={I18nLink}
						to={`/w/${workspaceId}/projects/${projectId}/monitor`}
						target={preserveDraft ? "_blank" : undefined}
						rel={preserveDraft ? "noopener noreferrer" : undefined}
						size="sm"
						variant="subtle"
					>
						<Trans>Open Monitor</Trans>
					</Button>
				)}
				{onDraft && !preserveDraft && (
					<Button
						size="sm"
						variant="outline"
						onClick={() =>
							onDraft(
								t`What is one question I could ask the room to bring out a point we might have missed? Use the available conversations and explain why.`,
							)
						}
					>
						<Trans>Draft a follow-up in Ask</Trans>
					</Button>
				)}
			</Group>
		</Stack>
	);
}

function guideStep(project: Parameters<typeof hostGuideText>[0]) {
	try {
		return (
			hostGuideText(project).steps.find((step) => step.trim().length > 0) ??
			null
		);
	} catch {
		// An older saved guide can contain steps this editor no longer recognises.
		return null;
	}
}

function sessionTip(summary: MonitorSummary | null, firstStep: string | null) {
	if (summary?.not_receiving || summary?.offline)
		return t`Monitor shows a possible interruption. Check which devices need help before moving on.`;
	if (summary?.with_errors)
		return t`Some recordings show errors. Open Monitor to check which ones need attention.`;
	if (summary?.live)
		return t`Give everyone a moment to think, then invite someone who hasn’t spoken yet to add a different view.`;
	if (summary?.pending_transcription || summary?.transcribing)
		return t`Some recordings are still being transcribed. Ask the room what should be kept while you wait.`;
	if (summary?.finished)
		return t`Before closing, ask which part of the conversation people most want others to understand.`;
	return (
		firstStep ||
		t`Before you begin, check that everyone knows what will be recorded and who can see it.`
	);
}
