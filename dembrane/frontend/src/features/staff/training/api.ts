import { t } from "@lingui/core/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import type {
	CreateTrainingInput,
	StaffTrainingRow,
	UpdateTrainingInput,
} from "@/components/training/staffHooks";
import { API_BASE_URL } from "@/config";
import { apiJson } from "@/lib/apiJson";
import { ensureOk } from "@/lib/errors/read";

export type { CreateTrainingInput, StaffTrainingRow, UpdateTrainingInput };

const ADMIN_BASE = "/v2/admin";
const TRAINING_BASE = `${ADMIN_BASE}/training`;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type OfferingDeliveryType =
	| "online"
	| "in_person"
	| "hybrid"
	| "flex"
	| "remote";

export interface TrainingOffering {
	id: string;
	slug: string;
	title: string;
	description: string | null;
	delivery_type: OfferingDeliveryType;
	duration_hours: number;
	included_participants: number;
	base_price_eur: number;
	extra_price_eur: number | null;
	validity_days: number;
	syllabus: string[];
	active: boolean;
	grants_license: boolean;
	updated_at: string | null;
}

export interface UpsertTrainingOfferingInput {
	id?: string;
	title: string;
	slug?: string;
	description?: string | null;
	delivery_type: OfferingDeliveryType;
	duration_hours: number;
	included_participants: number;
	base_price_eur: number;
	extra_price_eur: number | null;
	validity_days: number;
	syllabus: string[];
	active: boolean;
	grants_license?: boolean;
}

export type SessionStatus =
	| "scheduled"
	| "in_progress"
	| "completed"
	| "cancelled";

export interface TrainingSession {
	id: string;
	title: string;
	offering_id: string | null;
	offering_title: string | null;
	training_id: string | null;
	org_id: string | null;
	org_name: string | null;
	starts_at: string;
	ends_at: string | null;
	duration_minutes: number;
	timezone: string;
	trainer_name: string | null;
	trainer_user_id: string | null;
	location: string | null;
	meeting_url: string | null;
	capacity: number | null;
	registered_count: number;
	attended_count: number;
	status: SessionStatus;
	notes: string | null;
}

export interface CreateTrainingSessionInput {
	title: string;
	offering_id?: string | null;
	training_id?: string | null;
	org_id?: string | null;
	starts_at: string;
	ends_at?: string | null;
	duration_minutes: number;
	timezone?: string;
	trainer_name?: string | null;
	location_or_url?: string | null;
	location?: string | null;
	meeting_url?: string | null;
	capacity?: number | null;
	notes?: string | null;
}

export interface UpdateTrainingSessionInput {
	sessionId: string;
	title?: string;
	starts_at?: string;
	ends_at?: string | null;
	duration_minutes?: number;
	trainer_name?: string | null;
	location_or_url?: string | null;
	location?: string | null;
	meeting_url?: string | null;
	capacity?: number | null;
	status?: SessionStatus;
	notes?: string | null;
}

export type AttendanceStatus =
	| "registered"
	| "attended"
	| "no_show"
	| "excused";

export interface SessionAttendee {
	id: string;
	session_id: string;
	app_user_id: string | null;
	name: string;
	email: string | null;
	org_id: string | null;
	org_name: string | null;
	status: AttendanceStatus;
	attended_at: string | null;
	license_id: string | null;
	certificate_code: string | null;
	notes: string | null;
}

export interface AttendanceRecordInput {
	id?: string;
	app_user_id?: string | null;
	name?: string;
	email?: string | null;
	org_id?: string | null;
	status: AttendanceStatus;
	notes?: string | null;
}

export interface SaveSessionAttendanceInput {
	sessionId: string;
	attendees: AttendanceRecordInput[];
	issue_certificates: boolean;
}

export interface SaveSessionAttendanceResponse {
	attendance?: SessionAttendee[];
	issued_count?: number;
	updated_count?: number;
}

export interface PractitionerOrgBadge {
	id: string;
	name: string;
}

export type PractitionerStatus = "active" | "expired" | "revoked";

export interface PractitionerCertificate {
	id: string;
	app_user_id: string;
	user_name: string;
	user_email: string | null;
	certificate_code: string | null;
	status: PractitionerStatus;
	completed_at: string | null;
	expires_at: string | null;
	days_until_expiry: number | null;
	org_id: string | null;
	org_name: string | null;
	orgs: PractitionerOrgBadge[];
	training_id: string | null;
	training_type: string | null;
	revoked_reason: string | null;
}

