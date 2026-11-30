import { t } from "@lingui/core/macro";
import { stripLanguagePrefix } from "@/lib/language";
import type { TicketSource } from "../api";
import { sourceLabel } from "../labels";
import type { Crumb, InboxRow, Queue, StaffMessage } from "./api";

export const QUEUES: { value: Queue; label: () => string }[] = [
	{ label: () => t`Unassigned`, value: "unassigned" },
	{ label: () => t`Mine`, value: "mine" },
	{ label: () => t`Waiting on dembrane`, value: "waiting_on_dembrane" },
	{ label: () => t`Answered`, value: "answered" },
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

/** Blue is staff's move, cyan the customer's, green done; internal tickets are mauve. */
export const staffStatusColor = (row: InboxRow): string => {
	if (row.scope === "internal" && row.status !== "resolved") return "mauve";
	return {
		resolved: "green",
		waiting_on_customer: "cyan",
		waiting_on_dembrane: "blue",
	}[row.status];
};

/** Who raised it: their name, else their email; internal tickets have no requester. */
export const requesterLabel = (row: InboxRow): string => {
	if (row.scope === "internal") return t`Internal`;
	if (!row.requester_user_id && row.source === "staff")
		return t`Opened by dembrane`;
	return row.requester_name ?? row.requester_email ?? t`Former user`;
};

/** Time today, else the date; the year only when it is not this one. */
export function shortWhen(iso: string, locale: string, now = new Date()) {
	const d = new Date(iso);
	if (d.toDateString() === now.toDateString())
		return d.toLocaleTimeString(locale, { timeStyle: "short" });
	return d.toLocaleDateString(locale, {
		day: "numeric",
		month: "short",
		...(d.getFullYear() !== now.getFullYear() && { year: "numeric" }),
	});
}

// Customers read MCP tickets as from the assistant; staff tell the two apart.
export const staffSourceLabel = (s: TicketSource): string =>
	s === "mcp" ? "MCP" : sourceLabel(s);

// A staff message with no author (an erased staff member) reads as dembrane.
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

/** Whole minutes from `iso` to `now`, never below zero. */
export const minutesSince = (iso: string, now: number) =>
	Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));

/** A wait is quiet under 4 h, a warning from 4 h, overdue from 24 h. */
export function waitColor(minutes: number): string {
	if (minutes >= 24 * 60) return "var(--app-danger)";
	if (minutes >= 4 * 60) return "var(--app-warning)";
	return "var(--app-muted)";
}
