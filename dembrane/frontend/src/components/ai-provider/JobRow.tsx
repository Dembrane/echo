import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Group, Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";
import {
	type AiJob,
	type AiProvider,
	jobDescription,
	jobName,
	joinList,
	providerName,
} from "./hooks";
import { ProviderIdentity } from "./ProviderIdentity";

/**
 * One job as a row: what it decides, the provider doing it now, what that costs, and the one
 * thing a person can do about it. The account page, the project's settings and the staff
 * account card all draw it, so a provider reads the same everywhere.
 */
export const JobRow = ({
	job,
	provider,
	models,
	explainer,
	action,
	children,
	"data-testid": testId,
}: {
	job: AiJob;
	provider: AiProvider;
	models?: readonly string[] | undefined;
	/** A place beside the job's name for the explainer animation. */
	explainer?: ReactNode;
	action?: ReactNode;
	/** The cost block and any note under it. */
	children?: ReactNode;
	"data-testid"?: string;
}) => (
	<Stack
		gap="md"
		p="md"
		data-testid={testId}
		style={{ border: "var(--app-stroke) solid var(--app-quiet)" }}
	>
		<Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
			<Stack gap="xs" style={{ flex: "1 1 220px", minWidth: 0 }}>
				<Group gap="xs" align="center">
					<Title order={5}>{jobName(job)}</Title>
					{explainer}
				</Group>
				<Text size="sm" c="dimmed">
					{jobDescription(job)}
				</Text>
			</Stack>
			{action}
		</Group>
		<ProviderIdentity provider={provider} models={models} inUse />
		{children}
	</Stack>
);

/** The providers a job may use besides the one it uses now. */
export const AlsoEnabled = ({
	providers,
}: {
	providers: readonly AiProvider[];
}) => {
	const { i18n } = useLingui();
	if (!providers.length) return null;
	const names = joinList(providers.map(providerName), i18n.locale);
	return (
		<Text size="sm" data-testid="also-enabled">
			<Trans>Also enabled: {names}. Each project chooses under Advanced.</Trans>
		</Text>
	);
};
