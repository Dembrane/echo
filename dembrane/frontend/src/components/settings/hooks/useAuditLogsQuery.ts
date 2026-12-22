import { useLingui } from "@lingui/react";
import {
	keepPreviousData,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api";

/** A setting a change altered: what it was and what it is. */
export interface AuditLogChange {
	field: string;
	from: string | number | boolean | null | string[];
	to: string | number | boolean | null | string[];
}

export interface AuditLogEntry {
	id: number;
	event_id: string;
	timestamp: string;
	action: string;
	/** The action in your language; the code where it has no words. */
	action_label: string;
	object_type: string | null;
	/** The kind of object in your language. */
	object_label: string | null;
	object_id: string | null;
	/** What the object is called; null when it has no name or is gone without one. */
	object_name: string | null;
	/** Only a change of settings has any. */
	changes?: AuditLogChange[];
	/** The organisation whose trail holds the entry. */
	org_id: string | null;
	result: "ok" | "denied" | "failed";
	status: number;
	ip: string | null;
	user_agent: string | null;
	actor: {
		id: string | null;
		email: string | null;
		/** dembrane staff, named without an address to an organisation's admins. */
		name: string | null;
		kind: "user" | "participant" | "staff" | "agent" | "system";
	};
	workspace_id: string | null;
	workspace_name: string | null;
	project_id: string | null;
	project_name: string | null;
}

export interface AuditLogFilters {
	/** The organisation whose whole trail to show; null for your own actions. */
	orgId: string | null;
	/** Calendar days in your own time zone, as YYYY-MM-DD; empty for no limit. */
	from: string;
	to: string;
	person: string | null;
	actions: string[];
	workspaceId: string | null;
	projectId: string | null;
}

export interface AuditLogQueryResult {
	has_more: boolean;
	items: AuditLogEntry[];
	next_cursor: number | null;
}

export interface AuditLogOption {
	count: number;
	label?: string;
	value: string;
}

export interface AuditLogMetadata {
	/** The organisations whose whole trail you can read. */
	organisations: { id: string; name: string }[];
	actions: AuditLogOption[];
	people: AuditLogOption[];
	workspaces: AuditLogOption[];
	projects: AuditLogOption[];
}

export interface AuditRetentionPreview {
	entries: number;
	before: string;
	/** The organisation's name, typed to confirm. */
	confirm_word: string;
}

export interface AuditRetention {
	months: number;
	hold_until: string | null;
	min_months: number;
	max_months: number;
	hold_months: number;
}

export type AuditLogExportFormat = "csv" | "json";

const BASE = "/user-settings/audit-logs";

/** The start of a local day, as the moment the API filters on. */
const dayStart = (day: string, offsetDays = 0) => {
	const [y, m, d] = day.split("-").map(Number);
	if (!y || !m || !d) return undefined;
	return new Date(y, m - 1, d + offsetDays).toISOString();
};

export const auditFilterParams = (f: AuditLogFilters) => ({
	actions: f.actions.join(",") || undefined,
	from: dayStart(f.from),
	org_id: f.orgId ?? undefined,
	person: f.person ?? undefined,
	project_id: f.projectId ?? undefined,
	// The API's end is exclusive: the whole of the last day counts.
	to: dayStart(f.to, 1),
	workspace_id: f.workspaceId ?? undefined,
});

export const useAuditLogsQuery = (args: {
	cursor: number | null;
	filters: AuditLogFilters;
	pageSize: number;
	sortDirection: "asc" | "desc";
	enabled: boolean;
}) => {
	const { locale } = useLingui().i18n;
	return useQuery({
		enabled: args.enabled,
		placeholderData: keepPreviousData,
		queryFn: () =>
			api.get<unknown, AuditLogQueryResult>(BASE, {
				params: {
					...auditFilterParams(args.filters),
					cursor: args.cursor ?? undefined,
					language: locale,
					page_size: args.pageSize,
					sort: args.sortDirection,
				},
			}),
		queryKey: ["settings", "auditLogs", "list", locale, args],
	});
};

export const useAuditLogMetadata = (orgId: string | null, enabled = true) => {
	const { locale } = useLingui().i18n;
	return useQuery({
		enabled,
		queryFn: () =>
			api.get<unknown, AuditLogMetadata>(`${BASE}/options`, {
				params: { language: locale, org_id: orgId ?? undefined },
			}),
		queryKey: ["settings", "auditLogs", "metadata", locale, orgId],
		staleTime: 5 * 60 * 1000,
	});
};

export const useAuditLogsExport = () => {
	const { locale } = useLingui().i18n;
	return useMutation({
		mutationFn: async (args: {
			filters: AuditLogFilters;
			format: AuditLogExportFormat;
		}) => {
			const blob = await api.get<unknown, Blob>(`${BASE}/export`, {
				params: {
					...auditFilterParams(args.filters),
					format: args.format,
					language: locale,
				},
				responseType: "blob",
			});
			const stamp = new Date().toISOString().replace(/[:.]/g, "-");
			return { blob, filename: `audit-logs-${stamp}.${args.format}` };
		},
	});
};

const retentionPath = (orgId: string) => `/v2/orgs/${orgId}/audit-retention`;

export const useAuditRetention = (orgId: string | null) =>
	useQuery({
		enabled: !!orgId,
		queryFn: () =>
			api.get<unknown, AuditRetention>(retentionPath(orgId as string)),
		queryKey: ["settings", "auditLogs", "retention", orgId],
	});

/** What keeping `months` months would remove, read when its dialog opens. */
export const useAuditRetentionPreview = (
	orgId: string,
	months: number | null,
) =>
	useQuery({
		enabled: months !== null,
		gcTime: 0,
		meta: { errorToast: false },
		queryFn: () =>
			api.get<unknown, AuditRetentionPreview>(
				`${retentionPath(orgId)}/preview?months=${months}`,
			),
		queryKey: ["settings", "auditLogs", "retention", orgId, "preview", months],
		staleTime: 0,
	});

export const useSetAuditRetention = () => {
	const queryClient = useQueryClient();
	return useMutation({
		// The select shows its failure as a toast, the dialog in place.
		meta: { errorToast: false },
		mutationFn: (args: { orgId: string; months: number; confirm?: string }) =>
			api.put<unknown, AuditRetention>(retentionPath(args.orgId), {
				confirm: args.confirm,
				months: args.months,
			}),
		onSuccess: (data, args) => {
			queryClient.setQueryData(
				["settings", "auditLogs", "retention", args.orgId],
				data,
			);
		},
	});
};
