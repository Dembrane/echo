import { t } from "@lingui/core/macro";
import { Badge } from "@mantine/core";
import type { SignInStatus } from "./useSignIn";

/** What the last test said. Passing is the ordinary state, so its tag is neutral. */
export const StatusBadge = ({ status }: { status: SignInStatus }) => {
	const [color, label] = {
		failed: ["red", t`Test failed`],
		ok: ["gray", t`Test passed`],
		secret_expired: ["red", t`Secret expired`],
		untested: ["gray", t`Not tested`],
	}[status] as [string, string];
	return (
		<Badge color={color} data-testid="sso-status">
			{label}
		</Badge>
	);
};
