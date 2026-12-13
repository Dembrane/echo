import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { apiJson } from "@/lib/apiJson";
import { ensureOk } from "@/lib/errors/read";
import type {
	CustomFieldDef,
	CustomFieldValueRecord,
	FieldKind,
	SavedViewRecord,
	ViewLayout,
	ViewState,
} from "./types";

const BASE = "/v2/admin";

async function adminMutateJson<T>(
	path: string,
	method: "PUT" | "DELETE" | "POST" | "PATCH",
	body?: unknown,
): Promise<T> {
	if (method === "POST" || method === "PATCH") {
		return apiJson<T>(path, { body, method });
	}
	const res = await fetch(`${API_BASE_URL}${path}`, {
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

function unwrapArray<T>(
	payload: unknown,
	envelopeKey: "views" | "fields" | "values" | "items",
): T[] {
	if (Array.isArray(payload)) return payload as T[];
	if (payload && typeof payload === "object") {
		const record = payload as Record<string, unknown>;
		if (Array.isArray(record[envelopeKey])) return record[envelopeKey] as T[];
		if (Array.isArray(record.items)) return record.items as T[];
	}
	return [];
}

function unwrapEntity<T>(payload: unknown, key: string): T {
	if (
		payload &&
		typeof payload === "object" &&
		key in (payload as Record<string, unknown>)
	) {
		return (payload as Record<string, T>)[key];
	}
	return payload as T;
}

export const staffViewsKeys = {
	all: ["v2", "admin", "staff-views"] as const,
	fields: (objectKey?: string, includeArchived = false) =>
		[
			"v2",
			"admin",
			"fields",
			objectKey ?? "all",
			includeArchived ? "with-archived" : "active",
		] as const,
	fieldValues: (objectKey: string, entityIds: readonly string[]) =>
		[
			"v2",
			"admin",
			"field-values",
			objectKey,
			[...entityIds].sort().join(","),
		] as const,
	views: (objectKey: string) => ["v2", "admin", "views", objectKey] as const,
};

// ---------------------------------------------------------------------------
// Saved views (/api/v2/admin/views)
// ---------------------------------------------------------------------------

export function useSavedViews(objectKey: string, enabled = true) {
	return useQuery({
		enabled: enabled && Boolean(objectKey),
		queryFn: async () => {
			const q = new URLSearchParams({ object_key: objectKey });
			const res = await apiJson<unknown>(`${BASE}/views?${q}`);
			return unwrapArray<SavedViewRecord>(res, "views");
		},
		queryKey: staffViewsKeys.views(objectKey),
		staleTime: 30_000,
	});
}

export interface CreateSavedViewPayload {
	object_key: string;
	name: string;
	is_shared?: boolean;
	is_default?: boolean;
	position?: number;
	layout?: ViewLayout;
	state: Partial<ViewState> & Record<string, unknown>;
}

export function useCreateSavedView(objectKey: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateSavedViewPayload) => {
			const res = await apiJson<unknown>(`${BASE}/views`, {
				body: {
					is_default: payload.is_default ?? false,
					is_shared: payload.is_shared ?? false,
					layout: payload.layout ?? "table",
					name: payload.name,
					object_key: payload.object_key,
					position: payload.position ?? 0,
					state: payload.state,
				},
				method: "POST",
			});
			return unwrapEntity<SavedViewRecord>(res, "view");
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffViewsKeys.views(objectKey) });
		},
	});
}

export interface UpdateSavedViewPayload {
	id: string;
	name?: string;
	is_shared?: boolean;
	is_default?: boolean;
	position?: number;
	layout?: ViewLayout;
	state?: Partial<ViewState> & Record<string, unknown>;
}

export function useUpdateSavedView(objectKey: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ id, ...patch }: UpdateSavedViewPayload) => {
			const res = await apiJson<unknown>(`${BASE}/views/${id}`, {
				body: patch,
				method: "PATCH",
			});
			return unwrapEntity<SavedViewRecord>(res, "view");
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffViewsKeys.views(objectKey) });
		},
	});
}

export function useDeleteSavedView(objectKey: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (viewId: string) =>
			adminMutateJson<{ deleted?: boolean }>(
				`${BASE}/views/${viewId}`,
				"DELETE",
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffViewsKeys.views(objectKey) });
		},
	});
}

// ---------------------------------------------------------------------------
// Custom field definitions (/api/v2/admin/fields)
// ---------------------------------------------------------------------------

export function useCustomFields(
	objectKey?: string,
	opts?: { includeArchived?: boolean; enabled?: boolean },
) {
	const includeArchived = opts?.includeArchived ?? false;
	const enabled = opts?.enabled ?? true;
	return useQuery({
		enabled,
		queryFn: async () => {
			const q = new URLSearchParams();
			if (objectKey) q.set("object_key", objectKey);
			if (includeArchived) q.set("include_archived", "true");
			const suffix = q.toString() ? `?${q}` : "";
			const res = await apiJson<unknown>(`${BASE}/fields${suffix}`);
			return unwrapArray<CustomFieldDef>(res, "fields");
		},
		queryKey: staffViewsKeys.fields(objectKey, includeArchived),
		staleTime: 60_000,
	});
}

