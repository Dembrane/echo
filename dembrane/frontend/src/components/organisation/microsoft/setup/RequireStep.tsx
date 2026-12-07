import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Badge, Button, Checkbox, Group, Text } from "@mantine/core";
import { useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { securityPath } from "@/components/security/paths";
import {
	DONE_PARAM,
	type SignInState,
	useImpact,
	useSetEnforcement,
} from "../useSignIn";
import { ImpactDialog } from "./ImpactDialog";
import classes from "./Setup.module.css";
import { Step } from "./Step";
import { useFinishSetup } from "./useSetup";

/** Step 4: requiring Microsoft, or finishing and leaving it optional. */
export const RequireStep = ({
	orgId,
	state,
	onFinished,
}: {
	orgId: string;
	state: SignInState;
	onFinished: (how: "required" | "optional") => void;
}) => {
	// Requiring can end the admin's own session; they come back to the page it set up.
	const set = useSetEnforcement(
		orgId,
		`${securityPath(orgId, "sign-in")}?${DONE_PARAM}=required`,
	);
	const finish = useFinishSetup(orgId);
	const impact = useImpact(orgId);
	const [asking, setAsking] = useState<"require" | "owners" | null>(null);
	const close = () => setAsking(null);
	const connection = state.connection;
	const props = {
		number: 4,
		tag: (
			<Badge color="gray">
				<Trans>Optional</Trans>
			</Badge>
		),
		title: <Trans>Make it required</Trans>,
		who: <Trans>You</Trans>,
	};

	if (!connection || !state.enforce.allowed)
		return (
			<Step {...props} state="todo" collapsed>
				<Text size="sm" c="dimmed">
					<Trans>First test the sign-in yourself.</Trans>
				</Text>
			</Step>
		);

	return (
		<Step {...props} state="current">
			<div className={classes.stack}>
				<Text size="sm">
					<Trans>
						People with an email address on your verified domains will only be
						able to log in with Microsoft.
					</Trans>
				</Text>
				<Checkbox
					label={t`Owners with two-step verification can still use their password`}
					checked={connection.owners_keep_password}
					disabled={set.isPending}
					onChange={(e) => {
						if (e.currentTarget.checked)
							set.mutate({ owners_keep_password: true });
						else setAsking("owners");
					}}
				/>
				<Group gap="sm">
					<Button
						variant="filled"
						loading={impact.isPending}
						onClick={() =>
							impact.mutate(undefined, {
								onSuccess: () => setAsking("require"),
							})
						}
						data-testid="sso-require"
						// The Dutch label is wider than the column on a phone.
						h="auto"
						mih="var(--button-height)"
						py={6}
						styles={{ label: { lineHeight: 1.35, whiteSpace: "normal" } }}
					>
						<Trans>Require Microsoft sign-in</Trans>
					</Button>
					<Button
						variant="subtle"
						loading={finish.isPending}
						onClick={() =>
							finish.mutate(undefined, {
								onSuccess: () => onFinished("optional"),
							})
						}
					>
						<Trans>Finish without requiring</Trans>
					</Button>
				</Group>
				{[impact.error, set.error, finish.error].map(
					(error) => error && <ErrorNotice key={error.message} error={error} />,
				)}
			</div>
			<ImpactDialog
				impact={impact.data}
				opened={asking === "require"}
				committing={set.isPending}
				onClose={close}
				onConfirm={() =>
					set.mutate(
						{ enforced: true },
						{ onSettled: close, onSuccess: () => onFinished("required") },
					)
				}
			/>
			<ConfirmModal
				opened={asking === "owners"}
				onClose={close}
				title={t`Remove the owners' backup?`}
				message={
					<Trans>
						If the Microsoft setup stops working, nobody on your domains can log
						in until dembrane support turns the requirement off.
					</Trans>
				}
				confirmLabel={<Trans>Remove backup</Trans>}
				confirmColor="red"
				committing={set.isPending}
				onConfirm={() =>
					set.mutate({ owners_keep_password: false }, { onSettled: close })
				}
			/>
		</Step>
	);
};
