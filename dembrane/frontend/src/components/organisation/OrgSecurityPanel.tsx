import { Trans } from "@lingui/react/macro";
import { Stack, Title } from "@mantine/core";
import { MicrosoftSignInCard } from "./MicrosoftSignInCard";
import { SessionPolicyCard } from "./SessionPolicyCard";

// Organisation settings > Sign-in and security. Owners and admins only; the
// route gates it. Each card owns its own data, so they change independently.
export const OrgSecurityPanel = ({ orgId }: { orgId: string }) => (
	<Stack gap="xl">
		<Title order={4}>
			<Trans>Sign-in and security</Trans>
		</Title>
		<MicrosoftSignInCard orgId={orgId} />
		<SessionPolicyCard orgId={orgId} />
	</Stack>
);
