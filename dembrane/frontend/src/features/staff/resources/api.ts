import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { ApiRequestError, ensureOk } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";

// Staff resources SSOT and org data room curation (OPTION-A contract, sections 1, 2 and 5).

export const RESOURCE_TYPES = [
	"legal",
	"assessment",
	"checklist",
	"security",
	"commercial",
	"template",
] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export const RESOURCE_VISIBILITIES = [
	"public",
	"room_member",
	"org_specific",
	"staff_only",
] as const;
export type ResourceVisibility = (typeof RESOURCE_VISIBILITIES)[number];

export const RESOURCE_LOCALES = ["en", "nl", "de", "fr"] as const;
export type ResourceLocale = (typeof RESOURCE_LOCALES)[number];

export const PUBLIC_SECTIONS = [
	"legal",
	"assessments",
	"security",
	"templates",
] as const;
export type PublicSection = (typeof PUBLIC_SECTIONS)[number];

/** Buyer-committee personas, identical to `account_room_person.labels`. */
export const ROOM_LABELS = [
	"go_ahead",
	"rollout",
	"it_security",
	"privacy_ai",
	"contract_purchasing",
	"staff_stakeholders",
] as const;
export type RoomLabel = (typeof ROOM_LABELS)[number];

export interface GitMirrorStatus {
	enabled: boolean;
	repo_dir: string | null;
	branch: string | null;
	preview_base_url: string | null;
}

export interface ResourceCurrentVersion {
	id: string;
	version: string;
	title: string;
	summary: string;
	effective_date: string | null;
	sha256: string;
	published_at: string;
	published_by_email: string | null;
	release_notes: string;
	git_commit_sha: string | null;
	git_mirror_path: string | null;
}

export interface ResourceLocaleSummary {
	locale: ResourceLocale;
	has_draft: boolean;
	draft_title: string | null;
	draft_planned_version: string | null;
	draft_updated_at: string | null;
	current_version: ResourceCurrentVersion | null;
	version_count: number;
	has_unpublished_changes: boolean;
}

export interface AdminResourceSummary {
	id: string;
	slug: string;
	resource_type: ResourceType;
	visibility: ResourceVisibility;
	org_id: string | null;
	org_name: string | null;
	audiences: string[];
	compliance_frameworks: string[];
	owner_email: string;
	contract_signable: boolean;
	default_in_room: boolean;
	publish_to_trust_page: boolean;
	public_section: PublicSection;
	sort_order: number;
	archived: boolean;
	updated_at: string;
	locales: ResourceLocaleSummary[];
}

export interface ResourceDraft {
	locale: ResourceLocale;
	title: string;
	summary: string;
	body_markdown: string;
	planned_version: string;
	planned_effective_date: string | null;
	release_notes: string;
	updated_at: string;
}

export interface ResourceVersion {
	id: string;
	locale: ResourceLocale;
	version: string;
	title: string;
	summary: string;
	body_markdown: string;
	rendered_html: string;
	sha256: string;
	effective_date: string | null;
	release_notes: string;
	published_by_email: string | null;
	published_at: string;
	git_mirror_repo: string | null;
	git_mirror_branch: string | null;
	git_mirror_path: string | null;
	git_commit_sha: string | null;
	git_commit_message: string | null;
	is_current: boolean;
}

export interface AdminResourceDetail extends AdminResourceSummary {
	drafts: Record<string, ResourceDraft>;
	versions: ResourceVersion[];
}

export interface GitHistoryEntry {
	sha: string;
	short_sha: string;
	date: string;
	author: string;
	subject: string;
	files: string[];
}

export interface AdminResourceListResponse {
	resources: AdminResourceSummary[];
	git_mirror: GitMirrorStatus;
}

export interface AdminResourceDetailResponse {
	resource: AdminResourceDetail;
	git_history: GitHistoryEntry[];
	git_mirror: GitMirrorStatus;
}

export interface ResourceListFilters {
	resource_type?: ResourceType | null;
	visibility?: ResourceVisibility | null;
	audience?: string | null;
	org_id?: string | null;
	include_archived?: boolean;
	q?: string;
}

