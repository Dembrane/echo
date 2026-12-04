import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Alert, Stack, Text } from "@mantine/core";
import { WarningIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { formatDay } from "./format";
import type { SignInConnection } from "./useSignIn";

/** The client secret is about to end, or has: said with the way to add a new one. */
export const SecretAlert = ({
	connection,
	action,
}: {
	connection: SignInConnection;
	action?: ReactNode;
}) => {
	const { i18n } = useLingui();
	if (connection.secret_state === "ok") return null;
	const expired = connection.secret_state === "expired";
	const expiresOn = connection.secret_expires_on
		? formatDay(connection.secret_expires_on, i18n.locale)
		: "";
	return (
		<Alert
			color={expired ? "red" : "yellow"}
			icon={<WarningIcon size={20} />}
			data-testid={expired ? "sso-secret-expired" : "sso-secret-expiring"}
		>
			<Stack gap="sm" align="flex-start">
				<Text inherit>
					{expired ? (
						<Trans>
							The client secret has expired, so nobody can log in with
							Microsoft. Add a new one.
						</Trans>
					) : (
						<Trans>
							The client secret expires on {expiresOn}. Add a new one before
							then.
						</Trans>
					)}
				</Text>
				{action}
			</Stack>
		</Alert>
	);
};
