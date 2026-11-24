import { t } from "@lingui/core/macro";
import type { CustomerMessage, TicketStatus } from "./api";

export const statusLabel = (s: TicketStatus): string =>
	({
		resolved: t`Resolved`,
		waiting_on_customer: t`We replied`,
		waiting_on_dembrane: t`We are on it`,
	})[s];

export const TOPICS = {
	idea: { kind: "feedback", label: () => t`An idea` },
	problem: { kind: "request", label: () => t`Something's wrong` },
	question: { kind: "request", label: () => t`A question` },
} as const;
export type Topic = keyof typeof TOPICS;
export const TOPIC_ORDER: Topic[] = ["problem", "question", "idea"];

export const privacyLabel = (priv: boolean): string =>
	priv ? t`Private` : t`Shared`;

export const privacyLine = (priv: boolean): string =>
	priv
		? t`Only you and dembrane can see this ticket.`
		: t`You, your admins and dembrane can see this ticket.`;

export const authorLabel = (m: CustomerMessage): string => {
	if (m.mine) return t`You`;
	if (m.from === "dembrane") return "dembrane";
	return m.author_name ?? t`Someone from your team`;
};
