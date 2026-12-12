import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { apiJson } from "@/lib/apiJson";
import { ensureOk } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";

const BASE = "/v2/admin";

async function adminRequestJson<T>(
	path: string,
	method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
	body?: unknown,
): Promise<T> {
	if (method === "GET" || method === "POST" || method === "PATCH") {
		return apiJson<T>(path, { body, method });
	}
	const res = await staffFetch(`${API_BASE_URL}${path}`, {
		body: body !== undefined ? JSON.stringify(body) : undefined,
		credentials: "include",
		headers:
			body !== undefined ? { "Content-Type": "application/json" } : undefined,
		method,
	});
	await ensureOk(res);
	const text = await res.text();
	return (text ? JSON.parse(text) : { ok: true }) as T;
}

export type RoomItemKind =
	| "project"
	| "conversation"
	| "document"
	| "link"
	| "checklist";

export interface SharedWorkspaceRow {
	org_id: string;
	org_name: string;
	org_slug: string | null;
	org_stage: string | null;
	provisioned: boolean;
	workspace_id: string | null;
	workspace_name: string | null;
	created_at: string | null;
	created_by: string | null;
	project_count: number;
	conversation_count: number;
	observer_count: number;
	room_item_count: number;
	total_views: number;
	last_viewed_at: string | null;
	last_viewed_by_email: string | null;
}

export interface SharedWorkspaceSummary {
	provisioned_workspaces: number;
	shared_projects: number;
	shared_conversations: number;
	client_observers: number;
	total_data_room_views: number;
}

export interface SharedWorkspacesListResponse {
	items: SharedWorkspaceRow[];
	summary: SharedWorkspaceSummary;
}

export interface SharedWorkspaceProject {
	id: string;
	name: string;
	status: string | null;
	kind: string | null;
	conversation_count: number;
	updated_at: string | null;
	created_at: string | null;
	pinned_room_item_id: string | null;
}

export interface SharedWorkspaceConversation {
	id: string;
	title: string;
	project_id: string | null;
	project_name: string | null;
	duration_seconds: number | null;
	recorded_at: string | null;
	created_at: string | null;
	has_transcript: boolean;
	pinned_room_item_id: string | null;
}

export interface SharedWorkspaceMember {
	id: string;
	user_id: string | null;
	email: string;
	name: string | null;
	role: string;
	invited_at: string | null;
	joined_at: string | null;
	status: string | null;
}

export interface RoomViewEvent {
	id: string;
	room_item_id: string;
	room_item_title: string | null;
	org_id: string | null;
	viewer_email: string | null;
	viewer_user_id: string | null;
	duration_seconds: number | null;
	viewed_at: string;
}

export interface AccountRoomItem {
	id: string;
	org_id: string;
	deal_id: string | null;
	kind: RoomItemKind;
	title: string;
	description: string | null;
	target_id: string | null;
	external_url: string | null;
	visible_to_client: boolean;
	pinned: boolean;
	position: number;
	view_count: number;
	last_viewed_at: string | null;
	last_viewed_by_email: string | null;
	created_by: string | null;
	created_at: string | null;
	view_events: RoomViewEvent[];
}

export interface OrgSharedWorkspaceDetail {
	org_id: string;
	org_name: string;
	provisioned: boolean;
	workspace: {
		id: string;
		name: string;
		created_at: string | null;
	} | null;
	projects: SharedWorkspaceProject[];
	conversations: SharedWorkspaceConversation[];
	members: SharedWorkspaceMember[];
	room_items: AccountRoomItem[];
	view_events: RoomViewEvent[];
	total_views: number;
}

export interface ProvisionSharedWorkspacePayload {
	orgId: string;
	name?: string;
	auto_invite_org_admins?: boolean;
}

export interface InviteSharedWorkspaceMemberPayload {
	orgId: string;
	email: string;
	role?: "observer" | "member";
	name?: string;
}

