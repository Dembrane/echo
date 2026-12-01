import { Skeleton } from "@mantine/core";
import { useTimeoutsCatalog } from "@/components/timeouts/i18n";
import { SessionPolicySettings } from "@/components/timeouts/SessionPolicySettings";

export interface SessionPolicyCardProps {
	orgId: string;
}

/** The card's strings are its own catalog, so it waits for them before it draws. */
export const SessionPolicyCard = ({ orgId }: SessionPolicyCardProps) =>
	useTimeoutsCatalog() ? (
		<SessionPolicySettings orgId={orgId} />
	) : (
		<Skeleton height={120} maw={560} />
	);
