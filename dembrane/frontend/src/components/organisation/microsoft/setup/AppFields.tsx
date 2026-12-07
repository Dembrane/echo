import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group, PasswordInput, TextInput } from "@mantine/core";
import { WarningIcon } from "@phosphor-icons/react";
import { type FormEvent, type ReactNode, useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { readApiError } from "@/lib/errors/read";
import classes from "./Setup.module.css";
import type { AppDetails } from "./useSetup";

/**
 * The app registration's three values and Save, on the setup page and on the page a setup
 * link opens. Save asks Microsoft, so what it refuses is said beside the value at fault.
 */
export const AppFields = ({
	initialClient = "",
	expiryHint,
	before,
	wrongTenant,
	error,
	saving,
	onSave,
	onChange,
	onCancel,
}: {
	initialClient?: string;
	expiryHint?: ReactNode;
	/** Above the first field: what to paste in Microsoft. */
	before?: ReactNode;
	/** What to say when the app is not in the tenant being set up. */
	wrongTenant: (tenant: string) => ReactNode;
	error: unknown;
	saving: boolean;
	onSave: (app: AppDetails) => void;
	/** A value changed, so what was refused may no longer be. */
	onChange: () => void;
	onCancel?: () => void;
}) => {
	const [client, setClient] = useState(initialClient);
	const [secret, setSecret] = useState("");
	const [expires, setExpires] = useState("");
	const problem = error ? readApiError(error) : null;
	const code = problem?.code;

	const underClient =
		code === "sso.client_id_invalid"
			? t`That is not a client ID. Copy the Application (client) ID from the app registration.`
			: null;
	const underSecret =
		code === "sso.secret_refused"
			? t`Microsoft refused this secret. Copy the secret's Value, not its Secret ID.`
			: code === "sso.secret_expired"
				? t`The client secret has expired. Add a new secret.`
				: null;
	const underExpiry =
		code === "sso.expiry_invalid" ? t`Enter a valid expiry date.` : null;
	const elsewhere =
		code === "sso.app_not_in_tenant"
			? String(problem?.params.tenant ?? "")
			: null;
	const said = underClient || underSecret || underExpiry || elsewhere !== null;

	const submit = (e: FormEvent) => {
		e.preventDefault();
		onSave({
			client_id: client.trim(),
			client_secret: secret.trim(),
			secret_expires_on: expires,
		});
	};
	const edit = (set: (value: string) => void) => (value: string) => {
		set(value);
		onChange();
	};

	return (
		<form
			onSubmit={submit}
			className={classes.stack}
			data-testid="sso-app-form"
		>
			{before}
			<TextInput
				label={t`Application (client) ID`}
				value={client}
				onChange={(e) => edit(setClient)(e.currentTarget.value)}
				error={underClient}
				required
				withAsterisk={false}
				autoComplete="off"
			/>
			<PasswordInput
				label={t`Client secret value`}
				value={secret}
				onChange={(e) => edit(setSecret)(e.currentTarget.value)}
				error={underSecret}
				required
				withAsterisk={false}
				autoComplete="new-password"
			/>
			<TextInput
				type="date"
				label={t`Secret expiry date`}
				description={expiryHint}
				value={expires}
				onChange={(e) => edit(setExpires)(e.currentTarget.value)}
				error={underExpiry}
				required
				withAsterisk={false}
			/>
			{elsewhere !== null && (
				<Alert
					color="red"
					icon={<WarningIcon size={20} />}
					data-testid="sso-wrong-tenant"
				>
					{wrongTenant(elsewhere)}
				</Alert>
			)}
			{Boolean(error) && !said && <ErrorNotice error={error} />}
			<Group gap="sm">
				<Button type="submit" variant="filled" loading={saving}>
					<Trans>Save</Trans>
				</Button>
				{onCancel && (
					<Button variant="subtle" color="gray" onClick={onCancel}>
						<Trans>Cancel</Trans>
					</Button>
				)}
			</Group>
		</form>
	);
};
