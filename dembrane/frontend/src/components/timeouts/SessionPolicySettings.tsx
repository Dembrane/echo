import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Select, Skeleton, Stack, Text } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Section } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { RiskyDialog } from "@/components/risky/RiskyDialog";
import { useRisky } from "@/components/risky/useRisky";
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
			w={{ base: "100%", sm: 280 }}
			data-testid={testId}
		/>
	);
};

/** Whether a limit that holds now would hold less: longer, or gone. */
const loosens = (saved: SessionPolicy, next: SessionPolicy) =>
	(["idle_minutes", "absolute_minutes"] as const).some((key) => {
		const was = saved[key];
		const to = next[key];
		return was !== null && (to === null || to > was);
	});

/** Whether a limit would hold more, which can sign someone out at once. */
const tightens = (saved: SessionPolicy, next: SessionPolicy) =>
	loosens(next, saved) ||
	(["idle_minutes", "absolute_minutes"] as const).some(
		(key) => saved[key] === null && next[key] !== null,
	);

/** The limits asked for, as they wait in the tab while the person logs in again. */
const asDraft = (policy: SessionPolicy): Record<string, string> => ({
	absolute: String(policy.absolute_minutes ?? OFF),
	idle: String(policy.idle_minutes ?? OFF),
});
const fromDraft = (draft: Record<string, string>): SessionPolicy => {
	const minutes = (text?: string) =>
		text === undefined || text === OFF ? null : Number(text);
	return {
		absolute_minutes: minutes(draft.absolute),
		idle_minutes: minutes(draft.idle),
	};
};

const PolicyForm = ({
	orgId,
	saved,
}: {
	orgId: string;
	saved: SessionPolicy;
}) => {
	const queryClient = useQueryClient();
	const risky = useRisky(`session-timeout:${orgId}`);
	// What the dialog is asking about, kept across logging in again.
	const asked = risky.risk?.draft ? fromDraft(risky.risk.draft) : null;
	// Null until the person changes something, so the form follows what is saved.
	const [draft, setDraft] = useState<SessionPolicy | null>(null);
	const value = draft ?? asked ?? saved;
	const changed =
		value.idle_minutes !== saved.idle_minutes ||
		value.absolute_minutes !== saved.absolute_minutes;

	const mutation = useMutation({
		// Shown next to the button.
		meta: { errorToast: false },
		mutationFn: ({
			policy,
			confirm,
		}: {
			policy: SessionPolicy;
			confirm?: string;
		}) => savePolicy(orgId, policy, confirm),
		onSuccess: (policy) => {
			risky.close();
			queryClient.setQueryData(sessionPolicyKey(orgId), {
				...saved,
				...policy,
			});
			setDraft(null);
			// The admin's own limits may have changed with these.
			void queryClient.invalidateQueries({ queryKey: sessionStateKey });
		},
	});

	const change = (patch: Partial<SessionPolicy>) => {
		mutation.reset();
		setDraft({ ...value, ...patch });
	};

	const submit = () => {
		mutation.reset();
		if (loosens(saved, value)) risky.ask("loosen", null, 1, asDraft(value));
		else mutation.mutate({ policy: value });
	};
	// Off altogether, or only some limit longer: the dialog says which.
	const off = asked?.idle_minutes === null && asked?.absolute_minutes === null;

	return (
		<Stack gap="md" align="flex-start">
			<Group gap="lg" align="flex-end">
				<LimitSelect
					label={t`Idle timeout`}
					value={value.idle_minutes}
					choices={IDLE_CHOICES}
					onChange={(idle_minutes) => change({ idle_minutes })}
					testId="session-policy-idle"
				/>
				<LimitSelect
					label={t`Maximum session length`}
					value={value.absolute_minutes}
					choices={ABSOLUTE_CHOICES}
					onChange={(absolute_minutes) => change({ absolute_minutes })}
					testId="session-policy-absolute"
				/>
			</Group>
			{changed && tightens(saved, value) && (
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
					onClick={submit}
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
			{mutation.error && !asked && <ErrorNotice error={mutation.error} />}
			{asked && (
				<RiskyDialog
					risky={risky}
					title={
						off
							? t`Turn off the session timeout?`
							: t`Lengthen the session timeout?`
					}
					word={saved.confirm_word ?? null}
					confirmLabel={<Trans>Save</Trans>}
					onConfirm={(confirm) => mutation.mutate({ confirm, policy: asked })}
					pending={mutation.isPending}
					error={mutation.error}
				>
					<Text size="sm">
						{off ? (
							<Trans>
								Everyone in this organisation and its workspaces stays logged in
								until they log out.
							</Trans>
						) : (
							<Trans>
								Everyone in this organisation and its workspaces stays logged in
								longer.
							</Trans>
						)}
					</Text>
				</RiskyDialog>
			)}
		</Stack>
	);
};

/** Security and privacy > Sign-in: the organisation's time-outs. */
export const SessionPolicySettings = ({ orgId }: { orgId: string }) => {
	const { data, error, isLoading } = useSessionPolicy(orgId);

	return (
		<Section
			title={<Trans>Session timeout</Trans>}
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
