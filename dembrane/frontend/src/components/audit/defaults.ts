import type { AuditLogFilters } from "@/components/settings/hooks";

export const DEFAULT_PAGE_SIZE = 25;

export const NO_FILTERS = {
	actions: [] as string[],
	from: "",
	person: null,
	projectId: null,
	to: "",
	workspaceId: null,
} satisfies Omit<AuditLogFilters, "orgId">;