export interface BulkPractitionerActionInput {
	action: "renew" | "revoke";
	license_ids: string[];
	extend_days?: number;
	reason?: string;
}

export interface BulkPractitionerActionResponse {
	updated_count?: number;
	renewed_count?: number;
	revoked_count?: number;
}

export interface MonthlyCertificationPoint {
	[key: string]: string | number | null | undefined;
	month: string;
	issued: number;
	renewed?: number;
}

export interface TrainingMetrics {
	active_practitioners: number;
	expiring_60d: number;
	open_requests: number;
	upcoming_sessions: number;
	issued_ytd: number;
	monthly_issued: MonthlyCertificationPoint[];
}

// ---------------------------------------------------------------------------
// Normalization helpers (resilient to raw array or envelope responses)
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object"
		? (value as Record<string, unknown>)
		: {};
}

function asString(value: unknown): string | null {
	return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		const n = Number(value);
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

function unwrapList<T>(payload: unknown, keys: readonly string[]): T[] {
	if (Array.isArray(payload)) return payload as T[];
	const record = asRecord(payload);
	for (const key of keys) {
		if (Array.isArray(record[key])) return record[key] as T[];
	}
	if (Array.isArray(record.items)) return record.items as T[];
	return [];
}

function normalizeSyllabus(raw: unknown): string[] {
	if (Array.isArray(raw)) {
		return raw
			.map((item) => {
				if (typeof item === "string") return item.trim();
				const r = asRecord(item);
				return asString(r.title) ?? asString(r.label) ?? "";
			})
			.filter(Boolean);
	}
	if (typeof raw === "string") {
		return raw
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);
	}
	return [];
}

export function normalizeOffering(raw: unknown): TrainingOffering {
	const r = asRecord(raw);
	const title = asString(r.title) ?? asString(r.name) ?? "Untitled offering";
	const durationMinutes = asNumber(r.duration_minutes);
	const durationHours =
		asNumber(r.duration_hours) ??
		(durationMinutes !== null
			? Math.round((durationMinutes / 60) * 10) / 10
			: 2);
	const priceCents = asNumber(r.price_cents);
	const basePriceEur =
		asNumber(r.base_price_eur) ?? (priceCents !== null ? priceCents / 100 : 0);
	const extraCents = asNumber(r.extra_participant_cents);
	const extraPriceEur =
		asNumber(r.extra_price_eur) ??
		(extraCents !== null ? extraCents / 100 : null);
	const deliveryRaw =
		asString(r.delivery_type) ?? asString(r.format) ?? "online";
	const delivery_type: OfferingDeliveryType =
		deliveryRaw === "in_person" ||
		deliveryRaw === "hybrid" ||
		deliveryRaw === "flex" ||
		deliveryRaw === "remote"
			? deliveryRaw
			: "online";

	return {
		active: typeof r.active === "boolean" ? r.active : true,
		base_price_eur: basePriceEur,
		delivery_type,
		description: asString(r.description),
		duration_hours: durationHours,
		extra_price_eur: extraPriceEur,
		grants_license:
			typeof r.grants_license === "boolean" ? r.grants_license : true,
		id: String(r.id ?? ""),
		included_participants: asNumber(r.included_participants) ?? 5,
		slug:
			asString(r.slug) ??
			title
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "-")
				.replace(/(^-|-$)/g, ""),
		syllabus: normalizeSyllabus(r.syllabus),
		title,
		updated_at: asString(r.updated_at),
		validity_days:
			asNumber(r.validity_days) ?? asNumber(r.license_duration_days) ?? 365,
	};
}

