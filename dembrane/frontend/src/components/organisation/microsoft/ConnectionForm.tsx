import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	PasswordInput,
	Stack,
	TextInput,
} from "@mantine/core";
import { type FormEvent, useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { CopyField } from "./CopyField";
import { type SignInState, useSaveConnection } from "./useSignIn";

/** The app registration's three values, entered for the first time or changed. */
export const ConnectionForm = ({
	orgId,
	state,
	onDone,
	onCancel,
}: {
	orgId: string;
	state: SignInState;
	onDone: () => void;
	/** Only when there is a saved connection to go back to. */
	onCancel?: () => void;
}) => {
	const saved = state.connection;
	const [tenant, setTenant] = useState(saved?.tenant_id ?? "");
	const [client, setClient] = useState(saved?.client_id ?? "");
	const [secret, setSecret] = useState("");
	const [expires, setExpires] = useState(saved?.secret_expires_on ?? "");
	const save = useSaveConnection(orgId);

	const changed = (value: string, before: string) =>
		value.trim().toLowerCase() !== before;
	const newTenant = saved !== null && changed(tenant, saved.tenant_id);
	const needsSecret =
		saved === null || newTenant || changed(client, saved.client_id);
	// A new secret has its own end date: the old one says nothing about it.
	const newSecret = (value: string) => {
		if (saved && !secret && value && expires === saved.secret_expires_on)
			setExpires("");
		setSecret(value);
	};

	const submit = (e: FormEvent) => {
		e.preventDefault();
		save.mutate(
			{
				client_id: client.trim(),
				client_secret: secret.trim() || null,
				secret_expires_on: expires || null,
				tenant_id: tenant.trim(),
			},
			{ onSuccess: onDone },
		);
	};

	return (
		<form onSubmit={submit} data-testid="sso-connection-form">
			<Stack gap="md" maw={560}>
				<CopyField
					label={t`Redirect URI (add it as a Web platform)`}
					value={state.redirect_uri}
				/>
				<TextInput
					label={t`Directory (tenant) ID`}
					value={tenant}
					onChange={(e) => setTenant(e.currentTarget.value)}
					required
					autoComplete="off"
				/>
				<TextInput
					label={t`Application (client) ID`}
					value={client}
					onChange={(e) => setClient(e.currentTarget.value)}
					required
					autoComplete="off"
				/>
				<PasswordInput
					label={t`Client secret value`}
					description={
						needsSecret ? undefined : t`Leave empty to keep the saved secret.`
					}
					value={secret}
					onChange={(e) => newSecret(e.currentTarget.value)}
					required={needsSecret}
					autoComplete="new-password"
				/>
				<TextInput
					type="date"
					label={t`Secret expiry date`}
					description={t`We remind owners and admins 30 days before.`}
					value={expires}
					onChange={(e) => setExpires(e.currentTarget.value)}
				/>
				{newTenant && (
					<Alert color="yellow">
						<Trans>
							A new tenant ID turns the requirement off, and each domain needs
							verifying again with a new DNS record.
						</Trans>
					</Alert>
				)}
				{save.error && <ErrorNotice error={save.error} />}
				<Group gap="sm">
					<Button type="submit" variant="filled" loading={save.isPending}>
						<Trans>Save</Trans>
					</Button>
					{onCancel && (
						<Button variant="subtle" color="gray" onClick={onCancel}>
							<Trans>Cancel</Trans>
						</Button>
					)}
				</Group>
			</Stack>
		</form>
	);
};