export interface CreateRoomItemPayload {
	orgId: string;
	deal_id?: string | null;
	kind: RoomItemKind;
	title: string;
	description?: string | null;
	target_id?: string | null;
	external_url?: string | null;
	visible_to_client?: boolean;
	pinned?: boolean;
	position?: number;
}

export interface UpdateRoomItemPayload {
	orgId: string;
	itemId: string;
	title?: string;
	description?: string | null;
	external_url?: string | null;
	visible_to_client?: boolean;
	pinned?: boolean;
	position?: number;
}

export interface DeleteRoomItemPayload {
	orgId: string;
	itemId: string;
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object"
		? (value as Record<string, unknown>)
		: {};
}

function asString(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

function asBool(value: unknown, fallback = false): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function normalizeSharedWorkspaceRow(raw: unknown): SharedWorkspaceRow {
	const r = asRecord(raw);
	const workspaceObj = asRecord(r.workspace);
	const workspaceId =
		asString(r.workspace_id) ?? asString(workspaceObj.id) ?? null;
	const provisioned = asBool(
		r.provisioned ?? r.is_provisioned,
		Boolean(workspaceId),
	);
	const orgName =
		asString(r.org_name) ??
		asString(r.organisation_name) ??
		asString(r.name) ??
		"Unnamed organisation";

	return {
		conversation_count: asNumber(
			r.conversation_count ?? r.conversations_count ?? r.transcript_count,
		),
		created_at: asString(r.created_at) ?? asString(workspaceObj.created_at),
		created_by: asString(r.created_by),
		last_viewed_at: asString(r.last_viewed_at),
		last_viewed_by_email: asString(r.last_viewed_by_email),
		observer_count: asNumber(
			r.observer_count ?? r.client_observer_count ?? r.members_count,
		),
		org_id: asString(r.org_id) ?? asString(r.id) ?? "",
		org_name: orgName,
		org_slug: asString(r.org_slug),
		org_stage: asString(r.org_stage) ?? asString(r.stage),
		project_count: asNumber(r.project_count ?? r.projects_count),
		provisioned,
		room_item_count: asNumber(r.room_item_count ?? r.room_items_count),
		total_views: asNumber(r.total_views ?? r.views_count ?? r.view_count),
		workspace_id: workspaceId,
		workspace_name:
			asString(r.workspace_name) ??
			asString(workspaceObj.name) ??
			(provisioned ? `dembrane x ${orgName}` : null),
	};
}

function computeSummaryFromRows(
	rows: readonly SharedWorkspaceRow[],
): SharedWorkspaceSummary {
	let provisioned = 0;
	let projects = 0;
	let conversations = 0;
	let observers = 0;
	let views = 0;

	for (const row of rows) {
		if (row.provisioned) provisioned += 1;
		projects += row.project_count;
		conversations += row.conversation_count;
		observers += row.observer_count;
		views += row.total_views;
	}

	return {
		client_observers: observers,
		provisioned_workspaces: provisioned,
		shared_conversations: conversations,
		shared_projects: projects,
		total_data_room_views: views,
	};
}

function normalizeSharedWorkspacesList(
	payload: unknown,
): SharedWorkspacesListResponse {
	let rawList: unknown[] = [];
	if (Array.isArray(payload)) {
		rawList = payload;
	} else {
		const record = asRecord(payload);
		const candidate =
			record.shared_workspaces ??
			record.workspaces ??
			record.items ??
			record.organisations;
		if (Array.isArray(candidate)) {
			rawList = candidate;
		}
	}

	const items = rawList.map(normalizeSharedWorkspaceRow);
	const computed = computeSummaryFromRows(items);
	const rawSummary = asRecord(asRecord(payload).summary);

	return {
		items,
		summary: {
			client_observers: asNumber(
				rawSummary.client_observers ?? rawSummary.observer_count,
				computed.client_observers,
			),
			provisioned_workspaces: asNumber(
				rawSummary.provisioned_workspaces ?? rawSummary.provisioned_count,
				computed.provisioned_workspaces,
			),
			shared_conversations: asNumber(
				rawSummary.shared_conversations ?? rawSummary.conversation_count,
				computed.shared_conversations,
			),
			shared_projects: asNumber(
				rawSummary.shared_projects ?? rawSummary.project_count,
				computed.shared_projects,
			),
			total_data_room_views: asNumber(
				rawSummary.total_data_room_views ?? rawSummary.total_views,
				computed.total_data_room_views,
			),
		},
	};
}

function normalizeViewEvent(
	raw: unknown,
	fallbackItemTitle?: string | null,
): RoomViewEvent {
	const r = asRecord(raw);
	return {
		duration_seconds:
			r.duration_seconds != null ? asNumber(r.duration_seconds) : null,
		id:
			asString(r.id) ??
			`${asString(r.room_item_id) ?? "item"}-${asString(r.viewed_at) ?? ""}`,
		org_id: asString(r.org_id),
		room_item_id: asString(r.room_item_id) ?? "",
		room_item_title:
			asString(r.item_title) ??
			asString(r.room_item_title) ??
			fallbackItemTitle ??
			null,
		viewed_at: asString(r.viewed_at) ?? "",
		viewer_email: asString(r.viewer_email),
		viewer_user_id: asString(r.viewer_user_id),
	};
}

function normalizeRoomItemKind(value: unknown): RoomItemKind {
	switch (value) {
		case "project":
		case "conversation":
		case "document":
		case "link":
		case "checklist":
			return value;
		default:
			return "link";
	}
}

function normalizeRoomItem(raw: unknown): AccountRoomItem {
	const r = asRecord(raw);
	const title = asString(r.title) ?? "Untitled item";
	const rawEvents = Array.isArray(r.view_events) ? r.view_events : [];
	return {
		created_at: asString(r.created_at),
		created_by: asString(r.created_by),
		deal_id: asString(r.deal_id),
		description: asString(r.description),
		external_url: asString(r.external_url),
		id: asString(r.id) ?? "",
		kind: normalizeRoomItemKind(r.kind),
		last_viewed_at: asString(r.last_viewed_at),
		last_viewed_by_email: asString(r.last_viewed_by_email),
		org_id: asString(r.org_id) ?? "",
		pinned: asBool(r.pinned, false),
		position: asNumber(r.position, 0),
		target_id: asString(r.target_id),
		title,
		view_count: asNumber(r.view_count, 0),
		view_events: rawEvents.map((ev) => normalizeViewEvent(ev, title)),
		visible_to_client: asBool(r.visible_to_client, true),
	};
}

function normalizeOrgDetail(
	payload: unknown,
	orgId: string,
): OrgSharedWorkspaceDetail {
	const root = asRecord(payload);
	const nested = asRecord(root.shared_workspace);
	const source = Object.keys(nested).length > 0 ? { ...nested, ...root } : root;

	const workspaceObj = asRecord(source.workspace);
	const workspaceId =
		asString(workspaceObj.id) ?? asString(source.workspace_id) ?? null;
	const orgName =
		asString(source.org_name) ??
		asString(source.organisation_name) ??
		"Organisation";
	const workspaceName =
		asString(workspaceObj.name) ??
		asString(source.workspace_name) ??
		(workspaceId ? `dembrane x ${orgName}` : null);
	const provisioned = asBool(source.provisioned, Boolean(workspaceId));

	const rawProjects = Array.isArray(source.projects) ? source.projects : [];
	const projects: SharedWorkspaceProject[] = rawProjects.map((item) => {
		const p = asRecord(item);
		return {
			conversation_count: asNumber(
				p.conversation_count ?? p.conversations_count,
			),
			created_at: asString(p.created_at),
			id: asString(p.id) ?? "",
			kind: asString(p.kind),
			name: asString(p.name) ?? asString(p.title) ?? "Untitled project",
			pinned_room_item_id: asString(p.pinned_room_item_id),
			status: asString(p.status),
			updated_at: asString(p.updated_at),
		};
	});

	const rawConversations = Array.isArray(source.conversations)
		? source.conversations
		: [];
	const conversations: SharedWorkspaceConversation[] = rawConversations.map(
		(item) => {
			const c = asRecord(item);
			return {
				created_at: asString(c.created_at),
				duration_seconds:
					c.duration_seconds != null ? asNumber(c.duration_seconds) : null,
				has_transcript: asBool(c.has_transcript, true),
				id: asString(c.id) ?? "",
				pinned_room_item_id: asString(c.pinned_room_item_id),
				project_id: asString(c.project_id),
				project_name: asString(c.project_name),
				recorded_at: asString(c.recorded_at) ?? asString(c.created_at),
				title: asString(c.title) ?? asString(c.name) ?? "Call recording",
			};
		},
	);

	const rawMembers = Array.isArray(source.members)
		? source.members
		: Array.isArray(source.observers)
			? source.observers
			: [];
	const members: SharedWorkspaceMember[] = rawMembers.map((item, idx) => {
		const m = asRecord(item);
		const email = asString(m.email) ?? "";
		return {
			email,
			id: asString(m.id) ?? asString(m.user_id) ?? `${email}-${idx}`,
			invited_at: asString(m.invited_at),
			joined_at: asString(m.joined_at),
			name: asString(m.name),
			role: asString(m.role) ?? "observer",
			status: asString(m.status),
			user_id: asString(m.user_id),
		};
	});

	const rawRoomItems = Array.isArray(source.room_items)
		? source.room_items
		: Array.isArray(source.items)
			? source.items
			: [];
	const roomItems = rawRoomItems.map(normalizeRoomItem);

	const itemTitleById = new Map<string, string>();
	for (const item of roomItems) {
		itemTitleById.set(item.id, item.title);
	}

	const topEventsRaw = Array.isArray(source.view_events)
		? source.view_events
		: Array.isArray(source.recent_views)
			? source.recent_views
			: [];

	const combinedEvents =
		topEventsRaw.length > 0
			? topEventsRaw.map((ev) => {
					const r = asRecord(ev);
					const itemId = asString(r.room_item_id) ?? "";
					return normalizeViewEvent(ev, itemTitleById.get(itemId) ?? null);
				})
			: roomItems.flatMap((item) => item.view_events);

	combinedEvents.sort((a, b) => b.viewed_at.localeCompare(a.viewed_at));

	const computedTotalViews = roomItems.reduce(
		(acc, item) => acc + item.view_count,
		0,
	);

	return {
		conversations,
		members,
		org_id: asString(source.org_id) ?? orgId,
		org_name: orgName,
		projects,
		provisioned,
		room_items: roomItems,
		total_views: asNumber(source.total_views, computedTotalViews),
		view_events: combinedEvents,
		workspace: workspaceId
			? {
					created_at:
						asString(workspaceObj.created_at) ?? asString(source.created_at),
					id: workspaceId,
					name: workspaceName ?? `dembrane x ${orgName}`,
				}
			: null,
	};
}

export const sharedWorkspacesKeys = {
	all: ["v2", "admin", "shared-workspaces"] as const,
	detail: (orgId: string, dealId?: string) =>
		[
			"v2",
			"admin",
			"shared-workspaces",
			"org",
			orgId,
			dealId ?? "all",
		] as const,
	list: (includeUnprovisioned: boolean) =>
		[
			"v2",
			"admin",
			"shared-workspaces",
			"list",
			includeUnprovisioned ? "all" : "provisioned",
		] as const,
};

export function useSharedWorkspaces(includeUnprovisioned = true) {
	return useQuery({
		queryFn: async () => {
			const q = new URLSearchParams();
			if (includeUnprovisioned) q.set("include_unprovisioned", "true");
			const suffix = q.toString() ? `?${q}` : "";
			const res = await apiJson<unknown>(`${BASE}/shared-workspaces${suffix}`);
			return normalizeSharedWorkspacesList(res);
		},
		queryKey: sharedWorkspacesKeys.list(includeUnprovisioned),
		staleTime: 30_000,
	});
}

export function useOrgSharedWorkspace(orgId: string, dealId?: string) {
	return useQuery({
		enabled: Boolean(orgId),
		queryFn: async () => {
			const q = new URLSearchParams();
			if (dealId) q.set("deal_id", dealId);
			const suffix = q.toString() ? `?${q}` : "";
			const res = await apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/shared-workspace${suffix}`,
			);
			return normalizeOrgDetail(res, orgId);
		},
		queryKey: sharedWorkspacesKeys.detail(orgId, dealId),
		staleTime: 15_000,
	});
}

export function useProvisionSharedWorkspace() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			orgId,
			name,
			auto_invite_org_admins = true,
		}: ProvisionSharedWorkspacePayload) => {
			const res = await apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/shared-workspace`,
				{
					body: {
						auto_invite_org_admins,
						...(name?.trim() ? { name: name.trim() } : {}),
					},
					method: "POST",
				},
			);
			return normalizeOrgDetail(res, orgId);
		},
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({ queryKey: sharedWorkspacesKeys.all });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "shared-workspaces", "org", variables.orgId],
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "crm", "organisations"],
			});
		},
	});
}

