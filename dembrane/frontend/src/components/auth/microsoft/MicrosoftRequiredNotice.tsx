import { Trans } from "@lingui/react/macro";
import { Alert, Button, Stack, Text } from "@mantine/core";
import { InfoIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useSignInCatalog } from "@/components/organisation/microsoft/i18n";
import { testId } from "@/lib/testUtils";
import { useMicrosoftSignIn } from "./useMicrosoftSignIn";

/**
 * Shown where a password, a code, a sign-up or a reset was refused because the address's
 * organisation signs in with Microsoft: the reason, with the way in beside it.
 */
export const MicrosoftRequiredNotice = ({
	email,
	next,
	children,
}: {
	email: string;
	/** Where to go once logged in, when the page's address does not already say. */
	next?: string;
	/** What happened, when the page has more to say than that Microsoft is required. */
	children?: ReactNode;
}) => {
	const [searchParams] = useSearchParams();
	const microsoft = useMicrosoftSignIn();
	if (!useSignInCatalog()) return null;
	return (
		<Alert icon={<InfoIcon size={20} />} {...testId("auth-microsoft-required")}>
			<Stack gap="xs" align="flex-start">
				<Text size="sm">
					{children ?? <Trans>Your organisation logs in with Microsoft.</Trans>}
				</Text>
				{microsoft.error && <Text size="sm">{microsoft.error}</Text>}
				<Button
					size="xs"
					loading={microsoft.leaving}
					onClick={() => {
						const going = new URLSearchParams(searchParams);
						if (next) going.set("next", next);
						void microsoft.start(email, going);
					}}
					{...testId("auth-microsoft-required-start")}
				>
					<Trans>Log in with Microsoft</Trans>
				</Button>
			</Stack>
		</Alert>
	);
};