export function normalizeSession(raw: unknown): TrainingSession {
	const r = asRecord(raw);
	const startsAt = asString(r.starts_at) ?? new Date().toISOString();
	const endsAt = asString(r.ends_at);
	let durationMinutes = asNumber(r.duration_minutes);
	if (durationMinutes === null) {
		const hours = asNumber(r.duration_hours);
		if (hours !== null) {
			durationMinutes = Math.round(hours * 60);
		} else if (endsAt) {
			const diff = Math.round(
				(Date.parse(endsAt) - Date.parse(startsAt)) / 60_000,
			);
			durationMinutes = Number.isFinite(diff) && diff > 0 ? diff : 120;
		} else {
			durationMinutes = 120;
		}
	}
	const statusRaw = asString(r.status) ?? "scheduled";
	const status: SessionStatus =
		statusRaw === "in_progress" ||
		statusRaw === "completed" ||
		statusRaw === "cancelled"
			? statusRaw
			: "scheduled";

	return {
		attended_count: asNumber(r.attended_count) ?? 0,
		capacity: asNumber(r.capacity),
		duration_minutes: durationMinutes,
		ends_at: endsAt,
		id: String(r.id ?? ""),
		location: asString(r.location),
		meeting_url: asString(r.meeting_url) ?? asString(r.video_url),
		notes: asString(r.notes),
		offering_id: asString(r.offering_id),
		offering_title: asString(r.offering_title) ?? asString(r.offering_name),
		org_id: asString(r.org_id),
		org_name: asString(r.org_name),
		registered_count:
			asNumber(r.registered_count) ?? asNumber(r.attendee_count) ?? 0,
		starts_at: startsAt,
		status,
		timezone: asString(r.timezone) ?? "Europe/Amsterdam",
		title: asString(r.title) ?? "Cohort session",
		trainer_name: asString(r.trainer_name),
		trainer_user_id: asString(r.trainer_user_id),
		training_id: asString(r.training_id),
	};
}

export function normalizeAttendee(raw: unknown): SessionAttendee {
	const r = asRecord(raw);
	const statusRaw = asString(r.status) ?? "registered";
	const status: AttendanceStatus =
		statusRaw === "attended" ||
		statusRaw === "no_show" ||
		statusRaw === "excused"
			? statusRaw
			: "registered";
	return {
		app_user_id: asString(r.app_user_id),
		attended_at: asString(r.attended_at),
		certificate_code: asString(r.certificate_code),
		email: asString(r.email) ?? asString(r.app_user_email),
		id: String(r.id ?? r.app_user_id ?? ""),
		license_id: asString(r.license_id),
		name:
			asString(r.name) ??
			asString(r.display_name) ??
			asString(r.app_user_name) ??
			asString(r.email) ??
			"Participant",
		notes: asString(r.notes),
		org_id: asString(r.org_id),
		org_name: asString(r.org_name),
		session_id: String(r.session_id ?? ""),
		status,
	};
}

function computeDaysUntilExpiry(expiresAt: string | null): number | null {
	if (!expiresAt) return null;
	const ms = Date.parse(expiresAt);
	if (Number.isNaN(ms)) return null;
	const nowMs = Date.now();
	if (ms <= nowMs) {
		return Math.min(-1, Math.floor((ms - nowMs) / 86_400_000));
	}
	return Math.ceil((ms - nowMs) / 86_400_000);
}

export function normalizePractitioner(raw: unknown): PractitionerCertificate {
	const r = asRecord(raw);
	const expiresAt = asString(r.expires_at);
	const daysUntilExpiry =
		asNumber(r.days_until_expiry) ??
		asNumber(r.days_remaining) ??
		computeDaysUntilExpiry(expiresAt);
	const statusRaw = asString(r.status) ?? "active";
	let status: PractitionerStatus = "active";
	if (statusRaw === "revoked") {
		status = "revoked";
	} else if (
		statusRaw === "expired" ||
		(daysUntilExpiry !== null && daysUntilExpiry < 0)
	) {
		status = "expired";
	}

	const rawOrgs = Array.isArray(r.orgs)
		? r.orgs
		: Array.isArray(r.organisations)
			? r.organisations
			: [];
	const orgs: PractitionerOrgBadge[] = [];
	for (const item of rawOrgs) {
		if (typeof item === "string" && item.trim()) {
			orgs.push({ id: item, name: item });
		} else if (item && typeof item === "object") {
			const o = asRecord(item);
			const id = asString(o.id) ?? asString(o.org_id);
			const name = asString(o.name) ?? asString(o.org_name);
			if (name) orgs.push({ id: id ?? name, name });
		}
	}
	const orgId = asString(r.org_id);
	const orgName = asString(r.org_name);
	if (orgs.length === 0 && orgName) {
		orgs.push({ id: orgId ?? orgName, name: orgName });
	}

	return {
		app_user_id: String(r.app_user_id ?? r.user_id ?? ""),
		certificate_code: asString(r.certificate_code),
		completed_at: asString(r.completed_at) ?? asString(r.issued_at),
		days_until_expiry: daysUntilExpiry,
		expires_at: expiresAt,
		id: String(r.id ?? r.license_id ?? ""),
		org_id: orgId,
		org_name: orgName ?? orgs[0]?.name ?? null,
		orgs,
		revoked_reason: asString(r.revoked_reason),
		status,
		training_id: asString(r.training_id),
		training_type: asString(r.training_type),
		user_email:
			asString(r.user_email) ?? asString(r.app_user_email) ?? asString(r.email),
		user_name:
			asString(r.user_name) ??
			asString(r.app_user_name) ??
			asString(r.display_name) ??
			asString(r.email) ??
			"Certified host",
	};
}

