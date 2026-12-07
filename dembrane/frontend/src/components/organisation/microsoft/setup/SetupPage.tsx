import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Anchor, Button, Skeleton, Text, Title } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ArrowSquareOutIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { asSsoError } from "@/components/auth/microsoft/ssoErrors";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { securityPath } from "@/components/security/paths";
import securityClasses from "@/components/security/Security.module.css";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { microsoftSignInDocsUrl } from "../format";
import { useSignInCatalog } from "../i18n";
import { DONE_PARAM, type SignInState, useSignInQuery } from "../useSignIn";
import { AppStep } from "./AppStep";
import { DomainStep } from "./DomainStep";
import { RequireStep } from "./RequireStep";
import classes from "./Setup.module.css";
import { TestStep } from "./TestStep";
import { useStopSetup } from "./useSetup";

/** The result of a test sign-in this page came back with, read once from the address. */
function useTestResult() {
	const [params, setParams] = useSearchParams();
	const [error] = useState(() => asSsoError(params.get("sso_error")));
	useEffect(() => {
		if (!params.has("sso_test") && !params.has("sso_error")) return;
		const rest = new URLSearchParams(params);
		rest.delete("sso_test");
		rest.delete("sso_error");
		setParams(rest, { preventScrollReset: true, replace: true });
	}, [params, setParams]);
	return error;
}

const Steps = ({ orgId, state }: { orgId: string; state: SignInState }) => {
	const navigate = useI18nNavigate();
	const returned = useTestResult();
	const [testError, setTestError] = useState(returned);
	const [editingApp, setEditingApp] = useState(false);
	const [stopping, setStopping] = useState(false);
	const stop = useStopSetup(orgId);
	const signIn = securityPath(orgId, "sign-in");
	const editApp = (open: boolean) => {
		// The last test says nothing about the details about to be saved.
		setTestError(null);
		setEditingApp(open);
	};

	// Stop setup stays while there is something to remove.
	const started = state.setup !== null;

	return (
		<>
			<DomainStep orgId={orgId} state={state} />
			<AppStep
				orgId={orgId}
				state={state}
				editing={editingApp}
				onEdit={editApp}
			/>
			<TestStep
				orgId={orgId}
				state={state}
				testError={testError}
				onEditApp={() => editApp(true)}
			/>
			<RequireStep
				orgId={orgId}
				state={state}
				onFinished={(how) => navigate(`${signIn}?${DONE_PARAM}=${how}`)}
			/>
			{started && (
				<div className={classes.foot}>
					<Button
						className={classes.flushStart}
						variant="subtle"
						color="red"
						onClick={() => setStopping(true)}
					>
						<Trans>Stop setup</Trans>
					</Button>
				</div>
			)}
			{stop.error && <ErrorNotice error={stop.error} />}
			<ConfirmModal
				opened={stopping}
				onClose={() => setStopping(false)}
				title={t`Stop setting up Microsoft sign-in?`}
				message={
					<Trans>The domain and the app details you entered are removed.</Trans>
				}
				confirmLabel={<Trans>Stop setup</Trans>}
				confirmColor="red"
				loading={stop.isPending}
				onConfirm={() =>
					stop.mutate(undefined, {
						onSettled: () => setStopping(false),
						onSuccess: () => navigate(signIn),
					})
				}
				data-testid="sso-stop"
			/>
		</>
	);
};

const Page = ({ orgId }: { orgId: string }) => {
	const { i18n } = useLingui();
	const query = useSignInQuery(orgId);
	const navigate = useI18nNavigate();
	const state = query.data;
	// Nothing to set up: finished elsewhere, or required and back from Microsoft.
	const finished = Boolean(state && !state.setup && state.connection);
	const required = Boolean(state?.connection?.enforced);
	useEffect(() => {
		if (!finished) return;
		const how = required ? "required" : "optional";
		navigate(`${securityPath(orgId, "sign-in")}?${DONE_PARAM}=${how}`, {
			replace: true,
		});
	}, [finished, required, orgId, navigate]);
	useDocumentTitle(`${t`Set up Microsoft sign-in`} | dembrane`);

	return (
		<div className={securityClasses.page}>
			<Text size="sm" c="dimmed">
				<Trans>Sign-in</Trans>
			</Text>
			<div className={classes.head}>
				<Title order={1} size="h2">
					<Trans>Set up Microsoft sign-in</Trans>
				</Title>
				<Anchor
					href={microsoftSignInDocsUrl(i18n.locale)}
					target="_blank"
					rel="noreferrer"
					size="sm"
					underline="always"
					className="inline-flex items-center gap-1.5"
				>
					<Trans>How to set it up</Trans>
					<ArrowSquareOutIcon size={16} />
				</Anchor>
			</div>
			<div className={securityClasses.panel}>
				{query.isLoading && <Skeleton height={120} maw={560} />}
				{query.error && (
					<ErrorNotice error={query.error} onRetry={() => query.refetch()} />
				)}
				{state && !finished && <Steps orgId={orgId} state={state} />}
			</div>
		</div>
	);
};

/** Organisation settings > Security and privacy > Sign-in > Set up Microsoft sign-in. */
export const SetupPage = ({ orgId }: { orgId: string }) =>
	useSignInCatalog() ? (
		<Page orgId={orgId} />
	) : (
		<div className={securityClasses.page}>
			<Skeleton height={120} />
		</div>
	);
