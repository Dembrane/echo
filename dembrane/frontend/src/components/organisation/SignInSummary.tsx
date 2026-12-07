import { Skeleton } from "@mantine/core";
import { KeyValues } from "@/components/common/KeyValues";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useTimeoutsCatalog } from "@/components/timeouts/i18n";
import { SessionPolicyRows } from "@/components/timeouts/SessionPolicyRows";
import { useSessionPolicy } from "@/components/timeouts/useSessionPolicy";
import { useSignInCatalog } from "./microsoft/i18n";
import { MicrosoftNextStep, MicrosoftRows } from "./microsoft/MicrosoftSummary";
import { useSignInQuery } from "./microsoft/useSignIn";

/** The overview's Sign-in area: the next thing to do, then what is set. */
export const SignInSummary = ({ orgId }: { orgId: string }) => {
	const signInWords = useSignInCatalog();
	const timeoutWords = useTimeoutsCatalog();
	const signIn = useSignInQuery(orgId);
	const policy = useSessionPolicy(orgId);

	if (!signInWords || !timeoutWords || signIn.isLoading || policy.isLoading)
		return <Skeleton height={120} />;

	return (
		<>
			{signIn.error && (
				<ErrorNotice error={signIn.error} onRetry={() => signIn.refetch()} />
			)}
			{policy.error && (
				<ErrorNotice error={policy.error} onRetry={() => policy.refetch()} />
			)}
			{signIn.data && <MicrosoftNextStep orgId={orgId} state={signIn.data} />}
			{(signIn.data?.connection || policy.data) && (
				<KeyValues keyWidth={196}>
					{signIn.data && <MicrosoftRows state={signIn.data} />}
					{policy.data && <SessionPolicyRows policy={policy.data} />}
				</KeyValues>
			)}
		</>
	);
};
