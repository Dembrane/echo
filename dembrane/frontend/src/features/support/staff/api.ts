import {
	infiniteQueryOptions,
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { apiJson } from "@/lib/apiJson";
import { errorCode } from "@/lib/errors/read";
import {
	type ClientContext,
	type Crumb,
	type CustomerMessage,
	type CustomerTicket,
	pollUntilRefused,
	type ThingKind,
	type TicketCategory,
	type TicketSource,
	type TicketStatus,
	type Trail,
	withImages,
} from "../api";

export type Queue =
	| "unassigned"
	| "mine"
	| "waiting_on_dembrane"
	| "answered"
	| "all"
	| "resolved";

/** A staff category, or "none" for not set. */
export type CategoryFilter = TicketCategory | "none";

export interface InboxRow {
	id: string;
	number: number;
	subject: string;
	status: TicketStatus;
	kind: CustomerTicket["kind"];
	scope: CustomerTicket["scope"];
	source: TicketSource;
	org_id: string | null;
	org_name: string | null;
	workspace_id: string | null;
	workspace_name: string | null;
	requester_user_id: string | null;
	requester_email: string | null;
	/** Null once the requester is gone. */
	requester_name: string | null;
	opened_by: string | null;
	assignee_user_id: string | null;
	assignee_name: string | null;
	/** Their avatar file id; absent from an older API. */
	assignee_avatar?: string | null;
	category: TicketCategory | null;
	suggested_category: TicketCategory | null;
	created_at: string;
	updated_at: string;
	first_response_at: string | null;
	resolved_at: string | null;
	/** While it waits on dembrane and is not internal: since the requester's latest public message. */
	waiting_since: string | null;
}

/** A ticket and a short preview of the newest public message. */
export interface InboxListRow extends InboxRow {
	last_message: { body: string; visibility: StaffMessage["visibility"] } | null;
}

export interface StaffMember {
	id: string;
	name: string;
	/** Their avatar file id; absent from an older API. */
	avatar?: string | null;
}

export interface StaffMessage extends CustomerMessage {
	/** The author's avatar file id; absent from an older API. */
	author_avatar?: string | null;
	visibility: "public" | "internal_note";
}

export type { Crumb, PlaceKind } from "../api";

export interface StaffTicket extends InboxRow {
	page_url: string | null;
	came_from: Crumb[];
	client: ClientContext | null;
	/** What the customer said it is about, named now; crumbs empty once it is gone. */
	about: {
		kind: ThingKind;
		id: string;
		path: string;
		/** Chosen in the picker; false when the suggested one was kept. */
		picked: boolean;
		crumbs: Crumb[];
	} | null;
	/** Pages visited before raising, oldest first, each named now. */
	trail: {
		pages: (Trail["pages"][number] & { crumbs: Crumb[] })[];
		errors: Trail["errors"];
	} | null;
	page_context: string | null;
	mcp_client: string | null;
	/** Until when the customer's offer lets staff join the workspace; absent from an older API. */
	support_access_until?: string | null;
	messages: StaffMessage[];
	/** Bumped by every write; a write naming an older one is refused. */
	version: number;
}

export interface WorkspaceChoice {
	id: string;
	name: string;
	org_name: string;
}

export interface StaffOpenRequest {
	/** Client id: a resend opens one ticket. */
	id: string;
	internal: boolean;
	requester_email: string | null;
	workspace_id: string | null;
	subject: string;
	body: string;
}

export interface MonthMetrics {
	/** UTC calendar month, YYYY-MM. */
	month: string;
	opened: number;
	resolved: number;
	median_first_response_minutes: number | null;
	median_resolve_minutes: number | null;
	top_categories: { category: TicketCategory | null; count: number }[];
}

/** One staff member's tickets: resolved in the window and open now. */
export interface StaffTicketMetrics {
	staff_user_id: string | null;
	staff_name: string;
	resolved_count: number;
	open_count: number;
	avg_first_reply_minutes: number | null;
}

/** One organisation's ticket volume and SLA breaches. */
export interface OrgTicketMetrics {
	org_id: string | null;
	org_name: string;
	total_tickets: number;
	open_tickets: number;
	breached_sla: number;
}

/** SLA met and breached per UTC calendar month, YYYY-MM. */
export interface SlaTrendPoint {
	month: string;
	met: number;
	breached: number;
	opened: number;
	resolved: number;
}

export interface SupportMetrics {
	months: MonthMetrics[];
	open: Record<Exclude<Queue, "resolved">, number> & {
		/** The longest wait on dembrane now, internal tickets left out. */
		oldest_waiting_since: string | null;
	};
	/** Absent from servers that predate the insights; read as empty. */
	by_staff?: StaffTicketMetrics[];
	by_org?: OrgTicketMetrics[];
	sla_trend?: SlaTrendPoint[];
}

const BASE = "/v2/admin/support";
const inboxKey = ["support", "staff", "inbox"] as const;
const ticketsKey = ["support", "staff", "ticket"] as const;
export const ticketKey = (id: string) => [...ticketsKey, id] as const;
const metricsKey = ["support", "staff", "metrics"] as const;

/** Staff see new tickets and replies without reloading, while the tab is visible. */
const LIVE = 30_000;

/** Asks the inbox, its counts and the open ticket again, as after a while away. */
export function useRefreshSupport() {
	const qc = useQueryClient();
	return () => {
		for (const queryKey of [inboxKey, metricsKey, ticketsKey])
			qc.refetchQueries({ queryKey, type: "active" }, { cancelRefetch: false });
	};
}

export interface InboxList {
	tickets: InboxListRow[];
	/** The organisation filtered on; null without a filter or when it does not exist. */
	org: { id: string; name: string } | null;
	/** More tickets match than the list carries. */
	more: boolean;
	/** Where the next page starts; null at the end. */
	next: string | null;
}

export interface InboxFilter {
	queue: Queue;
	q: string;
	org: string;
	category: CategoryFilter | "";
}

/** Fetch one inbox page at a time. */
export const inboxQuery = ({ queue, q, org, category }: InboxFilter) =>
	infiniteQueryOptions({
		gcTime: 0,
		// An older API sends no `next`: the list then ends at its first page.
		getNextPageParam: (last: InboxList) => last.next ?? null,
		initialPageParam: "",
		queryFn: ({ pageParam, signal }) =>
			apiJson<InboxList>(
				`${BASE}/tickets?${new URLSearchParams({
					...(q && { q }),
					...(org && { org }),
					...(category && { category }),
					queue,
					...(pageParam && { before: pageParam }),
				})}`,
				{ signal },
			).then((page) => ({
				...page,
				// Strip older servers' private previews before caching a list.
				tickets: page.tickets.map((ticket) =>
					ticket.last_message &&
					(ticket.last_message.visibility !== "public" ||
						ticket.scope === "internal" ||
						ticket.kind === "internal" ||
						!["app", "feedback", "assistant", "mcp", "accounts"].includes(
							ticket.source,
						))
						? { ...ticket, last_message: null }
						: ticket,
				),
			})),
		queryKey: [...inboxKey, queue, q, org, category],
	});

/** The list page by page; `data` is every page so far as one list. */
export const useInbox = (filter: InboxFilter, enabled = true) =>
	useInfiniteQuery({
		...inboxQuery(filter),
		enabled,
		// Replaying every page while someone reads an old case would consume their
		// account limit in the background. Only the current queue needs live updates.
		refetchInterval: (query) =>
			filter.q ||
			filter.queue === "resolved" ||
			(query.state.data?.pages.length ?? 0) > 1
				? false
				: pollUntilRefused(LIVE)(query),
		// A ticket that moved up while paging is on two pages: it shows once, where it is now.
		select: ({ pages }) => {
			const seen = new Set<string>();
			const tickets = pages
				.flatMap((p) => p.tickets)
				.filter((x) => !seen.has(x.id) && !!seen.add(x.id));
			return { ...(pages.at(-1) as InboxList), tickets };
		},
	});

export type InboxQuery = ReturnType<typeof useInbox>;

export const useSupportMetrics = (months = 6) =>
	useQuery({
		queryFn: ({ signal }) =>
			apiJson<SupportMetrics>(`${BASE}/metrics?months=${months}`, { signal }),
		queryKey: [...metricsKey, months],
		refetchInterval: LIVE,
	});

export const useStaffTicket = (id: string, enabled = true) =>
	useQuery({
		enabled,
		gcTime: 0,
		queryFn: ({ signal }) =>
			apiJson<StaffTicket>(`${BASE}/tickets/${id}`, { signal }),
		queryKey: ticketKey(id),
		refetchInterval: pollUntilRefused(LIVE),
	});

/** Everyone a ticket can be assigned to, by name. */
export const useStaffList = () =>
	useQuery({
		queryFn: ({ signal }) =>
			apiJson<{ staff: StaffMember[] }>(`${BASE}/staff`, { signal }),
		queryKey: ["support", "staff", "members"],
		select: (d) => d.staff,
		staleTime: 5 * 60_000,
	});

export const usePersonWorkspaces = (userId: string | null) =>
	useQuery({
		enabled: userId !== null,
		queryFn: ({ signal }) =>
			apiJson<{ workspaces: WorkspaceChoice[] }>(
				`${BASE}/people/${userId}/workspaces`,
				{ signal },
			),
		queryKey: ["support", "staff", "people", userId, "workspaces"],
		select: (d) => d.workspaces,
	});

/** Someone staff can open a ticket for, with the workspaces they reach by org. */
export interface PersonMatch {
	user_id: string;
	email: string | null;
	name: string | null;
	orgs: {
		id: string;
		name: string;
		workspaces: { id: string; name: string }[];
	}[];
}

/** People whose email, name, org or workspace name holds `q`; asks from two characters. */
export const usePeopleSearch = (q: string) =>
	useQuery({
		enabled: q.length >= 2,
		queryFn: ({ signal }) =>
			apiJson<{ people: PersonMatch[]; more: boolean }>(
				`${BASE}/people?${new URLSearchParams({ q })}`,
				{ signal },
			),
		queryKey: ["support", "staff", "people", "search", q],
		retry: false,
	});

/** Writes to one ticket go one at a time, each on the version the one before returned. */
function useStaffChange<V>(
	send: (v: V, version: number | undefined) => Promise<StaffTicket>,
	/** The ticket written to; refetched when the write is refused as stale. */
	ticketId?: string,
	onSent?: (v: V) => void,
) {
	const qc = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: (v: V) =>
			send(
				v,
				ticketId
					? qc.getQueryData<StaffTicket>(ticketKey(ticketId))?.version
					: undefined,
			),
		onError: (e) => {
			const code = errorCode(e);
			// Stale, or sent before under this id: show what the ticket holds now.
			if (
				ticketId &&
				(code === "support.ticket_changed" || code === "support.duplicate_id")
			)
				qc.invalidateQueries({ queryKey: ticketKey(ticketId) });
		},
		onSuccess: async (t, v) => {
			// A refresh asked before this write would answer with the ticket as it was.
			await qc.cancelQueries({ queryKey: ticketKey(t.id) });
			qc.setQueryData(ticketKey(t.id), t);
			qc.invalidateQueries({ queryKey: inboxKey });
			qc.invalidateQueries({ queryKey: metricsKey });
			onSent?.(v);
		},
		scope: ticketId ? { id: `support-staff-ticket-${ticketId}` } : undefined,
	});
}