export interface JoinSharedWorkspaceStaffPayload {
	orgId: string;
}

export interface JoinSharedWorkspaceStaffResult {
	ok: boolean;
	org_id: string | null;
	workspace_id: string | null;
	workspace_url: string | null;
	created: boolean;
}

export function useJoinSharedWorkspaceAsStaff() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			orgId,
		}: JoinSharedWorkspaceStaffPayload): Promise<JoinSharedWorkspaceStaffResult> => {
			const res = await apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/shared-workspace/join-staff`,
				{
					body: {},
					method: "POST",
				},
			);
			const r = asRecord(res);
			const workspaceId = asString(r.workspace_id);
			return {
				created: asBool(r.created, false),
				ok: asBool(r.ok, true),
				org_id: asString(r.org_id),
				workspace_id: workspaceId,
				workspace_url:
					asString(r.workspace_url) ??
					(workspaceId ? `/w/${workspaceId}` : null),
			};
		},
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({ queryKey: sharedWorkspacesKeys.all });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "shared-workspaces", "org", variables.orgId],
			});
		},
	});
}

export function useInviteSharedWorkspaceMember() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			orgId,
			email,
			role = "observer",
			name,
		}: InviteSharedWorkspaceMemberPayload) =>
			apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/shared-workspace/members`,
				{
					body: {
						email: email.trim(),
						role,
						...(name?.trim() ? { name: name.trim() } : {}),
					},
					method: "POST",
				},
			),
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({ queryKey: sharedWorkspacesKeys.all });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "shared-workspaces", "org", variables.orgId],
			});
		},
	});
}

