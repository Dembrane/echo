import { t } from "@lingui/core/macro";
import type {
	CustomerMessage,
	CustomerTicket,
	ThingKind,
	TicketCategory,
	TicketSource,
	TicketStatus,
} from "./api";

export const statusLabel = (s: TicketStatus): string =>
	({
		resolved: t`Resolved`,
		waiting_on_customer: t`We replied`,
		waiting_on_dembrane: t`We are on it`,
	})[s];

export const sourceLabel = (s: TicketSource): string =>
	({
		accounts: t`Talk to us`,
		app: t`Support page`,
		assistant: t`Assistant`,
		feedback: t`Give feedback`,
		mcp: t`Assistant`,
		staff: t`From dembrane`,
	})[s];

export const categoryLabel = (c: TicketCategory): string =>
	({
		account_access: t`Account and access`,
		billing: t`Billing`,
		idea: t`An idea`,
		problem: t`Something's wrong`,
		question: t`A question`,
	})[c];
export const CATEGORY_ORDER: TicketCategory[] = [
	"problem",
	"question",
	"billing",
	"account_access",
	"idea",
];

export const TOPICS = {
	idea: { kind: "feedback" },
	problem: { kind: "request" },
	question: { kind: "request" },
} as const;
export type Topic = keyof typeof TOPICS;
export const TOPIC_ORDER: Topic[] = ["problem", "question", "idea"];

const workspaceLabel = (name: string, org: string | undefined): string =>
	org ? `${name} (${org})` : name;

export const workspaceOption = (w: {
	id: string;
	name: string;
	org_name: string;
}) => ({ label: workspaceLabel(w.name, w.org_name), value: w.id });

const ticketWorkspace = (t: CustomerTicket): string | null =>
	t.workspace && workspaceLabel(t.workspace.name, t.org?.name);

/** Where a ticket lives: its workspace (org), else its org. */
export const ticketPlace = (t: CustomerTicket): string | null =>
	ticketWorkspace(t) ?? t.org?.name ?? null;

/** "Opened <date>", with who raised it when it was a teammate. */
export const openedLabel = (ticket: CustomerTicket, date: string): string => {
	const name = !ticket.mine && ticket.requester_name;
	return name ? t`Opened ${date} by ${name}` : t`Opened ${date}`;
};

/** Where a ticket lives as a path: organisation, then workspace. */
export const placeTrail = (t: CustomerTicket): string[] =>
	[t.org?.name, t.workspace?.name].filter((x): x is string => !!x);

export const authorLabel = (m: CustomerMessage): string => {
	if (m.mine) return t`You`;
	if (m.from === "dembrane") return "dembrane";
	return m.author_name ?? t`Someone from your team`;
};

/** Who can read the ticket, per its scope (see the spec's Visibility). */
export const whoCanSee = (ticket: CustomerTicket): string | null => {
	const place = ticket.workspace?.name;
	const org = ticket.org?.name;
	switch (ticket.scope) {
		case "workspace":
			if (!place) return t`You, your admins and dembrane can see this ticket.`;
			return ticket.mine
				? t`You, the admins of ${place} and dembrane can see this ticket.`
				: t`The person who opened it, the admins of ${place} and dembrane can see this ticket.`;
		case "account":
			return org
				? t`The owners, admins and billing members of ${org} and dembrane can see this ticket.`
				: t`The owners, admins and billing members of your organisation and dembrane can see this ticket.`;
		case "unplaced":
			return t`Only you and dembrane can see this ticket.`;
		default:
			return null;
	}
};

/** The same, in a few words for a narrow card; whoCanSee spells it out. */
export const whoCanSeeShort = (ticket: CustomerTicket): string | null => {
	switch (ticket.scope) {
		case "workspace":
			return ticket.mine
				? t`You, your admins, dembrane`
				: t`The opener, your admins, dembrane`;
		case "account":
			return t`Owners, admins, billing, dembrane`;
		case "unplaced":
			return t`Only you and dembrane`;
		default:
			return null;
	}
};

/** A thing someone visited, e.g. "Conversation Wijkavond Noord"; a report is named by its project. */
export const thingLabel = ({ kind, name }: { kind: ThingKind; name: string }) =>
	({
		canvas: t`Canvas ${name}`,
		chat: t`Chat ${name}`,
		conversation: t`Conversation ${name}`,
		presentation: t`Presentation ${name}`,
		project: t`Project ${name}`,
		report: t`Report for ${name}`,
	})[kind];
