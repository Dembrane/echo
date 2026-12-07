import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ConfirmModal } from "@/components/common/ConfirmModal";

// The one-step confirmations for removals that end no requirement. Where one does, the page
// asks through the guard instead (RemoveOrTurnOff).

interface Confirming {
	onClose: () => void;
	onConfirm: () => void;
	loading: boolean;
}

export const ConfirmRemoveConnection = ({
	opened,
	...confirming
}: Confirming & { opened: boolean }) => (
	<ConfirmModal
		opened={opened}
		title={t`Remove the Microsoft connection?`}
		message={
			<Trans>
				Nobody can log in with Microsoft until you set it up again, and the
				requirement turns off. Each domain needs verifying again.
			</Trans>
		}
		confirmLabel={<Trans>Remove connection</Trans>}
		confirmColor="red"
		{...confirming}
	/>
);

export const ConfirmRemoveDomain = ({
	domain,
	enforced,
	...confirming
}: Confirming & { domain: string | null; enforced: boolean }) => {
	const removingName = domain ?? "";
	return (
		<ConfirmModal
			opened={domain !== null}
			title={t`Remove ${removingName}?`}
			message={
				enforced ? (
					<Trans>
						People on this domain log in with their password again. Without any
						verified domain the requirement turns off.
					</Trans>
				) : (
					<Trans>
						People on this domain can no longer log in with Microsoft.
					</Trans>
				)
			}
			confirmLabel={<Trans>Remove</Trans>}
			confirmColor="red"
			{...confirming}
		/>
	);
};
