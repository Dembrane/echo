import { t } from "@lingui/core/macro";
import type {
	CustomerMessage,
	CustomerTicket,
	TicketCategory,
	TicketStatus,
} from "./api";

export const statusLabel = (s: TicketStatus): string =>
	({
		resolved: t`Resolved`,
		waiting_on_customer: t`We replied`,
		waiting_on_dembrane: t`We are on it`,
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

export const ticketWorkspace = (t: CustomerTicket): string | null =>
	t.workspace && workspaceLabel(t.workspace.name, t.org?.name);

export const authorLabel = (m: CustomerMessage): string => {
	if (m.mine) return t`You`;
	if (m.from === "dembrane") return "dembrane";
	return m.author_name ?? t`Someone from your team`;
};