export const useStaffOpen = () =>
	useStaffChange((r: StaffOpenRequest) =>
		apiJson<StaffTicket>(`${BASE}/tickets`, { body: r, method: "POST" }),
	);

export interface StaffMessageSend {
	/** The draft's own id: a retry sends the same one, so it posts once. */
	id: string;
	body: string;
	note: boolean;
	resolve: boolean;
	files: readonly File[];
}

/** `onSent` runs even when the composer has gone, e.g. staff opened another ticket mid-send. */
export const useStaffMessage = (
	id: string,
	onSent?: (sent: StaffMessageSend) => void,
) =>
	useStaffChange(
		({ files, ...m }: StaffMessageSend, version) =>
			apiJson<StaffTicket>(`${BASE}/tickets/${id}/messages`, {
				body: withImages({ ...m, version }, files),
				method: "POST",
			}),
		id,
		onSent,
	);

export const useStaffUpdate = (id: string) =>
	useStaffChange(
		(
			change:
				| { assignee: "me" | string | null }
				| { category: TicketCategory | null },
			version,
		) =>
			apiJson<StaffTicket>(`${BASE}/tickets/${id}`, {
				body: { ...change, version },
				method: "PATCH",
			}),
		id,
	);

export const usePlaceTicket = (id: string) =>
	useStaffChange(
		(v: { workspace_id: string }, version) =>
			apiJson<StaffTicket>(`${BASE}/tickets/${id}/place`, {
				body: { ...v, version },
				method: "POST",
			}),
		id,
	);
