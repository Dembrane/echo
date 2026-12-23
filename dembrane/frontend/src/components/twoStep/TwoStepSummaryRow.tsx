import { t } from "@lingui/core/macro";
import { KeyValue } from "@/components/common/KeyValues";
import type { OrgTwoStep } from "./api";

/** The overview's line for the Sign-in area. */
export const TwoStepSummaryRow = ({ state }: { state: OrgTwoStep }) => (
	<KeyValue label={t`Two-step sign-in`}>
		{!state.required
			? t`Not required`
			: state.providers.some((p) => p.only)
				? t`Required, Microsoft only`
				: t`Required`}
	</KeyValue>
);
