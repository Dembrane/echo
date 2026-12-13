import {
	type InfiniteData,
	type QueryClient,
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { API_BASE_URL } from "@/config";
import { confirmAccess } from "@/lib/accountFetch";
import { apiJson } from "@/lib/apiJson";
import { ApiRequestError, errorCode } from "@/lib/errors/read";
import type { Trail } from "@/lib/trail";
import type { OwnSubject } from "./similar";

export type { Trail };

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
	| "accounts";
type Named = { id: string; name: string };

export interface Attachment {
	id: number;
	filename: string;
	content_type: string;
	size: number;
	/** An API path that redirects to the image. */
	url: string;
}

/** The browser address of an attachment's API path. */
export const attachmentHref = (url: string) =>
	`${API_BASE_URL}${url.replace(/^\/api(?=\/)/, "")}`;

/** JSON, or multipart once there are images: other values JSON-encoded, nulls left out. */
export function withImages(
	fields: Record<string, unknown>,
	files: readonly File[],
): unknown {
	if (files.length === 0) return fields;
	const form = new FormData();
	for (const [k, v] of Object.entries(fields))
		if (v !== null && v !== undefined)
			form.append(k, typeof v === "string" ? v : JSON.stringify(v));
	for (const f of files) form.append("attachments", f);
	return form;
}

export interface CustomerMessage {
	id: string;
	body: string;
	from: "customer" | "dembrane";
	mine: boolean;
	author_name: string | null;
	created_at: string;
	attachments: Attachment[];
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
	/** The requester has not opened a reply from dembrane yet; false for anyone else, absent from an older API. */
	unread?: boolean;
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

/** One per draft, kept on a retry, so a send that is repeated lands once. */
export function draftId(): string {
	const c = globalThis.crypto;
	if (typeof c.randomUUID === "function") return c.randomUUID();
	// randomUUID needs a secure context; getRandomValues does not.
	const b = c.getRandomValues(new Uint8Array(16));
	b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
	b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
	const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The draft's id was taken by an earlier send of other words: that send did land. */
export const sentBefore = (error: unknown) =>
	errorCode(error) === "support.duplicate_id";

export interface RaiseRequest {
	/** The draft's id; it becomes the ticket's. */
	id: string;
	workspace_id: string | null;
	kind: "request" | "feedback";
	subject: string;
	body: string;
	suggested_category: TicketCategory | null;
	page_url: string | null;
	client: ClientContext;
	trail: Trail | null;
	/** The page it is about, a trail path; the API drops it unless the person can open it. */
	about_path: string | null;
	/** Chosen in the picker, not kept as suggested. */
	about_picked: boolean;
	/** Lets dembrane support join the workspace for 24 hours. */
	offer_access: boolean;
}

export type PlaceKind =
	| "org"
	| "workspace"
	| "project"
	| "conversation"
	| "chat"
	| "report"
	| "canvas"
	| "presentation"
	| "page";

export interface Crumb {
	kind: PlaceKind;
	name: string;
	path: string;
	/** Staff only: false when the staff member viewing cannot open it. */
	open?: boolean;
}

export type ThingKind =
	| "project"
	| "conversation"
	| "chat"
	| "report"
	| "canvas"
	| "presentation";

/** A page about one thing the person can open, named; `path` as asked. */
export interface OpenPlace {
	path: string;
	kind: ThingKind;
	id: string;
	name: string;
	crumbs: Crumb[];
}

const TICKETS = "/v2/support/tickets";
const listKey = ["support", "tickets"] as const;
const ticketKey = (id: string) => ["support", "tickets", id] as const;
const summaryKey = ["support", "summary"] as const;
const subjectsKey = ["support", "subjects"] as const;

/** A page of tickets, newest first; `next` asks for the page after it, null at the end. */
export interface MyTickets {
	tickets: CustomerTicket[];
	more: boolean;
	/** Absent from an older API, which has one page only. */
	next?: string | null;
}

const listed = (qc: QueryClient) =>
	qc
		.getQueryData<InfiniteData<MyTickets>>(listKey)
		?.pages.flatMap((p) => p.tickets);

/** Every page's tickets in order; a ticket on two pages shows once, on the first. */
function allTickets(d: InfiniteData<MyTickets>): CustomerTicket[] {
	const seen = new Set<string>();
	return d.pages
		.flatMap((p) => p.tickets)
		.filter((x) => {
			if (seen.has(x.id)) return false;
			seen.add(x.id);
			return true;
		});
}

/** The person's tickets, a page at a time. */
export const useMyTickets = () =>
	useInfiniteQuery({
		getNextPageParam: (last: MyTickets) => last.next ?? undefined,
		initialPageParam: null as string | null,
		queryFn: ({ pageParam, signal }) =>
			apiJson<MyTickets>(
				pageParam
					? `${TICKETS}?before=${encodeURIComponent(pageParam)}`
					: TICKETS,
				{ signal },
			),
		queryKey: listKey,
		select: allTickets,
	});

/** Polls every `ms` until the answer is a 4xx: a missing or forbidden ticket stays so. Busy (408, 429) still polls. */
export const pollUntilRefused =
	(ms: number) =>
	(q: { state: { error: unknown } }): number | false => {
		const e = q.state.error;
		const refused =
			e instanceof ApiRequestError &&
			e.status >= 400 &&
			e.status < 500 &&
			e.status !== 408 &&
			e.status !== 429;
		return refused ? false : ms;
	};

/** How many of the person's tickets hold a reply they have not opened; polled, and asked again on focus. */
export const useUnreadReplies = () => {
	const qc = useQueryClient();
	const q = useQuery({
		queryFn: ({ signal }) =>
			apiJson<{ unread?: number }>("/v2/support/summary", { signal }),
		queryKey: summaryKey,
		refetchInterval: 3 * 60_000,
		select: (d) => d.unread ?? 0,
	});
	const seen = useRef(q.data);
	useEffect(() => {
		const before = seen.current;
		seen.current = q.data;
		// A new reply: the open list shows it too. Several badges ask once.
		if (before !== undefined && q.data !== undefined && q.data > before)
			qc.invalidateQueries(
				{ exact: true, queryKey: listKey },
				{ cancelRefetch: false },
			);
	}, [q.data, qc]);
	return q;
};

/** The person's own tickets, newest first, for the new-ticket form to find similar ones. */
export const useOwnSubjects = () =>
	useQuery({
		queryFn: ({ signal }) =>
			apiJson<{ tickets: OwnSubject[] }>("/v2/support/subjects", { signal }),
		queryKey: subjectsKey,
		select: (d) => d.tickets,
	});

/** Refetch the person's tickets after one was raised elsewhere (accounts, Give feedback). */
export const useRefreshMyTickets = () => {
	const qc = useQueryClient();
	return () => qc.invalidateQueries({ exact: true, queryKey: listKey });
};

/** An open ticket, asked again every 30s while the tab is visible and on focus, so an answer arrives. */
export const useMyTicket = (id: string) => {
	const qc = useQueryClient();
	return useQuery<CustomerTicket>({
		// No ticket named: the app's crumb asks for one only while a ticket is open.
		enabled: !!id,
		// The list already holds the ticket, so its page draws at once (and its title can glide in).
		placeholderData: () => listed(qc)?.find((x) => x.id === id),
		queryFn: async ({ signal }) => {
			const t = await apiJson<CustomerTicket>(`${TICKETS}/${id}`, { signal });
			// Opening it reads its replies: the badge and the list follow when they knew otherwise.
			const known =
				qc.getQueryData<CustomerTicket>(ticketKey(id)) ??
				listed(qc)?.find((x) => x.id === id);
			if (
				!known ||
				known.unread ||
				known.messages.length !== t.messages.length
			) {
				qc.invalidateQueries({ exact: true, queryKey: summaryKey });
				qc.invalidateQueries({ exact: true, queryKey: listKey });
			}
			return t;
		},
		queryKey: ticketKey(id),
		refetchInterval: pollUntilRefused(30_000),
	});
};

/** Writes to one ticket go one at a time; `onSent` gets what was sent, even after the composer has gone. */
function useTicketChange<V>(
	send: (v: V) => Promise<CustomerTicket>,
	/** The ticket written to, asked again when an earlier send turns out to have landed. */
	ticketId?: string,
	onSent?: (v: V) => void,
) {
	const qc = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: send,
		onError: (e) => {
			if (!sentBefore(e)) return;
			qc.invalidateQueries({ exact: true, queryKey: listKey });
			qc.invalidateQueries({ exact: true, queryKey: subjectsKey });
			if (ticketId)
				qc.invalidateQueries({ exact: true, queryKey: ticketKey(ticketId) });
		},
		onSuccess: async (t, v) => {
			// An older read still on its way would land over the ticket just written.
			await qc.cancelQueries({ exact: true, queryKey: ticketKey(t.id) });
			qc.setQueryData(ticketKey(t.id), t);
			onSent?.(v);
			qc.invalidateQueries({ exact: true, queryKey: listKey });
			qc.invalidateQueries({ exact: true, queryKey: summaryKey });
			qc.invalidateQueries({ exact: true, queryKey: subjectsKey });
		},
		scope: ticketId ? { id: `support-ticket-${ticketId}` } : undefined,
	});
}

type Raise = RaiseRequest & { files: readonly File[] };
type Reply = { id: string; body: string; files: readonly File[] };

export const useRaiseTicket = (onSent?: (sent: Raise) => void) =>
	useTicketChange(
		async ({ files, ...r }: Raise) =>
			apiJson<CustomerTicket>(TICKETS, {
				body: withImages({ ...r }, files),
				confirmation:
					r.offer_access && r.workspace_id ? await confirmAccess() : undefined,
				method: "POST",
			}),
		undefined,
		onSent,
	);

export const useReplyTicket = (id: string, onSent?: (sent: Reply) => void) =>
	useTicketChange(
		(r: Reply) =>
			apiJson<CustomerTicket>(`${TICKETS}/${id}/messages`, {
				body: withImages({ body: r.body, id: r.id }, r.files),
				method: "POST",
			}),
		id,
		onSent,
	);

/** Names the thing pages among these paths; asked once per set while the ask box is open. */
export const usePlaces = (paths: readonly string[]) =>
	useQuery({
		enabled: paths.length > 0,
		gcTime: 0,
		queryFn: ({ signal }) =>
			apiJson<{ places: OpenPlace[] }>("/v2/support/places", {
				body: { paths },
				method: "POST",
				signal,
			}),
		queryKey: ["support", "places", ...paths],
		retry: false,
		select: (d) => d.places ?? [],
		staleTime: Number.POSITIVE_INFINITY,
	});

export const useResolveTicket = (id: string) =>
	useTicketChange<void>(
		() =>
			apiJson<CustomerTicket>(`${TICKETS}/${id}/resolve`, { method: "POST" }),
		id,
	);

export interface FeedbackReport {
	/** The draft's id; it becomes the ticket's. */
	id: string;
	message: string;
	suggested_category: "problem" | "idea";
	workspace_id: string | null;
	project_id: string | null;
	page_url: string | null;
	client: ClientContext;
	trail: Trail | null;
}

export interface FeedbackReported {
	ticket_id: string;
	number: number;
}

type Report = FeedbackReport & { files: readonly File[] };

/** `onSent` gets what was sent, even after the dialog has gone. */
export const useReportFeedback = (onSent?: (sent: Report) => void) => {
	const qc = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: ({ files, ...r }: Report) =>
			apiJson<FeedbackReported>("/v2/feedback/reports", {
				body: withImages({ ...r }, files),
				method: "POST",
			}),
		onError: (e) => {
			if (sentBefore(e))
				qc.invalidateQueries({ exact: true, queryKey: listKey });
		},
		onSuccess: (_, v) => {
			onSent?.(v);
			qc.invalidateQueries({ exact: true, queryKey: listKey });
		},
	});
};
