import { Trans, useLingui } from "@lingui/react/macro";
import { Alert, Anchor, Skeleton, Stack, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { asSsoError } from "@/components/auth/microsoft/ssoErrors";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { microsoftSignInDocsUrl } from "@/config";
import { ConnectionForm } from "./ConnectionForm";
import { ConnectionSummary } from "./ConnectionSummary";
import { DomainList } from "./DomainList";
import { Enforcement } from "./Enforcement";
import { formatDay } from "./format";
import { BACK_PARAM, useSignInQuery } from "./useSignIn";

const FROM_MICROSOFT = ["sso_test", "sso_error", BACK_PARAM];

/**
 * What the page came back from Microsoft with, taken out of the address once read: a test's
 * result, or a return from a change that ended the admin's own session.
 */
function useReturn() {
	const [params, setParams] = useSearchParams();
	const [came] = useState(() => {
		const error = asSsoError(params.get("sso_error"));
		return {
			afterChange: params.has(BACK_PARAM),
			test:
				params.get("sso_test") === "ok"
					? { ok: true as const }
					: error
						? { error, ok: false as const }
						: null,
		};
	});
	useEffect(() => {
		if (!FROM_MICROSOFT.some((name) => params.has(name))) return;
		const rest = new URLSearchParams(params);
		for (const name of FROM_MICROSOFT) rest.delete(name);
		setParams(rest, { preventScrollReset: true, replace: true });
	}, [params, setParams]);
	return came;
}

/** Organisation settings > Sign-in and security: Microsoft Entra ID. */
export const SignInSettings = ({ orgId }: { orgId: string }) => {
	const { i18n } = useLingui();
	const query = useSignInQuery(orgId);
	const { afterChange, test: testResult } = useReturn();
	const [testError, setTestError] = useState(
		testResult?.ok === false ? testResult.error : null,
	);
	const [editing, setEditing] = useState(false);
	const [removed, setRemoved] = useState(false);
	const state = query.data;
	const connection = state?.connection ?? null;
	const expiresOn = connection?.secret_expires_on
		? formatDay(connection.secret_expires_on, i18n.locale)
		: "";

	return (
		<Stack gap="lg" data-testid="sso-card">
			<Stack gap="sm">
				<Title order={5}>
					<Trans>Microsoft sign-in</Trans>
				</Title>
				<Text size="sm">
					<Trans>
						Let people log in with their work account from Microsoft Entra ID.{" "}
						<Anchor
							href={microsoftSignInDocsUrl(i18n.locale)}
							target="_blank"
							rel="noreferrer"
							size="sm"
						>
							How to set it up
						</Anchor>
					</Trans>
				</Text>

				{query.isLoading && <Skeleton height={120} maw={560} />}
				{query.error && (
					<ErrorNotice error={query.error} onRetry={() => query.refetch()} />
				)}

				{testResult?.ok === true && (
					<Alert color="green" data-testid="sso-test-result">
						<Trans>The test sign-in worked.</Trans>
					</Alert>
				)}
				{connection?.secret_state === "expiring" && (
					<Alert color="yellow" data-testid="sso-secret-expiring">
						<Trans>
							The client secret expires on {expiresOn}. Add a new one before
							then.
						</Trans>
					</Alert>
				)}
				{connection?.secret_state === "expired" && (
					<Alert color="red" data-testid="sso-secret-expired">
						<Trans>
							The client secret has expired, so nobody can log in with
							Microsoft. Add a new one.
						</Trans>
					</Alert>
				)}
				{removed && !connection && (
					<Alert data-testid="sso-removed">
						<Trans>
							Connection removed. People log in with their password or an
							emailed code.
						</Trans>
					</Alert>
				)}

				{state &&
					(connection && !editing ? (
						<ConnectionSummary
							orgId={orgId}
							connection={connection}
							testError={testError}
							onEdit={() => setEditing(true)}
							onRemoved={() => setRemoved(true)}
						/>
					) : (
						<ConnectionForm
							// A removed connection starts from an empty form.
							key={connection ? "edit" : "new"}
							orgId={orgId}
							state={state}
							onDone={() => {
								// The last test says nothing about the details just saved.
								setTestError(null);
								setEditing(false);
								setRemoved(false);
							}}
							onCancel={connection ? () => setEditing(false) : undefined}
						/>
					))}
			</Stack>

			{state && connection && (
				<>
					<DomainList
						orgId={orgId}
						domains={state.domains}
						enforced={connection.enforced}
					/>
					<Enforcement orgId={orgId} state={state} reveal={afterChange} />
				</>
			)}
		</Stack>
	);
};
