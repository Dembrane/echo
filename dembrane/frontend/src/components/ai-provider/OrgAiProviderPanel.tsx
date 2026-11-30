import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Skeleton, Stack, Text, Title } from "@mantine/core";
import { CheckIcon } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { FetchErrorPanel } from "@/components/common/FetchErrorPanel";
import { notifyError } from "@/components/error/notifyError";
import { useAccountsMutation } from "@/features/accounts/api/hooks";
import { ChangeLog } from "./ChangeLog";
import {
	type AiJob,
	type AiProvider,
	euros,
	jobName,
	providerName,
	providerShortName,
	useOrgAiProvidersQuery,
} from "./hooks";
import { JobCost } from "./JobCost";
import { AlsoEnabled, JobRow } from "./JobRow";
import { logEntries } from "./logEntries";

/** What the Request button writes to the account's ticket list. */
export const requestTicket = (provider: AiProvider, job: AiJob) => {
	const name = providerName(provider);
	const what = jobName(job);
	return {
		body: t`Please enable ${name} for ${what} on our account.`,
		subject: t`${name} for ${what}`,
	};
};

/**
 * Organisation settings > AI provider. Owners and admins read it; dembrane staff set it.
 * `explainers` leaves a place next to each job's title for the explainer animation.
 */
export const OrgAiProviderPanel = ({
	orgId,
	explainers,
}: {
	orgId: string;
	explainers?: Partial<Record<AiJob, ReactNode>>;
}) => {
	const { i18n } = useLingui();
	const { data, isLoading, error, refetch } = useOrgAiProvidersQuery(orgId);
	const ticket = useAccountsMutation("openTicket", { orgId });
	// What this visit has asked for, so a second click does not open a second ticket.
	const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
	const [asking, setAsking] = useState<string | null>(null);
	if (isLoading) return <Skeleton height={160} maw={880} />;
	if (error || !data)
		return (
			<FetchErrorPanel
				message={t`We couldn't load the AI provider.`}
				onRetry={() => void refetch()}
			/>
		);

	const request = (provider: AiProvider, job: AiJob) => {
		const key = `${job}:${provider}`;
		setAsking(key);
		ticket.mutate(
			{ body: requestTicket(provider, job) },
			{
				onError: (e) => void notifyError(e),
				onSettled: () => setAsking(null),
				onSuccess: () => setAsked((s) => new Set(s).add(key)),
			},
		);
	};
	const google = euros(data.month.spent.google, i18n.locale);
	const entries = logEntries(data.history, data);
	const showMonth =
		data.month.spent.google > 0 ||
		data.jobs.some((job) => data.enabled[job].includes("google"));

	return (
		<Stack gap="xl" maw={880} data-testid="org-ai-provider">
			<Title order={4}>
				<Trans>AI provider</Trans>
			</Title>
			<Stack gap="md">
				{data.jobs.map((job) => {
					const used = data.defaults[job];
					const missing = data.available.filter(
						(p) =>
							data.serves[p].includes(job) && !data.enabled[job].includes(p),
					);
					return (
						<JobRow
							key={job}
							job={job}
							provider={used}
							models={data.models?.[used]?.[job]}
							explainer={explainers?.[job]}
							data-testid={`org-job-${job}`}
							action={
								missing.length > 0 && (
									<Group gap="xs">
										{missing.map((p) => {
											const key = `${job}:${p}`;
											const sent = asked.has(key);
											const name = providerShortName(p);
											return (
												<Button
													key={p}
													variant="default"
													size="xs"
													onClick={() => request(p, job)}
													loading={asking === key}
													disabled={sent}
													leftSection={
														sent ? <CheckIcon size={16} /> : undefined
													}
													data-testid={`request-${job}-${p}`}
												>
													{sent ? (
														<Trans>Request sent</Trans>
													) : (
														<Trans>Request {name}</Trans>
													)}
												</Button>
											);
										})}
									</Group>
								)
							}
						>
							<JobCost
								cost={data.cost}
								job={job}
								provider={used}
								whose="account"
							/>
							<AlsoEnabled
								providers={data.enabled[job].filter((p) => p !== used)}
							/>
						</JobRow>
					);
				})}
				{showMonth && (
					<Text size="sm" c="dimmed" data-testid="ai-provider-month">
						<Trans>Google this month: {google}</Trans>
					</Text>
				)}
			</Stack>
			{entries.length > 0 && (
				<ChangeLog entries={entries} who={() => "dembrane"} />
			)}
		</Stack>
	);
};