export interface DraftPayload {
	title: string;
	summary?: string;
	body_markdown: string;
	planned_version?: string;
	planned_effective_date?: string | null;
	release_notes?: string;
}

export interface CreateResourcePayload {
	slug: string;
	resource_type: ResourceType;
	visibility: ResourceVisibility;
	org_id?: string | null;
	audiences: string[];
	compliance_frameworks?: string[];
	owner_email?: string;
	contract_signable?: boolean;
	default_in_room?: boolean;
	publish_to_trust_page?: boolean;
	public_section?: PublicSection;
	sort_order?: number;
	initial_draft: DraftPayload & { locale: ResourceLocale };
}

export type ResourceMetadataPatch = Partial<
	Pick<
		AdminResourceSummary,
		| "resource_type"
		| "visibility"
		| "org_id"
		| "audiences"
		| "compliance_frameworks"
		| "owner_email"
		| "contract_signable"
		| "default_in_room"
		| "publish_to_trust_page"
		| "public_section"
		| "sort_order"
		| "archived"
	>
>;

export interface PublishPayload {
	locale: ResourceLocale;
	version?: string;
	effective_date?: string | null;
	release_notes?: string;
	mirror_to_git?: boolean;
}

export interface PublishResult {
	version: ResourceVersion;
	git_mirror_result: {
		mirrored: boolean;
		commit_sha: string | null;
		path: string | null;
		error: string | null;
	};
}

export interface ResourceDiffLine {
	type: "context" | "add" | "remove";
	text: string;
	old_line: number | null;
	new_line: number | null;
}

export interface ResourceDiff {
	from_label: string;
	to_label: string;
	added_lines: number;
	removed_lines: number;
	lines: ResourceDiffLine[];
}

/** The public manifest is read as-is: it is what dembrane-site receives. */
export interface PublicManifest {
	generated_at: string;
	source: string;
	resources: Array<Record<string, unknown>>;
}

// ---------------------------------------------------------------------------
// Org data room curation (contract section 5). The catalog's field list is not
// pinned in the contract, so it is normalised defensively from the column names
// of migration 0069 and the shapes in contract section 3.
// ---------------------------------------------------------------------------

export interface RoomConfig {
	headline: string | null;
	welcome_note: string | null;
	show_compliance_strip: boolean;
	account_lead_user_id: string | null;
	account_lead_name: string | null;
	account_lead_email: string | null;
	booking_url: string | null;
}

export interface ResourceOverride {
	hidden: boolean;
	pinned: boolean;
	position: number | null;
	pinned_version_id: string | null;
	audience_override: string[] | null;
	staff_note: string | null;
}

export interface CatalogVersionOption {
	id: string;
	version: string;
	locale: string;
}

export interface CatalogResource {
	id: string;
	slug: string;
	title: string;
	resource_type: ResourceType;
	visibility: ResourceVisibility;
	audiences: string[];
	current_version: string | null;
	versions: CatalogVersionOption[];
	override: ResourceOverride;
}

export interface RoomPerson {
	id: string;
	email: string;
	name: string | null;
	labels: string[];
	status: string;
	access_granted_at: string | null;
	opened_count: number;
}

export interface EngagementRow {
	email: string;
	name: string | null;
	labels: string[];
	resource_id: string | null;
	resource_title: string;
	open_count: number;
	dwell_seconds: number;
	last_opened_at: string | null;
}

export interface PersonaDwell {
	label: string;
	open_count: number;
	dwell_seconds: number;
}

export interface OrgDataRoomCatalog {
	config: RoomConfig;
	resources: CatalogResource[];
	people: RoomPerson[];
	engagement: EngagementRow[];
	dwell_by_persona: PersonaDwell[];
}

