import { t } from "@lingui/core/macro";
import { stripLanguagePrefix } from "@/lib/language";
import type { Crumb, InboxRow, Queue, StaffMessage } from "./api";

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

// Any staff message with no author (an import note, an erased staff member) reads as dembrane.
export const staffAuthorLabel = (m: StaffMessage): string => {
	if (m.mine) return t`You`;
	if (m.author_name) return m.author_name;
	return m.from === "dembrane" ? t`dembrane` : t`Former user`;
};

export function appPath(pageUrl: string | null): string | null {
	if (!pageUrl) return null;
	try {
		const url = new URL(pageUrl, window.location.origin);
		if (url.protocol !== "http:" && url.protocol !== "https:") return null;
		return stripLanguagePrefix(url.pathname).replace(/^\/*/, "/");
	} catch {
		return null;
	}
}

export function crumbLabel({ kind, name }: Crumb): string {
	switch (kind) {
		case "conversation":
			return t`Conversation: ${name}`;
		case "chat":
			return t`Chat: ${name}`;
		case "canvas":
			return t`Canvas: ${name}`;
		case "presentation":
			return t`Presentation: ${name}`;
		default:
			return name;
	}
}