export function normalizeMetrics(raw: unknown): TrainingMetrics {
	const r = asRecord(raw);
	const rawSeries = unwrapList<unknown>(r, [
		"monthly_issued",
		"monthly_certifications",
		"series",
		"trend",
	]);
	const monthly_issued: MonthlyCertificationPoint[] = rawSeries.map((pt) => {
		const p = asRecord(pt);
		return {
			issued: asNumber(p.issued) ?? asNumber(p.count) ?? 0,
			month: asString(p.month) ?? asString(p.label) ?? "",
			renewed: asNumber(p.renewed) ?? undefined,
		};
	});

	return {
		active_practitioners:
			asNumber(r.active_practitioners) ?? asNumber(r.active_count) ?? 0,
		expiring_60d:
			asNumber(r.expiring_60d) ??
			asNumber(r.expiring_within_60d) ??
			asNumber(r.expiring_soon) ??
			0,
		issued_ytd: asNumber(r.issued_ytd) ?? asNumber(r.ytd_issued) ?? 0,
		monthly_issued,
		open_requests: asNumber(r.open_requests) ?? 0,
		upcoming_sessions: asNumber(r.upcoming_sessions) ?? 0,
	};
}

/** apiJson has no PUT; the attendance sheet is the only PUT here. */
async function putJson<T>(path: string, body: unknown): Promise<T> {
	const res = await fetch(`${API_BASE_URL}${path}`, {
		body: JSON.stringify(body),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "PUT",
	});
	await ensureOk(res);
	const text = await res.text();
	return (text ? JSON.parse(text) : {}) as T;
}

/** apiJson has no DELETE; deleting a cohort session uses DELETE. */
async function deleteJson<T>(path: string): Promise<T> {
	const res = await fetch(`${API_BASE_URL}${path}`, {
		credentials: "include",
		method: "DELETE",
	});
	await ensureOk(res);
	const text = await res.text();
	return (text ? JSON.parse(text) : {}) as T;
}

// ---------------------------------------------------------------------------
// Query keys
// ---------------------------------------------------------------------------

export const staffTrainingKeys = {
	all: ["v2", "admin", "training"] as const,
	metrics: () => ["v2", "admin", "training", "metrics"] as const,
	offerings: () => ["v2", "admin", "training", "offerings"] as const,
	practitioners: (status?: string) =>
		["v2", "admin", "training", "practitioners", status ?? "all"] as const,
	sessionAttendance: (sessionId: string) =>
		["v2", "admin", "training", "sessions", sessionId, "attendance"] as const,
	sessions: () => ["v2", "admin", "training", "sessions"] as const,
	trainings: (orgId?: string, status?: string) =>
		["v2", "admin", "trainings", { orgId, status }] as const,
};

// ---------------------------------------------------------------------------
// Existing /api/v2/admin/trainings hooks
// ---------------------------------------------------------------------------

export function useAdminTrainings(filters?: {
	orgId?: string;
	status?: string;
}) {
	return useQuery({
		queryFn: async () => {
			const params = new URLSearchParams();
			if (filters?.orgId) params.set("org_id", filters.orgId);
			if (filters?.status) params.set("status", filters.status);
			const suffix = params.toString() ? `?${params}` : "";
			const data = await apiJson<unknown>(`${ADMIN_BASE}/trainings${suffix}`);
			return unwrapList<StaffTrainingRow>(data, ["trainings"]);
		},
		queryKey: staffTrainingKeys.trainings(filters?.orgId, filters?.status),
		staleTime: 30_000,
	});
}

