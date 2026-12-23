import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	PasswordInput,
	Skeleton,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { type FormEvent, useEffect, useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { RiskyDialog } from "@/components/risky/RiskyDialog";
import type { Risky } from "@/components/risky/useRisky";
import { CopyField } from "./CopyField";
import { type SignInState, useImpactNow, useSaveConnection } from "./useSignIn";

/**
 * A secret typed before leaving to log in again. Held in memory only, never in storage: it
 * survives a log in on these pages, and not a trip to Microsoft, after which it is pasted
 * again.
 */
let heldSecret = "";

/** The app registration's three values, entered for the first time or changed. */
export const ConnectionForm = ({
	orgId,
	state,
	risky,
	onDone,
	onCancel,
}: {
	orgId: string;
	state: SignInState;
	/** The guard on new app details while Microsoft is required. */
	risky: Risky;
	onDone: () => void;
	/** Only when there is a saved connection to go back to. */
	onCancel?: () => void;
}) => {
	const saved = state.connection;
	const left = risky.risk?.draft;
	const [tenant, setTenant] = useState(left?.tenant ?? saved?.tenant_id ?? "");
	const [client, setClient] = useState(left?.client ?? saved?.client_id ?? "");
	const [secret, setSecret] = useState(() => (left ? heldSecret : ""));
	const [expires, setExpires] = useState(
		left?.expires ?? saved?.secret_expires_on ?? "",
	);
	// Coming back, the dialog opens by itself only with all it would save still here.
	const [asking, setAsking] = useState(() => Boolean(left && heldSecret));
	useEffect(() => {
		heldSecret = "";
	}, []);
	const save = useSaveConnection(orgId);

	const changed = (value: string, before: string) =>
		value.trim().toLowerCase() !== before;
	const newTenant = saved !== null && changed(tenant, saved.tenant_id);
	const needsSecret =
		saved === null || newTenant || changed(client, saved.client_id);
	// A new tenant or client ends the requirement for everyone; a new secret does not.
	const guarded = Boolean(saved?.enforced) && needsSecret;
	const open = guarded && asking && risky.risk !== null;
	const impact = useImpactNow(orgId, open);
	// A new secret has its own end date: the old one says nothing about it.
	const newSecret = (value: string) => {
		if (saved && !secret && value && expires === saved.secret_expires_on)
			setExpires("");
		setSecret(value);
	};

	const send = (confirm?: string) =>
		save.mutate(
			{
				client_id: client.trim(),
				client_secret: secret.trim() || null,
				secret_expires_on: expires || null,
				tenant_id: tenant.trim(),
				...(confirm && { confirm }),
			},
			{
				onSuccess: () => {
					risky.close();
					onDone();
				},
			},
		);
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (!guarded) return send();
		save.reset();
		risky.ask("app", null, 1, { client, expires, tenant });
		setAsking(true);
	};

	const accounts = impact.data?.accounts ?? 0;
	const goes = newTenant
		? plural(accounts, {
				one: "Microsoft sign-in stops being required and each domain needs verifying again. # account on your domains can use their password or an emailed code again.",
				other:
					"Microsoft sign-in stops being required and each domain needs verifying again. # accounts on your domains can use their password or an emailed code again.",
			})
		: plural(accounts, {
				one: "Microsoft sign-in stops being required until you test the new app. # account on your domains can use their password or an emailed code until then.",
				other:
					"Microsoft sign-in stops being required until you test the new app. # accounts on your domains can use their password or an emailed code until then.",
			});

	return (
		<>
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
					{save.error && !open && <ErrorNotice error={save.error} />}
					<Group gap="sm">
						<Button type="submit" variant="filled" loading={save.isPending}>
							<Trans>Save</Trans>
						</Button>
						{onCancel && (
							<Button
								variant="subtle"
								color="gray"
								onClick={() => {
									risky.close();
									onCancel();
								}}
							>
								<Trans>Cancel</Trans>
							</Button>
						)}
					</Group>
				</Stack>
			</form>
			{/* Outside the form: the dialog's own submit would reach it otherwise. */}
			{open && (
				<RiskyDialog
					risky={{
						...risky,
						logInAgain: (email) => {
							heldSecret = secret;
							risky.logInAgain(email);
						},
					}}
					title={t`Save new app details?`}
					word={impact.data ? state.confirm_word : null}
					confirmLabel={<Trans>Save app details</Trans>}
					onConfirm={send}
					pending={save.isPending}
					error={impact.error ?? save.error}
				>
					{impact.data ? (
						<Text size="sm">{goes}</Text>
					) : (
						<Skeleton height={40} />
					)}
				</RiskyDialog>
			)}
		</>
	);
};