export interface RoomPersonPayload {
	email: string;
	name?: string | null;
	labels: string[];
	grant_access?: boolean;
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

async function request<T>(
	path: string,
	method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" = "GET",
	body?: unknown,
	credentials: RequestCredentials = "include",
): Promise<T> {
	const res = await staffFetch(`${API_BASE_URL}${path}`, {
		body: body === undefined ? undefined : JSON.stringify(body),
		credentials,
		headers:
			body === undefined ? undefined : { "Content-Type": "application/json" },
		method,
	});
	await ensureOk(res);
	const text = await res.text();
	return (text ? JSON.parse(text) : {}) as T;
}

export function isForbidden(error: unknown): boolean {
	return error instanceof ApiRequestError && error.status === 403;
}

const ADMIN = "/v2/admin/resources";
const enc = encodeURIComponent;

export function listAdminResources(filters: ResourceListFilters = {}) {
	const q = new URLSearchParams();
	if (filters.resource_type) q.set("resource_type", filters.resource_type);
	if (filters.visibility) q.set("visibility", filters.visibility);
	if (filters.audience) q.set("audience", filters.audience);
	if (filters.org_id) q.set("org_id", filters.org_id);
	if (filters.include_archived) q.set("include_archived", "true");
	if (filters.q?.trim()) q.set("q", filters.q.trim());
	const suffix = q.toString() ? `?${q}` : "";
	return request<AdminResourceListResponse>(`${ADMIN}${suffix}`);
}

export const getAdminResource = (id: string) =>
	request<AdminResourceDetailResponse>(`${ADMIN}/${enc(id)}`);

export const createAdminResource = (payload: CreateResourcePayload) =>
	request<{ resource: AdminResourceDetail }>(ADMIN, "POST", payload);

export const updateAdminResource = (id: string, patch: ResourceMetadataPatch) =>
	request<{ resource: AdminResourceDetail }>(
		`${ADMIN}/${enc(id)}`,
		"PATCH",
		patch,
	);

export const saveResourceDraft = (
	id: string,
	locale: ResourceLocale,
	payload: DraftPayload,
) =>
	request<{ draft: ResourceDraft }>(
		`${ADMIN}/${enc(id)}/draft/${enc(locale)}`,
		"PUT",
		payload,
	);

export const publishResourceVersion = (id: string, payload: PublishPayload) =>
	request<PublishResult>(`${ADMIN}/${enc(id)}/publish`, "POST", payload);

export const getResourceDiff = (
	id: string,
	locale: ResourceLocale,
	from: string,
	to: string,
) =>
	request<ResourceDiff>(
		`${ADMIN}/${enc(id)}/diff?${new URLSearchParams({ from, locale, to })}`,
	);

export const getPublicResourcesManifest = () =>
	request<PublicManifest>(
		"/v2/public/resources/index.json",
		"GET",
		undefined,
		"omit",
	);

const roomPath = (orgId: string) => `/v2/admin/orgs/${enc(orgId)}/data-room`;

export async function getOrgDataRoomCatalog(
	orgId: string,
): Promise<OrgDataRoomCatalog> {
	return normalizeCatalog(await request<unknown>(`${roomPath(orgId)}/catalog`));
}

export const updateOrgRoomConfig = (orgId: string, body: Partial<RoomConfig>) =>
	request<unknown>(`${roomPath(orgId)}/config`, "PUT", body);

export const upsertOrgResourceOverride = (
	orgId: string,
	resourceId: string,
	body: Partial<ResourceOverride>,
) =>
	request<unknown>(
		`${roomPath(orgId)}/overrides/${enc(resourceId)}`,
		"PUT",
		body,
	);

export const addOrgRoomPerson = (orgId: string, body: RoomPersonPayload) =>
	request<unknown>(`${roomPath(orgId)}/people`, "POST", body);

export const updateOrgRoomPerson = (
	orgId: string,
	personId: string,
	body: { labels?: string[]; name?: string | null },
) =>
	request<unknown>(`${roomPath(orgId)}/people/${enc(personId)}`, "PATCH", body);

export const removeOrgRoomPerson = (orgId: string, personId: string) =>
	request<unknown>(`${roomPath(orgId)}/people/${enc(personId)}`, "DELETE");

// ---------------------------------------------------------------------------
// Catalog normalisation
// ---------------------------------------------------------------------------

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec =>
	v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null =>
	typeof v === "string" && v.length > 0 ? v : null;
const num = (v: unknown): number =>
	typeof v === "number" && Number.isFinite(v) ? v : 0;
const strs = (v: unknown): string[] =>
	arr(v).filter((x): x is string => typeof x === "string");
const oneOf = <T extends string>(
	list: readonly T[],
	v: unknown,
	fallback: T,
): T => list.find((x) => x === v) ?? fallback;

function normalizeCatalog(payload: unknown): OrgDataRoomCatalog {
	const root = rec(payload);
	const config = rec(root.config);
	const engagement = rec(root.engagement);

	const rawResources = arr(root.resources);
	const resources: CatalogResource[] = rawResources.map((raw) => {
		const r = rec(raw);
		const inner = rec(r.resource);
		const src = Object.keys(inner).length > 0 ? inner : r;
		const o = rec(r.override);
		const locales = arr(src.locales).map(rec);
		const currentFromLocales = locales
			.map((l) => rec(l.current_version))
			.find((v) => str(v.version));
		const currentObj = rec(src.current_version);
		return {
			audiences: strs(src.audiences),
			current_version:
				str(currentObj.version) ??
				str(src.current_version) ??
				str(currentFromLocales?.version) ??
				str(src.version),
			id: str(src.id) ?? "",
			override: {
				audience_override: Array.isArray(o.audience_override)
					? strs(o.audience_override)
					: null,
				hidden: o.hidden === true,
				pinned: o.pinned === true,
				pinned_version_id: str(o.pinned_version_id),
				position: typeof o.position === "number" ? o.position : null,
				staff_note: str(o.staff_note),
			},
			resource_type: oneOf(RESOURCE_TYPES, src.resource_type, "legal"),
			slug: str(src.slug) ?? "",
			title:
				str(src.title) ??
				str(currentObj.title) ??
				str(currentFromLocales?.title) ??
				str(locales[0]?.draft_title) ??
				str(src.slug) ??
				"",
			versions: arr(src.versions ?? r.versions).map((v) => {
				const x = rec(v);
				return {
					id: str(x.id) ?? "",
					locale: str(x.locale) ?? "en",
					version: str(x.version) ?? "",
				};
			}),
			visibility: oneOf(RESOURCE_VISIBILITIES, src.visibility, "staff_only"),
		};
	});

	const topLevelSeenBy = arr(engagement.seen_by ?? root.seen_by);
	const engagementRows: EngagementRow[] =
		topLevelSeenBy.length > 0
			? topLevelSeenBy.map((raw) => {
					const r = rec(raw);
					return {
						dwell_seconds: num(r.dwell_seconds ?? r.total_duration_seconds),
						email: str(r.email) ?? str(r.viewer_email) ?? "",
						labels: strs(r.labels ?? r.viewer_labels),
						last_opened_at: str(r.last_opened_at),
						name: str(r.name) ?? str(r.viewer_name),
						open_count: num(r.open_count ?? r.opens),
						resource_id: str(r.resource_id),
						resource_title: str(r.resource_title) ?? str(r.title) ?? "",
					};
				})
			: rawResources
					.flatMap((raw, idx) => {
						const r = rec(raw);
						const inner = rec(r.resource);
						const src = Object.keys(inner).length > 0 ? inner : r;
						const res = resources[idx];
						return arr(r.seen_by ?? src.seen_by).map((entry) => {
							const e = rec(entry);
							return {
								dwell_seconds: num(e.dwell_seconds ?? e.total_duration_seconds),
								email: str(e.email) ?? str(e.viewer_email) ?? "",
								labels: strs(e.labels ?? e.viewer_labels),
								last_opened_at: str(e.last_opened_at),
								name: str(e.name) ?? str(e.viewer_name),
								open_count: num(e.open_count ?? e.opens),
								resource_id: str(e.resource_id) ?? (res?.id || null),
								resource_title:
									str(e.resource_title) ?? str(e.title) ?? res?.title ?? "",
							};
						});
					})
					.sort((a, b) =>
						(b.last_opened_at ?? "").localeCompare(a.last_opened_at ?? ""),
					);

	const openedByEmail = new Map<string, number>();
	for (const row of engagementRows) {
		const key = row.email.trim().toLowerCase();
		if (!key) continue;
		openedByEmail.set(key, (openedByEmail.get(key) ?? 0) + row.open_count);
	}

	return {
		config: {
			account_lead_email: str(config.account_lead_email),
			account_lead_name: str(config.account_lead_name),
			account_lead_user_id: str(config.account_lead_user_id),
			booking_url: str(config.booking_url),
			headline: str(config.headline),
			show_compliance_strip: config.show_compliance_strip !== false,
			welcome_note: str(config.welcome_note),
		},
		dwell_by_persona: arr(
			engagement.by_persona ??
				engagement.dwell_by_persona ??
				root.dwell_by_persona,
		).map((raw) => {
			const r = rec(raw);
			return {
				dwell_seconds: num(r.dwell_seconds ?? r.total_duration_seconds),
				label: str(r.label) ?? "all",
				open_count: num(r.opens ?? r.open_count),
			};
		}),
		engagement: engagementRows,
		people: arr(root.people).map((raw) => {
			const r = rec(raw);
			const email = str(r.email) ?? "";
			const accessGrantedAt = str(r.access_granted_at);
			const openedCount =
				typeof r.opened_count === "number" && Number.isFinite(r.opened_count)
					? r.opened_count
					: (openedByEmail.get(email.trim().toLowerCase()) ?? 0);
			const derivedStatus =
				Boolean(str(r.app_user_id)) || openedCount > 0
					? "active"
					: accessGrantedAt
						? "invited"
						: "pending";
			return {
				access_granted_at: accessGrantedAt,
				email,
				id: str(r.id) ?? "",
				labels: strs(r.labels),
				name: str(r.name),
				opened_count: openedCount,
				status: str(r.status) ?? derivedStatus,
			};
		}),
		resources,
	};
}

// ---------------------------------------------------------------------------
// Query hooks
// ---------------------------------------------------------------------------

export const resourceKeys = {
	all: ["v2", "admin", "resources"] as const,
	catalog: (orgId: string) =>
		["v2", "admin", "orgs", orgId, "data-room", "catalog"] as const,
	detail: (id: string) => ["v2", "admin", "resources", "detail", id] as const,
	diff: (id: string, locale: string, from: string, to: string) =>
		["v2", "admin", "resources", "diff", id, locale, from, to] as const,
	list: (filters: ResourceListFilters) =>
		["v2", "admin", "resources", "list", filters] as const,
	manifest: ["v2", "public", "resources", "manifest"] as const,
};

export const useAdminResources = (filters: ResourceListFilters) =>
	useQuery({
		queryFn: () => listAdminResources(filters),
		queryKey: resourceKeys.list(filters),
		staleTime: 15_000,
	});

export const useAdminResource = (id: string | null) =>
	useQuery({
		enabled: Boolean(id),
		queryFn: () => getAdminResource(id ?? ""),
		queryKey: resourceKeys.detail(id ?? ""),
	});

export const useResourceDiff = (
	id: string,
	locale: ResourceLocale,
	from: string | null,
	to: string | null,
) =>
	useQuery({
		enabled: Boolean(from && to && from !== to),
		queryFn: () => getResourceDiff(id, locale, from ?? "", to ?? ""),
		queryKey: resourceKeys.diff(id, locale, from ?? "", to ?? ""),
	});

export const usePublicManifest = (enabled: boolean) =>
	useQuery({
		enabled,
		queryFn: getPublicResourcesManifest,
		queryKey: resourceKeys.manifest,
	});

export const useOrgDataRoomCatalog = (orgId: string) =>
	useQuery({
		enabled: Boolean(orgId),
		queryFn: () => getOrgDataRoomCatalog(orgId),
		queryKey: resourceKeys.catalog(orgId),
		staleTime: 15_000,
	});

/** A mutation that refreshes every resources query when it settles. */
export function useResourceMutation<V, R>(fn: (vars: V) => Promise<R>) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: fn,
		onSettled: () => {
			void qc.invalidateQueries({ queryKey: resourceKeys.all });
			void qc.invalidateQueries({ queryKey: resourceKeys.manifest });
		},
	});
}

/** A curation mutation for one org's data room; refreshes that org's catalog. */
export function useCatalogMutation<V, R>(
	orgId: string,
	fn: (vars: V) => Promise<R>,
) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: fn,
		onSettled: () =>
			void qc.invalidateQueries({ queryKey: resourceKeys.catalog(orgId) }),
	});
}