export function useCreateTraining() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (input: CreateTrainingInput) =>
			apiJson<StaffTrainingRow>(`${ADMIN_BASE}/trainings`, {
				body: input,
				method: "POST",
			}),
		onError: (err: Error) => void notifyError(err),
		onSuccess: () => {
			toast.success(t`Training created`);
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "trainings"] });
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.metrics() });
		},
	});
}

export function useUpdateTraining() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ trainingId, status, scheduledAt }: UpdateTrainingInput) => {
			const body: Record<string, unknown> = {};
			if (status !== undefined) body.status = status;
			if (scheduledAt !== undefined) body.scheduled_at = scheduledAt;
			return apiJson<StaffTrainingRow>(
				`${ADMIN_BASE}/trainings/${trainingId}`,
				{ body, method: "PATCH" },
			);
		},
		onError: (err: Error) => void notifyError(err),
		onSuccess: () => {
			toast.success(t`Training updated`);
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "trainings"] });
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.metrics() });
		},
	});
}

// ---------------------------------------------------------------------------
// W3-5A Metrics (/api/v2/admin/training/metrics)
// ---------------------------------------------------------------------------

export function useTrainingMetrics() {
	return useQuery({
		queryFn: async () => {
			const raw = await apiJson<unknown>(`${TRAINING_BASE}/metrics`);
			return normalizeMetrics(raw);
		},
		queryKey: staffTrainingKeys.metrics(),
		staleTime: 30_000,
	});
}

// ---------------------------------------------------------------------------
// W3-5A Offerings (/api/v2/admin/training/offerings)
// ---------------------------------------------------------------------------

export function useTrainingOfferings() {
	return useQuery({
		queryFn: async () => {
			const raw = await apiJson<unknown>(`${TRAINING_BASE}/offerings`);
			return unwrapList<unknown>(raw, ["offerings"]).map(normalizeOffering);
		},
		queryKey: staffTrainingKeys.offerings(),
		staleTime: 30_000,
	});
}

export function useCreateTrainingOffering() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (input: UpsertTrainingOfferingInput) => {
			const { id: _ignored, ...body } = input;
			const raw = await apiJson<unknown>(`${TRAINING_BASE}/offerings`, {
				body: {
					...body,
					duration_minutes: Math.round(body.duration_hours * 60),
					extra_participant_cents:
						body.extra_price_eur === null
							? null
							: Math.round(body.extra_price_eur * 100),
					format: body.delivery_type,
					license_duration_days: body.validity_days,
					name: body.title,
					price_cents: Math.round(body.base_price_eur * 100),
				},
				method: "POST",
			});
			const record = asRecord(raw);
			return normalizeOffering(record.offering ?? raw);
		},
		onError: (err: Error) => void notifyError(err),
		onSuccess: () => {
			toast.success(t`Offering created`);
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.offerings() });
		},
	});
}

export function useUpdateTrainingOffering() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (input: UpsertTrainingOfferingInput & { id: string }) => {
			const { id, ...body } = input;
			const raw = await apiJson<unknown>(`${TRAINING_BASE}/offerings/${id}`, {
				body: {
					...body,
					duration_minutes: Math.round(body.duration_hours * 60),
					extra_participant_cents:
						body.extra_price_eur === null
							? null
							: Math.round(body.extra_price_eur * 100),
					format: body.delivery_type,
					license_duration_days: body.validity_days,
					name: body.title,
					price_cents: Math.round(body.base_price_eur * 100),
				},
				method: "PATCH",
			});
			const record = asRecord(raw);
			return normalizeOffering(record.offering ?? raw);
		},
		onError: (err: Error) => void notifyError(err),
		onSuccess: () => {
			toast.success(t`Offering updated`);
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.offerings() });
		},
	});
}

// ---------------------------------------------------------------------------
// W3-5A Sessions & attendance (/api/v2/admin/training/sessions)
// ---------------------------------------------------------------------------

export function useTrainingSessions() {
	return useQuery({
		queryFn: async () => {
			const raw = await apiJson<unknown>(`${TRAINING_BASE}/sessions`);
			return unwrapList<unknown>(raw, ["sessions"]).map(normalizeSession);
		},
		queryKey: staffTrainingKeys.sessions(),
		staleTime: 30_000,
	});
}

