import { Trans } from "@lingui/react/macro";
import { Paper, Stack, Text, Title } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { sessionDuration } from "@/lib/sessionDuration";
import { fetchSessionState, sessionStateKey } from "@/lib/sessionTimeout";

/** The time-outs that apply to the person, and whose rule it is. Nothing without any. */
export const SessionLimitsNote = () => {
	const { data } = useQuery({
		meta: { errorToast: false },
		queryFn: fetchSessionState,
		queryKey: sessionStateKey,
	});
	if (!data?.idle_minutes && !data?.absolute_minutes) return null;
	const idle = data.idle_minutes ? sessionDuration(data.idle_minutes) : null;
	const absolute = data.absolute_minutes
		? sessionDuration(data.absolute_minutes)
		: null;
	const orgName = data.strictest_org_name;

	return (
		<Paper
			withBorder
			p="lg"
			style={{ backgroundColor: "var(--app-background)" }}
			data-testid="session-limits"
		>
			<Stack gap={4}>
				<Title order={4}>
					<Trans>Time-outs</Trans>
				</Title>
				{idle && (
					<Text size="sm">
						<Trans>Signed out after {idle} without activity.</Trans>
					</Text>
				)}
				{absolute && (
					<Text size="sm">
						<Trans>Signed out {absolute} after logging in.</Trans>
					</Text>
				)}
				<Text size="sm" c="dimmed">
					{orgName ? (
						<Trans>Set by {orgName}.</Trans>
					) : (
						<Trans>
							Set by your organisations. The strictest limit applies.
						</Trans>
					)}
				</Text>
			</Stack>
		</Paper>
	);
};
