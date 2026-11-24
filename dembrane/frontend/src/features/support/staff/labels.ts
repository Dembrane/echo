import { t } from "@lingui/core/macro";
import { stripLanguagePrefix } from "@/lib/language";
import type { TicketSource } from "../api";
import { sourceLabel } from "../labels";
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

export const placeLabel = (row: InboxRow): string => {
	const org = row.org_name;
	return {
		account: org ?? "",
		internal: t`Internal`,
		unplaced: org ? t`${org} (unplaced)` : t`Unplaced`,
		workspace: org ?? "",
	}[row.scope];
};

// Customers read MCP tickets as from the assistant; staff tell the two apart.
export const staffSourceLabel = (s: TicketSource): string =>
	s === "mcp" ? "MCP" : sourceLabel(s);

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

/** Minutes as "3 h 20 min" or "2 d 2 h"; from a day on, to the nearest hour. */
export function humanDuration(minutes: number): string {
	if (minutes < 1) return t`< 1 min`;
	const parts: string[] = [];
	if (minutes >= 1440) {
		const hours = Math.round(minutes / 60);
		const d = Math.floor(hours / 24);
		const h = hours % 24;
		parts.push(t`${d} d`);
		if (h) parts.push(t`${h} h`);
	} else {
		const h = Math.floor(minutes / 60);
		const m = minutes % 60;
		if (h) parts.push(t`${h} h`);
		if (m) parts.push(t`${m} min`);
	}
	return parts.join(" ");
}
