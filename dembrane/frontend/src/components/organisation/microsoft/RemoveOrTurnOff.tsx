import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Skeleton, Text } from "@mantine/core";
import type { ReactNode } from "react";
import { useState } from "react";
import { Section, sectionClasses } from "@/components/common/SectionLayout";
import { RiskyDialog } from "@/components/risky/RiskyDialog";
import { useRisky } from "@/components/risky/useRisky";
import classes from "./RemoveOrTurnOff.module.css";
import {
	type SignInImpact,
	useImpactNow,
	useRemoveConnection,
	useRemoveDomain,
	useSetEnforcement,
	useSignInQuery,
} from "./useSignIn";

type Action = "stop" | "backup" | "domain" | "connection";

const Row = ({
	name,
	note,
	label,
	onClick,
}: {
	name: ReactNode;
	note?: ReactNode;
	label: ReactNode;
	onClick: () => void;
}) => (
	<div className={classes.row}>
		<div>
			<Text size="sm">{name}</Text>
			{note && (
				<Text size="sm" c="dimmed">
					{note}
				</Text>
			)}
		</div>
		<Button variant="subtle" color="red" px="xs" onClick={onClick}>
			{label}
		</Button>
	</div>
);

/** What the dialog says for each action, once the counts are in. */
function words(action: Action, domain: string, impact?: SignInImpact) {
	const accounts = impact?.accounts;
	const owners = impact?.owners_with_backup;
	const removingName = domain;
	switch (action) {
		case "stop":
			return {
				body: (
					<Text size="sm">
						<Trans>
							{accounts} accounts on your domains can use their password or an
							emailed code again. Microsoft sign-in keeps working.
						</Trans>
					</Text>
				),
				confirm: <Trans>Stop requiring Microsoft</Trans>,
				title: t`Stop requiring Microsoft sign-in?`,
			};
		case "backup":
			return {
				body: (
					<>
						<Text size="sm">
							<Trans>{owners} owners can no longer use their password.</Trans>
						</Text>
						<Text size="sm">
							<Trans>
								If the Microsoft setup stops working, nobody on your domains can
								log in until dembrane support turns the requirement off.
							</Trans>
						</Text>
					</>
				),
				confirm: <Trans>Remove backup</Trans>,
				title: t`Remove the owners' backup?`,
			};
		case "domain":
			return {
				body: (
					<Text size="sm">
						<Trans>
							{accounts} accounts on this domain log in with their password
							again. Without any verified domain the requirement turns off.
						</Trans>
					</Text>
				),
				confirm: <Trans>Remove</Trans>,
				title: t`Remove ${removingName}?`,
			};
		case "connection":
			return {
				body: (
					<Text size="sm">
						<Trans>
							{accounts} accounts can no longer log in with Microsoft until you
							set it up again. The requirement turns off and each domain needs
							verifying again.
						</Trans>
					</Text>
				),
				confirm: <Trans>Remove connection</Trans>,
				title: t`Remove the Microsoft connection?`,
			};
	}
}

/**
 * The last section of Sign-in: everything that takes the setup's protection or the setup
 * itself away, apart from the everyday controls and each behind the same guard.
 */
export const RemoveOrTurnOff = ({ orgId }: { orgId: string }) => {
	const state = useSignInQuery(orgId).data;
	const risky = useRisky(`sign-in:${orgId}`);
	const action = (risky.risk?.action ?? null) as Action | null;
	const impact = useImpactNow(orgId, action !== null);
	const set = useSetEnforcement(orgId);
	const removeDomain = useRemoveDomain(orgId);
	const removeConnection = useRemoveConnection(orgId);
	// What just happened, said where it was asked for.
	const [done, setDone] = useState<"stopped" | "removed" | null>(null);

	const connection = state?.connection ?? null;
	const word = connection ? (state?.confirm_word ?? null) : null;
	const verified = state?.domains.filter((d) => d.verified) ?? [];
	const last = verified.length === 1 ? verified[0] : null;
	const removed = done === "removed" && !connection;
	if (!word && !removed) return null;

	const ask = (next: Action) => {
		set.reset();
		removeDomain.reset();
		removeConnection.reset();
		setDone(null);
		risky.ask(next);
	};
	const confirm = (typed: string) => {
		const close = (said: typeof done) => ({
			onSuccess: () => {
				risky.close();
				setDone(said);
			},
		});
		if (action === "stop")
			set.mutate({ confirm: typed, enforced: false }, close("stopped"));
		else if (action === "backup")
			set.mutate({ confirm: typed, owners_keep_password: false }, close(null));
		else if (action === "domain" && last)
			removeDomain.mutate({ confirm: typed, id: last.id }, close(null));
		else if (action === "connection")
			removeConnection.mutate({ confirm: typed }, close("removed"));
	};
	// The domain is typed out for its own removal; the rest use the connection's.
	const typedWord = action === "domain" ? (last?.domain ?? null) : word;
	const said = action && words(action, typedWord ?? "", impact.data);

	return (
		<Section
			title={<Trans>Remove or turn off</Trans>}
			data-testid="sso-remove-or-turn-off"
		>
			{done === "stopped" && connection && !connection.enforced && (
				<Alert color="gray" data-testid="sso-stopped">
					<Trans>Microsoft sign-in is no longer required.</Trans>
				</Alert>
			)}
			{removed && (
				<Alert color="gray" data-testid="sso-removed">
					<Trans>
						Connection removed. People log in with their password or an emailed
						code.
					</Trans>
				</Alert>
			)}
			{word && connection && (
				<div className={sectionClasses.rows}>
					{connection.enforced && (
						<Row
							name={<Trans>Requirement</Trans>}
							label={<Trans>Stop requiring Microsoft</Trans>}
							onClick={() => ask("stop")}
						/>
					)}
					{connection.enforced && connection.owners_keep_password && (
						<Row
							name={<Trans>Owners' backup</Trans>}
							label={<Trans>Remove backup</Trans>}
							onClick={() => ask("backup")}
						/>
					)}
					{last && (
						<Row
							name={last.domain}
							note={<Trans>Last verified domain</Trans>}
							label={<Trans>Remove</Trans>}
							onClick={() => ask("domain")}
						/>
					)}
					<Row
						name={<Trans>Microsoft connection</Trans>}
						label={<Trans>Remove connection</Trans>}
						onClick={() => ask("connection")}
					/>
				</div>
			)}
			{said && word && (
				<RiskyDialog
					risky={risky}
					title={said.title}
					word={impact.data ? typedWord : null}
					confirmLabel={said.confirm}
					onConfirm={confirm}
					pending={
						set.isPending ||
						removeDomain.isPending ||
						removeConnection.isPending
					}
					error={
						impact.error ??
						set.error ??
						removeDomain.error ??
						removeConnection.error
					}
				>
					{impact.data ? said.body : <Skeleton height={40} />}
				</RiskyDialog>
			)}
		</Section>
	);
};
