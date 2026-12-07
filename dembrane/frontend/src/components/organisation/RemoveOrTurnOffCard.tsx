import { useSignInCatalog } from "./microsoft/i18n";
import { RemoveOrTurnOff } from "./microsoft/RemoveOrTurnOff";

/** Waits for the sign-in catalog, as the card above it does. */
export const RemoveOrTurnOffCard = ({ orgId }: { orgId: string }) =>
	useSignInCatalog() ? <RemoveOrTurnOff orgId={orgId} /> : null;
