import { Trans, useLingui } from "@lingui/react/macro";
import { Alert, Anchor, Skeleton, Stack, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import {
	asSsoError,
	testErrorText,
} from "@/components/auth/microsoft/ssoErrors";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { microsoftSignInDocsUrl } from "@/config";
import { ConnectionForm } from "./microsoft/ConnectionForm";
import { ConnectionSummary } from "./microsoft/ConnectionSummary";
import { DomainList } from "./microsoft/DomainList";
import { Enforcement } from "./microsoft/Enforcement";
import { formatDay } from "./microsoft/format";
import { useSignInQuery } from "./microsoft/useSignIn";

export interface MicrosoftSignInCardProps {
	orgId: string;
}

/** The result a test sign-in came back with, taken out of the address once read. */
function useTestResult() {
	const [params, setParams] = useSearchParams();
	const [result] = useState(() => {
		const outcome = params.get("sso_test");
		if (outcome === "ok") return { ok: true as const };
		const error = asSsoError(params.get("sso_error"));
		return error ? { error, ok: false as const } : null;
	});
	useEffect(() => {
		if (!params.has("sso_test") && !params.has("sso_error")) return;
		const rest = new URLSearchParams(params);
		rest.delete("sso_test");
		rest.delete("sso_error");
		setParams(rest, { replace: true });
	}, [params, setParams]);
	return result;
}

/** Organisation settings > Sign-in and security: Microsoft Entra ID. */
export const MicrosoftSignInCard = ({ orgId }: MicrosoftSignInCardProps) => {
	const { i18n } = useLingui();
	const query = useSignInQuery(orgId);
	const testResult = useTestResult();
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
				{testResult?.ok === false && (
					<Alert color="red" data-testid="sso-test-result">
						{testErrorText(testResult.error)}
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
					<Enforcement orgId={orgId} state={state} />
				</>
			)}
		</Stack>
	);
};
