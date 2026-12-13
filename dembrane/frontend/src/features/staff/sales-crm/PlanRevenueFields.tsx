import { t } from "@lingui/core/macro";
import { Group, NativeSelect, TextInput } from "@mantine/core";
import {
	type CrmDealKind,
	type DealMotion,
	eurToCents,
	type PlanRevenue,
} from "./api";

export interface PlanInput {
	motion: DealMotion;
	amount: string;
}
export const EMPTY_PLAN: PlanInput = { amount: "", motion: "new_logo" };

export function planPayload(kind: CrmDealKind, plan: PlanInput): PlanRevenue {
	if (kind !== "plan") return {};
	const amount = plan.motion === "renewal" ? null : eurToCents(plan.amount);
	if (
		plan.motion !== "renewal" &&
		plan.amount.trim() &&
		(amount == null ||
			amount > 1_000_000_000 ||
			!/^\d+([.,]\d{1,2})?$/.test(plan.amount.trim()))
	) {
		throw new Error(
			t`Enter a non-negative annual amount in euros with up to two decimal places.`,
		);
	}
	return { motion: plan.motion, new_arr_eur_cents: amount };
}

export function PlanRevenueFields({
	value,
	onChange,
}: {
	value: PlanInput;
	onChange: (input: PlanInput) => void;
}) {
	return (
		<Group gap="md" grow align="flex-start">
			<NativeSelect
				label={t`Plan type`}
				size="sm"
				value={value.motion}
				description={t`A later plan win for the same organisation counts as an expansion unless marked as a renewal.`}
				data={[
					{ label: t`New customer`, value: "new_logo" },
					{ label: t`Expansion`, value: "expansion" },
					{ label: t`Renewal`, value: "renewal" },
				]}
				onChange={(e) =>
					onChange({ ...value, motion: e.currentTarget.value as DealMotion })
				}
			/>
			{value.motion !== "renewal" && (
				<TextInput
					type="number"
					label={t`New annual recurring revenue (EUR)`}
					description={t`Enter only the confirmed increase. Leave blank if unknown. Exclude one-off fees.`}
					value={value.amount}
					size="sm"
					min={0}
					step="0.01"
					onChange={(e) =>
						onChange({ ...value, amount: e.currentTarget.value })
					}
				/>
			)}
		</Group>
	);
}
