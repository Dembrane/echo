import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Anchor } from "@mantine/core";
import { microsoftSignInDocsUrl } from "./format";

/** What Microsoft sign-in is for, and where it is explained. */
export const Intro = () => {
	const { i18n } = useLingui();
	return (
		<Trans>
			Let people log in with their work account from Microsoft Entra ID.{" "}
			<Anchor
				href={microsoftSignInDocsUrl(i18n.locale)}
				target="_blank"
				rel="noreferrer"
				inherit
				underline="always"
			>
				How to set it up
			</Anchor>
		</Trans>
	);
};
