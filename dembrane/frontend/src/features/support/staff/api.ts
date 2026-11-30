import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/apiJson";
import {
	type ClientContext,
	type Crumb,
	type CustomerMessage,
	type CustomerTicket,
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
	category: TicketCategory | null;
	suggested_category: TicketCategory | null;
	created_at: string;
	updated_at: string;
	first_response_at: string | null;
	resolved_at: string | null;
	/** While it waits on dembrane and is not internal: since the requester's latest public message. */
	waiting_since: string | null;
}

/** A list row: the ticket and a preview of its newest message, notes included. */
export interface InboxListRow extends InboxRow {
	last_message: { body: string; visibility: StaffMessage["visibility"] } | null;
}

export interface StaffMember {
	id: string;
	name: string;
}

export interface StaffMessage extends CustomerMessage {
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
	messages: StaffMessage[];
}

export interface WorkspaceChoice {
	id: string;
	name: string;
	org_name: string;
}

export interface StaffOpenRequest {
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

export interface SupportMetrics {
	months: MonthMetrics[];
	open: Record<Exclude<Queue, "resolved">, number> & {
		/** The longest wait on dembrane now, internal tickets left out. */
		oldest_waiting_since: string | null;
	};
}

const BASE = "/v2/admin/support";
const inboxKey = ["support", "staff", "inbox"] as const;
const ticketKey = (id: string) => ["support", "staff", "ticket", id] as const;
const metricsKey = ["support", "staff", "metrics"] as const;

export interface InboxList {
	tickets: InboxListRow[];
	/** The organisation filtered on; null without a filter or when it does not exist. */
	org: { id: string; name: string } | null;
}

export interface InboxFilter {
	queue: Queue;
	q: string;
	org: string;
	category: CategoryFilter | "";
}

export const useInbox = (
	{ queue, q, org, category }: InboxFilter,
	enabled = true,
) =>
	useQuery({
		enabled,
		queryFn: ({ signal }) =>
			apiJson<InboxList>(
				`${BASE}/tickets?${new URLSearchParams({
					...(q && { q }),
					...(org && { org }),
					...(category && { category }),
					queue,
				})}`,
				{ signal },
			),
		queryKey: [...inboxKey, queue, q, org, category],
	});

export const useSupportMetrics = (months = 6) =>
	useQuery({
		queryFn: ({ signal }) =>
			apiJson<SupportMetrics>(`${BASE}/metrics?months=${months}`, { signal }),
		queryKey: [...metricsKey, months],
	});

export const useStaffTicket = (id: string, enabled = true) =>
	useQuery({
		enabled,
		queryFn: ({ signal }) =>
			apiJson<StaffTicket>(`${BASE}/tickets/${id}`, { signal }),
		queryKey: ticketKey(id),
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

export const usePerson = (email: string) =>
	useQuery({
		enabled: email !== "",
		queryFn: ({ signal }) =>
			apiJson<{ user_id: string; workspaces: WorkspaceChoice[] }>(
				`${BASE}/people?${new URLSearchParams({ email })}`,
				{ signal },
			),
		queryKey: ["support", "staff", "people", email],
		retry: false,
	});

function useStaffChange<V>(send: (v: V) => Promise<StaffTicket>) {
	const qc = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: send,
		onSuccess: (t) => {
			qc.setQueryData(ticketKey(t.id), t);
			qc.invalidateQueries({ queryKey: inboxKey });
			qc.invalidateQueries({ queryKey: metricsKey });
		},
	});
}

export const useStaffOpen = () =>
	useStaffChange((r: StaffOpenRequest) =>
		apiJson<StaffTicket>(`${BASE}/tickets`, { body: r, method: "POST" }),
	);

export const useStaffMessage = (id: string) =>
	useStaffChange(
		({
			files,
			...m
		}: {
			body: string;
			note: boolean;
			resolve: boolean;
			files: readonly File[];
		}) =>
			apiJson<StaffTicket>(`${BASE}/tickets/${id}/messages`, {
				body: withImages(m, files),
				method: "POST",
			}),
	);

export const useStaffResolve = (id: string) =>
	useStaffChange<void>(() =>
		apiJson<StaffTicket>(`${BASE}/tickets/${id}/resolve`, { method: "POST" }),
	);

export const useStaffUpdate = (id: string) =>
	useStaffChange(
		(
			change:
				| { assignee: "me" | string | null }
				| { category: TicketCategory | null },
		) =>
			apiJson<StaffTicket>(`${BASE}/tickets/${id}`, {
				body: change,
				method: "PATCH",
			}),
	);

export type BulkChange =
	| { assignee: "me" | string | null }
	| { category: TicketCategory | null }
	| "resolve";

/** One change to many tickets, each through its own endpoint; the first failure is thrown once all settle. */
export const useStaffBulk = () => {
	const qc = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: async ({
			ids,
			change,
		}: {
			ids: string[];
			change: BulkChange;
		}) => {
			const done = await Promise.allSettled(
				ids.map((id) =>
					change === "resolve"
						? apiJson<StaffTicket>(`${BASE}/tickets/${id}/resolve`, {
								method: "POST",
							})
						: apiJson<StaffTicket>(`${BASE}/tickets/${id}`, {
								body: change,
								method: "PATCH",
							}),
				),
			);
			const failed = done.find((r) => r.status === "rejected");
			if (failed) throw failed.reason;
		},
		onSettled: () => {
			qc.invalidateQueries({ queryKey: inboxKey });
			qc.invalidateQueries({ queryKey: metricsKey });
			qc.invalidateQueries({ queryKey: ["support", "staff", "ticket"] });
		},
	});
};

export const usePlaceTicket = (id: string) =>
	useStaffChange((workspaceId: string) =>
		apiJson<StaffTicket>(`${BASE}/tickets/${id}/place`, {
			body: { workspace_id: workspaceId },
			method: "POST",
		}),
	);
