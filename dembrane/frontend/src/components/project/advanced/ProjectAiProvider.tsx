import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Divider, Stack } from "@mantine/core";
import { type ReactNode, useState } from "react";
import { ChooseProviderModal } from "@/components/ai-provider/ChooseProviderModal";
import {
	AI_JOBS,
	type AiJob,
	type AiProvider,
	jobName,
	type ProjectAiProviders,
	useProjectAiProviderQuery,
	useSetProjectAiProviderMutation,
} from "@/components/ai-provider/hooks";
import { JobCost } from "@/components/ai-provider/JobCost";
import { JobRow } from "@/components/ai-provider/JobRow";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { ProjectSettingsSection } from "../ProjectSettingsSection";

/** The jobs of a project that have a real choice: the account enabled more than one provider. */
export const choosableJobs = (data: ProjectAiProviders): AiJob[] =>
	AI_JOBS.filter((job) => data.jobs[job].options.length > 1);

/**
 * Which AI provider this project uses for each job. Shown to project admins once a job has
 * more than one provider enabled for the account; an account with one never sees it. A job
 * with a choice offers Change. `explainers` leaves a place next to each job's title.
 */
export const ProjectAiProvider = ({
	projectId,
	explainers,
}: {
	projectId: string;
	explainers?: Partial<Record<AiJob, ReactNode>>;
}) => {
	const { data } = useProjectAiProviderQuery(projectId);
	const save = useSetProjectAiProviderMutation(projectId);
	const [changing, setChanging] = useState<AiJob | null>(null);
	const [pending, setPending] = useState<{
		job: AiJob;
		provider: AiProvider;
	} | null>(null);
	if (!data || !data.can_change) return null;
	if (choosableJobs(data).length === 0) return null;

	// The account default is saved as no choice, so the project follows the account.
	const store = (job: AiJob, provider: AiProvider) =>
		save.mutate(
			{
				job,
				provider: provider === data.jobs[job].account_default ? null : provider,
			},
			{
				onSettled: () => setPending(null),
				onSuccess: () => setChanging(null),
			},
		);
	const choose = (job: AiJob, provider: AiProvider) => {
		// Google asks once; going back to Scaleway asks nothing.
		if (provider === "google") setPending({ job, provider });
		else store(job, provider);
	};
	const asking = pending ? jobName(pending.job) : "";

	return (
		<>
			<Divider />
			<ProjectSettingsSection
				title={<Trans>AI provider</Trans>}
				align="start"
				id="project-ai-provider-section"
			>
				<Stack gap="md" w="100%" maw={880}>
					{AI_JOBS.map((job) => {
						const choice = data.jobs[job];
						return (
							<JobRow
								key={job}
								job={job}
								provider={choice.effective}
								models={data.models?.[choice.effective]?.[job]}
								explainer={explainers?.[job]}
								data-testid={`project-job-${job}`}
								action={
									choice.options.length > 1 && (
										<Button
											variant="default"
											size="xs"
											onClick={() => setChanging(job)}
											data-testid={`change-${job}`}
										>
											<Trans>Change</Trans>
										</Button>
									)
								}
							>
								<JobCost
									cost={data.cost}
									job={job}
									provider={choice.effective}
									whose="project"
								/>
							</JobRow>
						);
					})}
				</Stack>
				{changing && (
					<ChooseProviderModal
						data={data}
						job={changing}
						saving={save.isPending}
						onSave={(provider) => choose(changing, provider)}
						onClose={() => setChanging(null)}
					/>
				)}
				<ConfirmModal
					opened={pending !== null}
					onClose={() => setPending(null)}
					title={t`Use Google Vertex AI for ${asking}?`}
					message={
						<Trans>{asking} in this project goes to Google in the EU.</Trans>
					}
					detail={
						pending && (
							<JobCost
								cost={data.cost}
								job={pending.job}
								provider={pending.provider}
								whose="project"
							/>
						)
					}
					confirmLabel={<Trans>Use Google</Trans>}
					loading={save.isPending}
					onConfirm={() => pending && store(pending.job, pending.provider)}
					data-testid="project-ai-provider-modal"
				/>
			</ProjectSettingsSection>
		</>
	);
};
