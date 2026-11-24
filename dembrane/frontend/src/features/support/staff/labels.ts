import { t } from "@lingui/core/macro";
import type { InboxRow, Queue, StaffMessage, WorkspaceChoice } from "./api";

export const QUEUES: { value: Queue; label: () => string }[] = [
	{ label: () => t`Unassigned`, value: "unassigned" },
	{ label: () => t`Mine`, value: "mine" },
	{ label: () => t`Waiting on dembrane`, value: "waiting_on_dembrane" },
	{ label: () => t`All open`, value: "all" },
	{ label: () => t`Resolved`, value: "resolved" },
];

export const staffStatusLabel = (row: InboxRow): string => {
	if (row.scope === "internal" && row.status !== "resolved") return t`Internal`;
	return {
		resolved: t`Resolved`,
		waiting_on_customer: t`Answered`,
		waiting_on_dembrane: t`Waiting on dembrane`,
	}[row.status];
};

export const placeLabel = (row: InboxRow): string =>
	({
		account: row.org_name ?? "",
		internal: t`Internal`,
		unplaced: t`Unplaced`,
		workspace: row.org_name ?? "",
	})[row.scope];

export const staffAuthorLabel = (m: StaffMessage): string =>
	m.mine ? t`You` : (m.author_name ?? t`Former user`);

export const workspaceOption = (w: WorkspaceChoice) => ({
	label: `${w.name} (${w.org_name})`,
	value: w.id,
});
