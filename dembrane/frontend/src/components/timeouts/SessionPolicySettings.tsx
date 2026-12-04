import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Select, Skeleton, Stack, Text } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Section } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { sessionStateKey } from "@/lib/sessionTimeout";
import { sessionDuration } from "./sessionDuration";
import {
	type SessionPolicy,
	savePolicy,
	sessionPolicyKey,
	useSessionPolicy,
} from "./useSessionPolicy";

export const IDLE_CHOICES = [5, 15, 30, 60, 120, 240, 480, 1440];
export const ABSOLUTE_CHOICES = [60, 240, 480, 720, 1440, 4320, 10080];
const OFF = "off";

const LimitSelect = ({
	label,
	value,
	choices,
	onChange,
	testId,
}: {
	label: string;
	value: number | null;
	choices: number[];
	onChange: (value: number | null) => void;
	testId: string;
}) => {
	// A length set some other way than from this list stays selectable.
	const all =
		value === null || choices.includes(value)
			? choices
			: [...choices, value].sort((a, b) => a - b);
	return (
		<Select
			label={label}
			allowDeselect={false}
			value={value === null ? OFF : String(value)}
			data={[
				{ label: t`Off`, value: OFF },
				...all.map((m) => ({ label: sessionDuration(m), value: String(m) })),
			]}
			onChange={(next) =>
				onChange(next === null || next === OFF ? null : Number(next))
			}
			w={280}
			maw="100%"
			data-testid={testId}
		/>
	);
};

const PolicyForm = ({
	orgId,
	saved,
}: {
	orgId: string;
	saved: SessionPolicy;
}) => {
	const queryClient = useQueryClient();
	// Null until the person changes something, so the form follows what is saved.
	const [draft, setDraft] = useState<SessionPolicy | null>(null);
	const value = draft ?? saved;
	const changed =
		value.idle_minutes !== saved.idle_minutes ||
		value.absolute_minutes !== saved.absolute_minutes;

	const mutation = useMutation({
		// Shown next to the button.
		meta: { errorToast: false },
		mutationFn: (policy: SessionPolicy) => savePolicy(orgId, policy),
		onSuccess: (policy) => {
			queryClient.setQueryData(sessionPolicyKey(orgId), policy);
			setDraft(null);
			// The admin's own limits may have changed with these.
			void queryClient.invalidateQueries({ queryKey: sessionStateKey });
		},
	});

	const change = (patch: Partial<SessionPolicy>) => {
		mutation.reset();
		setDraft({ ...value, ...patch });
	};

	return (
		<Stack gap="md" align="flex-start">
			<Group gap="md var(--mantine-spacing-lg)" align="flex-end">
				<LimitSelect
					label={t`Sign out after inactivity`}
					value={value.idle_minutes}
					choices={IDLE_CHOICES}
					onChange={(idle_minutes) => change({ idle_minutes })}
					testId="session-policy-idle"
				/>
				<LimitSelect
					label={t`Longest time signed in`}
					value={value.absolute_minutes}
					choices={ABSOLUTE_CHOICES}
					onChange={(absolute_minutes) => change({ absolute_minutes })}
					testId="session-policy-absolute"
				/>
			</Group>
			{changed && (
				<Text size="sm">
					<Trans>
						Anyone already past a new limit is signed out at once, including
						you.
					</Trans>
				</Text>
			)}
			<Group gap="sm">
				<Button
					variant="filled"
					disabled={!changed}
					loading={mutation.isPending}
					onClick={() => mutation.mutate(value)}
					data-testid="session-policy-save"
				>
					<Trans>Save</Trans>
				</Button>
				{mutation.isSuccess && !changed && (
					<Text size="sm" role="status">
						<Trans>Saved</Trans>
					</Text>
				)}
			</Group>
			{mutation.error && <ErrorNotice error={mutation.error} />}
		</Stack>
	);
};

/** Security and privacy > Sign-in: the organisation's time-outs. */
export const SessionPolicySettings = ({ orgId }: { orgId: string }) => {
	const { data, error, isLoading } = useSessionPolicy(orgId);

	return (
		<Section
			title={<Trans>Time-outs</Trans>}
			description={
				<Trans>
					Applies to everyone in this organisation and its workspaces, also when
					they work in another organisation. The strictest limit applies.
				</Trans>
			}
			data-testid="session-policy-card"
		>
			{isLoading && <Skeleton height={120} />}
			{error && <ErrorNotice error={error} />}
			{data && <PolicyForm key={orgId} orgId={orgId} saved={data} />}
		</Section>
	);
};
