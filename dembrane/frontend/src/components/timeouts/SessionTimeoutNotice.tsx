import { Trans } from "@lingui/react/macro";
import { Alert } from "@mantine/core";
import { useTimeoutsCatalog } from "./i18n";

/** The login page's `?reason=` values after a time-out. */
export const isTimeoutReason = (
	reason: string | null,
): reason is "idle_timeout" | "absolute_timeout" =>
	reason === "idle_timeout" || reason === "absolute_timeout";

export const SessionTimeoutNotice = ({
	reason,
}: {
	reason: "idle_timeout" | "absolute_timeout";
}) =>
	useTimeoutsCatalog() ? (
		<Alert variant="light" data-testid={`auth-login-${reason}`}>
			{reason === "idle_timeout" ? (
				<Trans>You were signed out because there was no activity.</Trans>
			) : (
				<Trans>
					You were signed out because your session reached its time limit.
				</Trans>
			)}
		</Alert>
	) : null;
