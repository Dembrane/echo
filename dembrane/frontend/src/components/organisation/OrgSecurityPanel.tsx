import { MicrosoftSignInCard } from "./MicrosoftSignInCard";
import { RemoveOrTurnOffCard } from "./RemoveOrTurnOffCard";
import { SessionPolicyCard } from "./SessionPolicyCard";

// Security and privacy > Sign-in, in the order it is set up. Each section owns its own
// data, so they change independently.
export const OrgSecurityPanel = ({ orgId }: { orgId: string }) => (
	<div>
		<MicrosoftSignInCard orgId={orgId} />
		<SessionPolicyCard orgId={orgId} />
		<RemoveOrTurnOffCard orgId={orgId} />
	</div>
);
