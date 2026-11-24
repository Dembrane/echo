import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/apiJson";

// Mirrors platform/packages/support/src/contract.ts.

export type TicketStatus =
	| "waiting_on_dembrane"
	| "waiting_on_customer"
	| "resolved";
export type TicketCategory =
	| "problem"
	| "question"
	| "billing"
	| "account_access"
	| "idea";
export type TicketSource =
	| "app"
	| "feedback"
	| "assistant"
	| "mcp"
	| "staff"
	| "accounts"
	| "import";
type Named = { id: string; name: string };

export interface CustomerMessage {
	id: string;
	body: string;
	from: "customer" | "dembrane";
	mine: boolean;
	author_name: string | null;
	created_at: string;
}

export interface CustomerTicket {
	id: string;
	number: number;
	subject: string;
	status: TicketStatus;
	kind: "request" | "feedback" | "internal";
	scope: "workspace" | "account" | "unplaced" | "internal";
	source: TicketSource;
	mine: boolean;
	requester_name: string | null;
	workspace: Named | null;
	org: Named | null;
	suggested_category: TicketCategory | null;
	created_at: string;
	updated_at: string;
	resolved_at: string | null;
	messages: CustomerMessage[];
}

/** The browser a ticket was raised from; staff see it, the customer does not. */
export interface ClientContext {
	release?: string;
	browser?: string;
	locale?: string;
	viewport?: string;
	last_error?: { code: string; at: string };
}

export interface RaiseRequest {
	workspace_id: string | null;
	kind: "request" | "feedback";
	subject: string;
	body: string;
	suggested_category: TicketCategory | null;
	page_url: string | null;
	client: ClientContext;
}

const TICKETS = "/v2/support/tickets";
const listKey = ["support", "tickets"] as const;
const ticketKey = (id: string) => ["support", "tickets", id] as const;

export const useMyTickets = () =>
	useQuery({
		queryFn: ({ signal }) =>
			apiJson<{ tickets: CustomerTicket[] }>(TICKETS, { signal }),
		queryKey: listKey,
		select: (d) => d.tickets,
	});

export const useMyTicket = (id: string) =>
	useQuery({
		queryFn: ({ signal }) =>
			apiJson<CustomerTicket>(`${TICKETS}/${id}`, { signal }),
		queryKey: ticketKey(id),
	});

function useTicketChange<V>(send: (v: V) => Promise<CustomerTicket>) {
	const qc = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: send,
		onSuccess: (t) => {
			qc.setQueryData(ticketKey(t.id), t);
			qc.invalidateQueries({ exact: true, queryKey: listKey });
		},
	});
}

export const useRaiseTicket = () =>
	useTicketChange((r: RaiseRequest) =>
		apiJson<CustomerTicket>(TICKETS, { body: r, method: "POST" }),
	);

export const useReplyTicket = (id: string) =>
	useTicketChange((body: string) =>
		apiJson<CustomerTicket>(`${TICKETS}/${id}/messages`, {
			body: { body },
			method: "POST",
		}),
	);

export const useResolveTicket = (id: string) =>
	useTicketChange<void>(() =>
		apiJson<CustomerTicket>(`${TICKETS}/${id}/resolve`, { method: "POST" }),
	);
