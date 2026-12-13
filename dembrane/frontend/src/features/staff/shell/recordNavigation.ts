import { useCallback } from "react";
import { useSearchParams } from "react-router";

type Target =
	| { workflow: "accounting"; invoiceId: string }
	| { workflow: "analytics" | "renewals"; billingAccountId: string };

export function billingRecordPath(target: Target) {
	const { workflow } = target;
	return "invoiceId" in target
		? `/staff/invoices?${new URLSearchParams({ invoice_id: target.invoiceId, workflow })}`
		: `/staff/subscriptions?${new URLSearchParams({ billing_account_id: target.billingAccountId, workflow })}`;
}

// Update a queue in place. Following a record adds one history entry, so Back
// returns to the previous tab and filters even when its component unmounted.
export function useStaffQuery() {
	const [params, setParams] = useSearchParams();
	const change = useCallback(
		(values: Record<string, string | null>) => {
			setParams(
				(previous) => {
					const next = new URLSearchParams(previous);
					for (const [name, value] of Object.entries(values)) {
						if (value === null) next.delete(name);
						else next.set(name, value);
					}
					return next;
				},
				{ replace: true },
			);
		},
		[setParams],
	);
	return { change, params };
}

export function useWorkflowTab(...tabs: (string | false)[]) {
	const { params, change } = useStaffQuery();
	const requested = params.get("tab");
	const first = tabs.find((tab): tab is string => !!tab) ?? null;
	const activeTab = requested && tabs.includes(requested) ? requested : first;
	const setActiveTab = useCallback(
		(tab: string) => change({ tab: tab === first ? null : tab }),
		[first, change],
	);
	return { activeTab, change, params, setActiveTab };
}

// A URL can select only a record in the current authorised result. Never
// substitute the first record or silently choose between duplicate IDs.
export function useSelectedRecord<T extends { id: string }>(
	name: "invoice_id" | "billing_account_id" | "certificate_id",
	records: readonly T[],
) {
	const { params, change } = useStaffQuery();
	const ids = params.getAll(name);
	const id = ids.length === 1 ? ids[0] : null;
	const index = id ? records.findIndex((row) => row.id === id) : -1;
	const selectedIndex =
		index >= 0 && !records.some((row, i) => i !== index && row.id === id)
			? index
			: -1;
	const select = (value: string | null) => change({ [name]: value });
	return {
		missing: ids.length > 0 && selectedIndex < 0,
		select,
		selected: selectedIndex >= 0 ? records[selectedIndex] : null,
		selectedIndex,
	};
}