export function useCreateRoomItem() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			orgId,
			...payload
		}: CreateRoomItemPayload): Promise<AccountRoomItem> => {
			const res = await apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/room-items`,
				{
					body: payload,
					method: "POST",
				},
			);
			const r = asRecord(res);
			return normalizeRoomItem(r.item ?? r.room_item ?? res);
		},
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({ queryKey: sharedWorkspacesKeys.all });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "shared-workspaces", "org", variables.orgId],
			});
		},
	});
}

export function useUpdateRoomItem() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			orgId,
			itemId,
			...patch
		}: UpdateRoomItemPayload): Promise<AccountRoomItem> => {
			const res = await apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/room-items/${encodeURIComponent(itemId)}`,
				{
					body: patch,
					method: "PATCH",
				},
			);
			const r = asRecord(res);
			return normalizeRoomItem(r.item ?? r.room_item ?? res);
		},
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({ queryKey: sharedWorkspacesKeys.all });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "shared-workspaces", "org", variables.orgId],
			});
		},
	});
}

export function useDeleteRoomItem() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ orgId, itemId }: DeleteRoomItemPayload) =>
			adminRequestJson<{ deleted?: boolean }>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/room-items/${encodeURIComponent(itemId)}`,
				"DELETE",
			),
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({ queryKey: sharedWorkspacesKeys.all });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "shared-workspaces", "org", variables.orgId],
			});
		},
	});
}
