import { Skeleton } from "@mantine/core";
import { useSignInCatalog } from "./microsoft/i18n";
import { SignInSettings } from "./microsoft/SignInSettings";

export interface MicrosoftSignInCardProps {
	orgId: string;
}

/** The card's strings are its own catalog, so it waits for them before it draws. */
export const MicrosoftSignInCard = ({ orgId }: MicrosoftSignInCardProps) =>
	useSignInCatalog() ? (
		<SignInSettings orgId={orgId} />
	) : (
		<Skeleton height={120} maw={560} />
	);
