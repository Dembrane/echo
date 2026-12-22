import { t } from "@lingui/core/macro";
import { KeyValue } from "@/components/common/KeyValues";
import type { OrgTwoStep } from "./api";

/** The overview's line for the Sign-in area. */
export const TwoStepSummaryRow = ({ state }: { state: OrgTwoStep }) => (
	<KeyValue label={t`Two-step sign-in`}>
		{state.required ? t`Required` : t`Not required`}
	</KeyValue>
);
