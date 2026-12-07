import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Badge, Button, Group, Text } from "@mantine/core";
import { useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { formatDay, formatTimestamp } from "@/lib/formatDate";
import { CopyField } from "../CopyField";
import { type SignInState, useSaveConnection } from "../useSignIn";
import { AppFields } from "./AppFields";
import classes from "./Setup.module.css";
import { Step } from "./Step";
import { useMakeLink, useRevokeLink } from "./useSetup";

/** Step 2: the app registration, through a setup link or entered here. */
export const AppStep = ({
	orgId,
	state,
	editing,
	onEdit,
}: {
	orgId: string;
	state: SignInState;
	/** The form is open: asked for here, or from the test step's way back. */
	editing: boolean;
	onEdit: (open: boolean) => void;
}) => {
	const { connection, setup } = state;
	const make = useMakeLink(orgId);
	const revoke = useRevokeLink(orgId);
	const save = useSaveConnection(orgId);
	// Kept only in this page's memory: the server cannot show it again.
	const [url, setUrl] = useState<string | null>(null);
	const props = {
		number: 2,
		title: <Trans>App in Microsoft Entra</Trans>,
		who: <Trans>Your Microsoft Entra admin</Trans>,
	};

	if (!setup)
		return (
			<Step {...props} state="todo" collapsed>
				<Text size="sm" c="dimmed">
					<Trans>First add your email domain.</Trans>
				</Text>
			</Step>
		);

	const link = setup.link;
	const open = link?.state === "open";
	const lead = (
		<Text size="sm">
			<Trans>Your Microsoft Entra admin registers an app for dembrane.</Trans>
		</Text>
	);
	const waiting = (
		<Badge color="gray">
			<Trans>Waiting for Entra admin</Trans>
		</Badge>
	);
	const makeLink = () =>
		make.mutate(undefined, {
			onSuccess: (made) => {
				setUrl(made.link_url);
				onEdit(false);
			},
		});
	const revokeLink = () =>
		revoke.mutate(undefined, { onSuccess: () => setUrl(null) });
	const failed = make.error ?? revoke.error;
	const error = failed ? <ErrorNotice error={failed} /> : null;
	const self = (
		<Button variant="subtle" onClick={() => onEdit(true)}>
			<Trans>Enter the details yourself</Trans>
		</Button>
	);
	const revokeButton = (
		<Button variant="subtle" loading={revoke.isPending} onClick={revokeLink}>
			<Trans>Revoke link</Trans>
		</Button>
	);

	if (editing)
		return (
			<Step {...props} state="current">
				<div className={classes.stack}>
					{lead}
					<Group gap="sm">
						<Button loading={make.isPending} onClick={makeLink}>
							<Trans>Make setup link</Trans>
						</Button>
					</Group>
					{error}
				</div>
				<div className={classes.divider} />
				<AppFields
					initialClient={connection?.client_id}
					before={
						<CopyField
							label={t`Redirect URI (add it as a Web platform)`}
							value={state.redirect_uri}
						/>
					}
					expiryHint={
						<Trans>We remind owners and admins 30 days before.</Trans>
					}
					wrongTenant={(tenant) => (
						<Trans>
							This app is not in tenant {tenant}. Register it there, or change
							the tenant in step 1.
						</Trans>
					)}
					error={save.error}
					saving={save.isPending}
					onChange={() => save.reset()}
					onSave={(app) =>
						save.mutate(
							{ ...app, tenant_id: setup.tenant_id },
							{
								onSuccess: () => {
									setUrl(null);
									onEdit(false);
								},
							},
						)
					}
					// A way back to the saved details; before any, the link above is the other way.
					onCancel={
						connection
							? () => {
									save.reset();
									onEdit(false);
								}
							: undefined
					}
				/>
			</Step>
		);

	if (open && url && link) {
		const date = formatTimestamp(link.expires_at, "short");
		return (
			<Step {...props} state="current" tag={waiting}>
				<div className={classes.stack}>
					{lead}
					<CopyField label={t`Setup link`} value={url} />
					<div>
						<Text size="sm">
							<Trans>Copy it now. It is not shown again.</Trans>
						</Text>
						<Text size="sm" c="dimmed">
							<Trans>Expires {date}</Trans>
						</Text>
					</div>
					<Group gap="sm">
						<div className={classes.flushStart}>{revokeButton}</div>
						{self}
					</Group>
					{error}
				</div>
			</Step>
		);
	}

	if (open && link) {
		const name = link.made_by ?? "";
		const date = formatDay(link.made_at);
		const until = formatDay(link.expires_at);
		return (
			<Step {...props} state="wait" collapsed tag={waiting}>
				<Text size="sm">
					<Trans>
						Setup link made by {name} on {date}, expires {until}.
					</Trans>
				</Text>
				<Group gap="sm">
					<div className={classes.flushStart}>{revokeButton}</div>
					{self}
				</Group>
				{error}
			</Step>
		);
	}

	if (connection) {
		const last4 = connection.secret_last4;
		const date = connection.secret_expires_on
			? formatDay(connection.secret_expires_on)
			: null;
		const used = connection.entered_by_link_at
			? formatDay(connection.entered_by_link_at)
			: null;
		return (
			<Step
				{...props}
				state="done"
				collapsed
				tag={
					<Badge color="gray">
						<Trans>Saved</Trans>
					</Badge>
				}
			>
				{last4 && date && (
					<Text size="sm">
						<Trans>
							Client secret ends in {last4}, expires {date}
						</Trans>
					</Text>
				)}
				{used && (
					<Text size="sm" c="dimmed">
						<Trans>Entered through the setup link on {used}</Trans>
					</Text>
				)}
				<Group gap="sm">
					<Button
						className={classes.flushStart}
						variant="subtle"
						onClick={() => onEdit(true)}
					>
						<Trans>Change</Trans>
					</Button>
				</Group>
			</Step>
		);
	}

	const expired = link?.state === "expired" ? formatDay(link.expires_at) : null;

	return (
		<Step {...props} state="current">
			<div className={classes.stack}>
				{lead}
				{expired ? (
					<Alert color="gray">
						<Trans>The setup link expired on {expired}.</Trans>
					</Alert>
				) : (
					<Text size="sm" c="dimmed">
						<Trans>
							A setup link lets them enter its details without a dembrane
							account. It works once, for 7 days.
						</Trans>
					</Text>
				)}
				<Group gap="sm">
					<Button variant="filled" loading={make.isPending} onClick={makeLink}>
						{expired ? (
							<Trans>Make a new link</Trans>
						) : (
							<Trans>Make setup link</Trans>
						)}
					</Button>
					{link?.state === "revoked" && (
						<Text size="sm" c="dimmed" role="status">
							<Trans>Setup link revoked.</Trans>
						</Text>
					)}
				</Group>
				{error}
			</div>
			<Group gap="sm">
				<div className={classes.flushStart}>{self}</div>
			</Group>
		</Step>
	);
};
