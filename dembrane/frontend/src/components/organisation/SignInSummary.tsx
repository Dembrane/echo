import { Skeleton } from "@mantine/core";
import { KeyValues } from "@/components/common/KeyValues";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useTimeoutsCatalog } from "@/components/timeouts/i18n";
import { SessionPolicyRows } from "@/components/timeouts/SessionPolicyRows";
import { useSessionPolicy } from "@/components/timeouts/useSessionPolicy";
import { useOrgTwoStep } from "@/components/twoStep/api";
import { useTwoStepCatalog } from "@/components/twoStep/i18n";
import { TwoStepSummaryRow } from "@/components/twoStep/TwoStepSummaryRow";
import { useSignInCatalog } from "./microsoft/i18n";
import { MicrosoftNextStep, MicrosoftRows } from "./microsoft/MicrosoftSummary";
import { useSignInQuery } from "./microsoft/useSignIn";

/** The overview's Sign-in area: the next thing to do, then what is set. */
export const SignInSummary = ({ orgId }: { orgId: string }) => {
	const signInWords = useSignInCatalog();
	const timeoutWords = useTimeoutsCatalog();
	const signIn = useSignInQuery(orgId);
	const policy = useSessionPolicy(orgId);
	const twoStepWords = useTwoStepCatalog();
	const twoStep = useOrgTwoStep(orgId);

	if (
		!signInWords ||
		!timeoutWords ||
		!twoStepWords ||
		signIn.isLoading ||
		policy.isLoading ||
		twoStep.isLoading
	)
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
			{(signIn.data?.connection || policy.data || twoStep.data) && (
				<KeyValues keyWidth={196}>
					{twoStep.data && <TwoStepSummaryRow state={twoStep.data} />}
					{signIn.data && (
						<MicrosoftRows
							state={signIn.data}
							twoStepRequired={twoStep.data?.required}
						/>
					)}
					{policy.data && <SessionPolicyRows policy={policy.data} />}
				</KeyValues>
			)}
		</>
	);
};
