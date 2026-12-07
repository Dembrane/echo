import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import { Loader } from "@mantine/core";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useImpactNow } from "./useSignIn";

// The one-step confirmations for removals that free nobody from a requirement. Where one
// does, the page asks through the guard instead (RemoveOrTurnOff).

interface Confirming {
	onClose: () => void;
	onConfirm: () => void;
	loading: boolean;
}

export const ConfirmRemoveConnection = ({
	orgId,
	opened,
	loading,
	...confirming
}: Confirming & { orgId: string; opened: boolean }) => {
	const impact = useImpactNow(orgId, opened);
	const accounts = impact.data?.accounts ?? 0;
	return (
		<ConfirmModal
			opened={opened}
			title={t`Remove the Microsoft connection?`}
			message={
				// Nobody to name when no account is on a verified domain.
				impact.data ? (
					accounts === 0 ? null : (
						<Plural
							value={accounts}
							one="# account can no longer log in with Microsoft until you set it up again. Each domain needs verifying again."
							other="# accounts can no longer log in with Microsoft until you set it up again. Each domain needs verifying again."
						/>
					)
				) : impact.error ? (
					<ErrorNotice error={impact.error} />
				) : (
					<Loader size="sm" />
				)
			}
			confirmLabel={<Trans>Remove connection</Trans>}
			confirmColor="red"
			loading={loading}
			{...confirming}
		/>
	);
};

/** A domain whose removal lets nobody back to a password: not verified, or nothing required. */
export const ConfirmRemoveDomain = ({
	domain,
	...confirming
}: Confirming & { domain: string | null }) => {
	const removingName = domain ?? "";
	return (
		<ConfirmModal
			opened={domain !== null}
			title={t`Remove ${removingName}?`}
			message={
				<Trans>
					People on this domain can no longer log in with Microsoft.
				</Trans>
			}
			confirmLabel={<Trans>Remove</Trans>}
			confirmColor="red"
			{...confirming}
		/>
	);
};