export interface CreateCustomFieldPayload {
	object_key: string;
	slug: string;
	label: string;
	field_type: FieldKind;
	options?: unknown;
	legacy_source?: string | null;
	legacy_property_name?: string | null;
	position?: number;
}

export function useCreateCustomField(objectKey?: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateCustomFieldPayload) => {
			const res = await apiJson<unknown>(`${BASE}/fields`, {
				body: payload,
				method: "POST",
			});
			return unwrapEntity<CustomFieldDef>(res, "field");
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "fields"] });
			if (objectKey) {
				void qc.invalidateQueries({
					queryKey: staffViewsKeys.fields(objectKey),
				});
			}
		},
	});
}

export interface UpdateCustomFieldPayload {
	id: string;
	label?: string;
	options?: unknown;
	position?: number;
	archived_at?: string | null;
}

export function useUpdateCustomField(objectKey?: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ id, ...patch }: UpdateCustomFieldPayload) => {
			const res = await apiJson<unknown>(`${BASE}/fields/${id}`, {
				body: patch,
				method: "PATCH",
			});
			return unwrapEntity<CustomFieldDef>(res, "field");
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "fields"] });
			if (objectKey) {
				void qc.invalidateQueries({
					queryKey: staffViewsKeys.fields(objectKey),
				});
			}
		},
	});
}

export interface SeedLegacyFieldsResponse {
	fields: CustomFieldDef[];
	seeded_count?: number;
	seededCount?: number;
}

export function useSeedLegacyFields(objectKey?: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (body?: { object_key?: string }) => {
			const payload = body ?? (objectKey ? { object_key: objectKey } : {});
			return apiJson<SeedLegacyFieldsResponse>(`${BASE}/fields/seed-legacy`, {
				body: payload,
				method: "POST",
			});
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "fields"] });
		},
	});
}

export interface ImportCustomFieldsRow {
	entity_id: string;
	external_id?: string;
	values: Record<string, unknown>;
}

export interface ImportCustomFieldsPayload {
	object_key: string;
	source: "notion" | "attio" | string;
	auto_create_fields?: boolean;
	rows: ImportCustomFieldsRow[];
}

export interface ImportCustomFieldsResponse {
	object_key?: string;
	source?: string;
	rows_processed?: number;
	values_upserted?: number;
	fields_created?: CustomFieldDef[];
	skipped_slugs?: string[];
	imported_fields?: number;
	imported_values?: number;
	upserted?: number;
	fields?: CustomFieldDef[];
}

export function useImportCustomFields(objectKey?: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: ImportCustomFieldsPayload) =>
			apiJson<ImportCustomFieldsResponse>(`${BASE}/fields/import`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "fields"] });
			void qc.invalidateQueries({
				queryKey: [
					"v2",
					"admin",
					"field-values",
					objectKey ?? variables.object_key,
				],
			});
		},
	});
}

// ---------------------------------------------------------------------------
// Custom field values (/api/v2/admin/field-values)
// ---------------------------------------------------------------------------

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function filterUuidEntityIds(entityIds: readonly string[]): string[] {
	return entityIds.filter((id) => UUID_RE.test(id));
}

export function useCustomFieldValues(
	objectKey: string,
	entityIds: readonly string[],
	enabled = true,
) {
	const validUuidIds = filterUuidEntityIds(entityIds);
	return useQuery({
		enabled: enabled && Boolean(objectKey) && validUuidIds.length > 0,
		queryFn: async () => {
			const q = new URLSearchParams({
				entity_ids: validUuidIds.join(","),
				object_key: objectKey,
			});
			if (validUuidIds.length === 1) {
				q.set("entity_id", validUuidIds[0]);
			}
			const res = await apiJson<unknown>(`${BASE}/field-values?${q}`);
			return unwrapArray<CustomFieldValueRecord>(res, "values");
		},
		queryKey: staffViewsKeys.fieldValues(objectKey, validUuidIds),
		staleTime: 30_000,
	});
}

export interface UpsertCustomFieldValuePayload {
	field_id: string;
	entity_id: string;
	value: unknown;
	external_ref?: string | null;
}

export function useUpsertCustomFieldValue(objectKey: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			field_id: fieldId,
			entity_id: entityId,
			value,
			external_ref,
		}: UpsertCustomFieldValuePayload) => {
			const res = await adminMutateJson<unknown>(
				`${BASE}/field-values/${encodeURIComponent(fieldId)}/${encodeURIComponent(entityId)}`,
				"PUT",
				{ external_ref, value },
			);
			return unwrapEntity<CustomFieldValueRecord>(res, "field_value");
		},
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "field-values", objectKey],
			});
		},
	});
}
