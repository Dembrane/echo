import { t } from "@lingui/core/macro";
import { KeyValue } from "@/components/common/KeyValues";
import { sessionDuration } from "./sessionDuration";
import type { SessionPolicy } from "./useSessionPolicy";

/** Rows of the overview's list: the time-outs as they are now. */
export const SessionPolicyRows = ({ policy }: { policy: SessionPolicy }) => {
	const length = (minutes: number | null) =>
		minutes === null ? t`Off` : sessionDuration(minutes);
	return (
		<>
			<KeyValue label={t`Idle timeout`}>{length(policy.idle_minutes)}</KeyValue>
			<KeyValue label={t`Maximum session length`}>
				{length(policy.absolute_minutes)}
			</KeyValue>
		</>
	);
};
