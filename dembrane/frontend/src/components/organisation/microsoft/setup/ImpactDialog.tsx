import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import { Stack, Text } from "@mantine/core";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import type { SignInImpact } from "../useSignIn";

/** Who requiring Microsoft sign-in reaches, before the admin confirms it. */
export const ImpactDialog = ({
	impact,
	opened,
	committing,
	onClose,
	onConfirm,
}: {
	impact: SignInImpact | undefined;
	opened: boolean;
	committing: boolean;
	onClose: () => void;
	onConfirm: () => void;
}) => {
	const accounts = impact?.accounts ?? 0;
	const outside = impact?.outside_organisation ?? 0;
	return (
		<ConfirmModal
			opened={opened && impact !== undefined}
			onClose={onClose}
			title={t`Require Microsoft sign-in?`}
			data-testid="sso-impact"
			message={
				<Plural
					value={accounts}
					one="# account on your verified domains will have to log in with Microsoft."
					other="# accounts on your verified domains will have to log in with Microsoft."
				/>
			}
			detail={
				<Stack gap="xs">
					<Text size="sm">
						<Plural
							value={outside}
							one="# of them is not in this organisation."
							other="# of them are not in this organisation."
						/>
					</Text>
					<Text size="sm">
						<Trans>
							The dembrane mobile app logs in with a password, so these people
							cannot log in there.
						</Trans>
					</Text>
					<Text size="sm">
						{impact?.you_keep_password ? (
							<Trans>
								You keep your password and two-step verification code as a
								backup.
							</Trans>
						) : (
							<Trans>You will have to log in with Microsoft too.</Trans>
						)}
					</Text>
				</Stack>
			}
			confirmLabel={<Trans>Require Microsoft sign-in</Trans>}
			committing={committing}
			onConfirm={onConfirm}
		/>
	);
};