export function useCreateTrainingSession() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (input: CreateTrainingSessionInput) => {
			const raw = await apiJson<unknown>(`${TRAINING_BASE}/sessions`, {
				body: input,
				method: "POST",
			});
			const record = asRecord(raw);
			return normalizeSession(record.session ?? raw);
		},
		onError: (err: Error) => void notifyError(err),
		onSuccess: () => {
			toast.success(t`Session scheduled`);
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.sessions() });
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.metrics() });
		},
	});
}

export function useUpdateTrainingSession() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ sessionId, ...patch }: UpdateTrainingSessionInput) => {
			const raw = await apiJson<unknown>(
				`${TRAINING_BASE}/sessions/${sessionId}`,
				{ body: patch, method: "PATCH" },
			);
			const record = asRecord(raw);
			return normalizeSession(record.session ?? raw);
		},
		onError: (err: Error) => void notifyError(err),
		onSuccess: () => {
			toast.success(t`Session updated`);
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.sessions() });
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.metrics() });
		},
	});
}

export function useDeleteTrainingSession() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (sessionId: string) =>
			deleteJson<{ status?: string; id?: string }>(
				`${TRAINING_BASE}/sessions/${sessionId}`,
			),
		onError: (err: Error) => void notifyError(err),
		onSuccess: () => {
			toast.success(t`Session deleted`);
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.sessions() });
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.metrics() });
		},
	});
}

export function useSessionAttendance(sessionId: string | null, enabled = true) {
	return useQuery({
		enabled: enabled && Boolean(sessionId),
		queryFn: async () => {
			const raw = await apiJson<unknown>(
				`${TRAINING_BASE}/sessions/${sessionId}/attendance`,
			);
			return unwrapList<unknown>(raw, ["attendance", "attendees"]).map(
				normalizeAttendee,
			);
		},
		queryKey: staffTrainingKeys.sessionAttendance(sessionId ?? ""),
		staleTime: 15_000,
	});
}

export function useSaveSessionAttendance() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			sessionId,
			attendees,
			issue_certificates,
		}: SaveSessionAttendanceInput) => {
			return putJson<SaveSessionAttendanceResponse>(
				`${TRAINING_BASE}/sessions/${sessionId}/attendance`,
				{ attendees, issue_certificates },
			);
		},
		onError: (err: Error) => void notifyError(err),
		onSuccess: (data, variables) => {
			if (variables.issue_certificates) {
				const issued = data.issued_count;
				toast.success(
					typeof issued === "number"
						? t`Attendance saved and ${issued} certificates issued`
						: t`Attendance saved and certificates issued`,
				);
			} else {
				toast.success(t`Attendance saved`);
			}
			void qc.invalidateQueries({
				queryKey: staffTrainingKeys.sessionAttendance(variables.sessionId),
			});
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.sessions() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "training", "practitioners"],
			});
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.metrics() });
		},
	});
}

// ---------------------------------------------------------------------------
// W3-5A Practitioners & bulk actions (/api/v2/admin/training/practitioners)
// ---------------------------------------------------------------------------

export function usePractitioners(status?: string, enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const params = new URLSearchParams();
			if (status && status !== "all") params.set("status", status);
			const suffix = params.toString() ? `?${params}` : "";
			const raw = await apiJson<unknown>(
				`${TRAINING_BASE}/practitioners${suffix}`,
			);
			return unwrapList<unknown>(raw, ["practitioners", "licenses"]).map(
				normalizePractitioner,
			);
		},
		queryKey: staffTrainingKeys.practitioners(status),
		staleTime: 30_000,
	});
}

export function useBulkPractitionerAction() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (input: BulkPractitionerActionInput) =>
			apiJson<BulkPractitionerActionResponse>(
				`${TRAINING_BASE}/practitioners/bulk`,
				{ body: input, method: "POST" },
			),
		onError: (err: Error) => void notifyError(err),
		onSuccess: (_data, variables) => {
			toast.success(
				variables.action === "renew"
					? t`Certificates renewed by one year`
					: t`Certificates revoked`,
			);
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "training", "practitioners"],
			});
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "trainings"] });
			void qc.invalidateQueries({ queryKey: staffTrainingKeys.metrics() });
		},
	});
}
