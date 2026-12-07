import { Trans } from "@lingui/react/macro";
import { Alert, Button, Skeleton } from "@mantine/core";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { asSsoError } from "@/components/auth/microsoft/ssoErrors";
import { Section, sectionClasses } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useRisky } from "@/components/risky/useRisky";
import { ConnectionForm } from "./ConnectionForm";
import { ConnectionSummary } from "./ConnectionSummary";
import { DomainList } from "./DomainList";
import { Enforcement } from "./Enforcement";
import { Intro } from "./Intro";
import { SecretAlert } from "./SecretAlert";
import { BACK_PARAM, useSignInQuery } from "./useSignIn";

const FROM_MICROSOFT = ["sso_test", "sso_error", BACK_PARAM];
/** The overview's "Edit details" arrives with the details open. */
const EDIT_PARAM = "edit";
const READ_ONCE = [...FROM_MICROSOFT, EDIT_PARAM];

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
			edit: params.has(EDIT_PARAM),
			test:
				params.get("sso_test") === "ok"
					? { ok: true as const }
					: error
						? { error, ok: false as const }
						: null,
		};
	});
	useEffect(() => {
		if (!READ_ONCE.some((name) => params.has(name))) return;
		const rest = new URLSearchParams(params);
		for (const name of READ_ONCE) rest.delete(name);
		setParams(rest, { preventScrollReset: true, replace: true });
	}, [params, setParams]);
	return came;
}

/** Security and privacy > Sign-in: Microsoft Entra ID. */
export const SignInSettings = ({ orgId }: { orgId: string }) => {
	const query = useSignInQuery(orgId);
	const { afterChange, edit, test: testResult } = useReturn();
	const [testError, setTestError] = useState(
		testResult?.ok === false ? testResult.error : null,
	);
	// Left to log in again over new app details: the form they were typed in comes back open.
	const appRisky = useRisky(`app:${orgId}`);
	const [editing, setEditing] = useState(edit || appRisky.risk !== null);
	const [removed, setRemoved] = useState(false);
	const state = query.data;
	const connection = state?.connection ?? null;

	return (
		<Section
			title={<Trans>Microsoft sign-in</Trans>}
			description={<Intro />}
			data-testid="sso-card"
		>
			<div className={sectionClasses.part}>
				{query.isLoading && <Skeleton height={120} maw={560} />}
				{query.error && (
					<ErrorNotice error={query.error} onRetry={() => query.refetch()} />
				)}

				{testResult?.ok === true && (
					<Alert color="gray" data-testid="sso-test-result">
						<Trans>The test sign-in worked.</Trans>
					</Alert>
				)}
				{connection && (
					<SecretAlert
						connection={connection}
						action={
							editing ? null : (
								<Button variant="outline" onClick={() => setEditing(true)}>
									<Trans>Edit details</Trans>
								</Button>
							)
						}
					/>
				)}
				{removed && !connection && (
					<Alert color="gray" data-testid="sso-removed">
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
							setUp={state.confirm_word !== null}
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
							risky={appRisky}
							onDone={() => {
								// The last test says nothing about the details just saved.
								setTestError(null);
								setEditing(false);
								setRemoved(false);
							}}
							onCancel={connection ? () => setEditing(false) : undefined}
						/>
					))}
			</div>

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
		</Section>
	);
};
