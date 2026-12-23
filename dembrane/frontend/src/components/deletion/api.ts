import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { apiJson, postJson } from "@/lib/apiJson";

export type ObjectType = "conversation" | "project" | "workspace" | "audio";
export type MetadataMode = "delete" | "anonymise" | "keep";

export interface DeletionSettings {
	grace_days: number;
	/** `report`: nothing is destroyed yet in this environment. */
	mode: "report" | "execute";
	backup_retention_days: number;
}

export interface WorkspaceDeletionSettings extends DeletionSettings {
	metadata_on_destruction: MetadataMode;
}

export interface DeletedItem {
	type: ObjectType;
	id: string;
	name: string | null;
	project_name?: string | null;
	deleted_at: string;
	/** When the time to restore ends; null where nothing will delete it. */
	destroy_after: string | null;
	deleted_by_name: string | null;
	/** Set when the item went in a bulk delete, which can be undone as one. */
	batch_id?: string | null;
	/** A conversation deleted with "Also delete reports that used it" ticked. */
	with_reports?: boolean;
	destroying: boolean;
	/** What goes with a deleted workspace or project. */
	contents?: { projects?: number; conversations: number; reports: number };
}

export interface RecentlyDeletedPage extends DeletionSettings {
	items: DeletedItem[];
	total: number;
	page: number;
	page_size: number;
}

export interface BulkFilters {
	project_ids: string[];
	tag_ids: string[];
	ended_before: string | null;
}

/** What of a project was built partly on data destroyed since. */
export interface DeletionNotices {
	report_ids: number[];
	analysis: boolean;
}

export interface BulkOptions {
	projects: { id: string; name: string | null }[];
	tags: { id: string; text: string | null; project_id: string }[];
}

export interface DestructionRecord {
	id: string;
	batch_id: string;
	object_type: ObjectType;
	object_id: string;
	status: "destroying" | "destroyed";
	requested_by_name: string | null;
	executor: "user" | "schedule" | null;
	executed_by_name: string | null;
	executed_at: string | null;
	backup_expires_at: string | null;
	workspace_name: string | null;
	metadata: { title?: string | null } | null;
}

export interface LogPage {
	records: DestructionRecord[];
	total: number;
	page: number;
	page_size: number;
}

export interface LogFilters {
	from: string | null;
	to: string | null;
	type: ObjectType | null;
}

/** Whose deleted data a screen shows: one workspace's, or a whole organisation's. */
export type Scope = { workspaceId: string } | { orgId: string };

export const scopePath = (scope: Scope) =>
	"workspaceId" in scope
		? `/v2/workspaces/${scope.workspaceId}/deletion`
		: `/v2/orgs/${scope.orgId}/deletion`;

export const deletionKey = (scope: Scope, ...rest: unknown[]) => [
	"v2",
	"deletion",
	scopePath(scope),
	...rest,
];

const query = (params: Record<string, string | number | null>) => {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(params))
		if (value !== null && value !== "") search.set(key, String(value));
	const text = search.toString();
	return text ? `?${text}` : "";
};

export const deletionApi = {
	bulk: (
		workspaceId: string,
		filters: BulkFilters & { confirm_count: number; delete_reports: boolean },
	) =>
		postJson<{ batch_id: string; deleted: number }>(
			`${scopePath({ workspaceId })}/bulk`,
			filters,
		),
	bulkOptions: (workspaceId: string) =>
		apiJson<BulkOptions>(`${scopePath({ workspaceId })}/bulk/options`),
	bulkPreview: (workspaceId: string, filters: BulkFilters) =>
		postJson<{ conversations: number }>(
			`${scopePath({ workspaceId })}/bulk/preview`,
			filters,
		),
	csvUrl: (scope: Scope, filters: LogFilters) =>
		`${API_BASE_URL}${scopePath(scope)}/log.csv${query({ ...filters })}`,
	deletedWorkspaces: (orgId: string) =>
		apiJson<DeletionSettings & { items: DeletedItem[] }>(
			`${scopePath({ orgId })}/workspaces`,
		),
	destroy: (scope: Scope, item: DeletedItem, confirm: string) =>
		"orgId" in scope
			? postJson(`${scopePath(scope)}/workspaces/${item.id}/destroy`, {
					confirm,
				})
			: postJson(`${scopePath(scope)}/destroy`, {
					confirm,
					id: item.id,
					type: item.type,
				}),
	/** What a shorter time to restore destroys, and the name typed to confirm it. */
	gracePreview: (orgId: string, days: number) =>
		apiJson<{ items: number; confirm_word: string }>(
			`${scopePath({ orgId })}/settings/preview?grace_days=${days}`,
		),
	log: (scope: Scope, filters: LogFilters, page: number) =>
		apiJson<LogPage>(`${scopePath(scope)}/log${query({ ...filters, page })}`),
	notices: (projectId: string) =>
		apiJson<DeletionNotices>(`/v2/projects/${projectId}/deletion-notices`),
	orgSettings: (orgId: string) =>
		apiJson<DeletionSettings>(`${scopePath({ orgId })}/settings`),
	recentlyDeleted: (workspaceId: string, page: number) =>
		apiJson<RecentlyDeletedPage>(
			`${scopePath({ workspaceId })}/recently-deleted${query({ page })}`,
		),
	restore: (scope: Scope, item: DeletedItem) =>
		"orgId" in scope
			? postJson(`${scopePath(scope)}/workspaces/${item.id}/restore`, {})
			: postJson(`${scopePath(scope)}/restore`, {
					id: item.id,
					type: item.type,
				}),
	restoreBatch: (workspaceId: string, batchId: string) =>
		postJson<{ restored: number }>(
			`${scopePath({ workspaceId })}/restore-batch`,
			{ batch_id: batchId },
		),
	setGraceDays: (orgId: string, days: number, confirm?: string) =>
		apiJson<DeletionSettings>(`${scopePath({ orgId })}/settings`, {
			body: { confirm, grace_days: days },
			method: "PATCH",
		}),
	setMetadataMode: (workspaceId: string, mode: MetadataMode) =>
		apiJson<WorkspaceDeletionSettings>(
			`${scopePath({ workspaceId })}/settings`,
			{ body: { metadata_on_destruction: mode }, method: "PATCH" },
		),
	statementUrl: (scope: Scope, batchId: string, language: "en" | "nl") =>
		`${API_BASE_URL}${scopePath(scope)}/batches/${batchId}/statement.pdf?lang=${language}`,
	workspaceSettings: (workspaceId: string) =>
		apiJson<WorkspaceDeletionSettings>(
			`${scopePath({ workspaceId })}/settings`,
		),
};

/** The undo window of a workspace; every member may read it. */
export const useWorkspaceDeletionSettings = (workspaceId: string | undefined) =>
	useQuery({
		enabled: Boolean(workspaceId),
		queryFn: () => deletionApi.workspaceSettings(workspaceId as string),
		queryKey: deletionKey({ workspaceId: workspaceId ?? "" }, "settings"),
		staleTime: 60_000,
	});

export const useDeletionNotices = (projectId: string | undefined) =>
	useQuery({
		enabled: Boolean(projectId),
		queryFn: () => deletionApi.notices(projectId as string),
		queryKey: ["v2", "deletion", "notices", projectId],
		staleTime: 60_000,
	});
