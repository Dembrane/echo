import { t } from "@lingui/core/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import type { StaffBadgeColor } from "@/features/staff/views";
import { ApiRequestError, ensureOk } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";

// DTOs and endpoints from the automations contract (section 3).

export type WorkflowDomain =
	| "support"
	| "sales"
	| "gtm"
	| "communications"
	| "renewals"
	| "accounting"
	| "analytics"
	| "access";

export const WORKFLOW_DOMAINS: readonly WorkflowDomain[] = [
	"support",
	"sales",
	"gtm",
	"communications",
	"renewals",
	"accounting",
	"analytics",
	"access",
];

export type AutomationStepKind =
	| "trigger"
	| "query"
	| "branch"
	| "for_each"
	| "action"
	| "delay"
	| "approval"
	| "notify";

export interface AutomationStepDef {
	key: string;
	label: string;
	kind: AutomationStepKind;
	description?: string;
	next?: string[];
	idempotent?: boolean;
}

export type AutomationRunStatus =
	| "queued"
	| "running"
	| "waiting"
	| "succeeded"
	| "failed"
	| "cancelled";

export type AutomationTriggerKind = "schedule" | "event" | "manual";
export type AutomationRunTriggerKind =
	| AutomationTriggerKind
	| "dry_run"
	| "retry";

export interface AutomationDefinitionDto {
	slug: string;
	name: string;
	description: string;
	workflow_domain: WorkflowDomain;
	trigger_kind: AutomationTriggerKind;
	event_name: string | null;
	default_schedule: string | null;
	schedule_override: string | null;
	effective_schedule: string | null;
	timezone: string;
	enabled: boolean;
	steps: AutomationStepDef[];
	input_schema: Record<string, unknown>;
	source_file: string;
	code_hash: string;
	run_count: number;
	failed_count_30d: number;
	last_run_at: string | null;
	last_status: AutomationRunStatus | null;
	next_run_at: string | null;
	updated_at: string;
}

export type AutomationStepRunStatus =
	| "pending"
	| "running"
	| "succeeded"
	| "failed"
	| "skipped"
	| "reused"
	| "waiting";

export interface AutomationStepRunDto {
	id: string;
	run_id: string;
	step_index: number;
	step_key: string;
	step_label: string;
	step_kind: AutomationStepKind;
	status: AutomationStepRunStatus;
	input_json: unknown;
	output_json: unknown;
	logs: string[];
	error_message: string | null;
	attempt: number;
	duration_ms: number | null;
	started_at: string | null;
	completed_at: string | null;
}

export interface AutomationRunDto {
	id: string;
	automation_slug: string;
	automation_name: string;
	workflow_domain: WorkflowDomain;
	trigger_kind: AutomationRunTriggerKind;
	status: AutomationRunStatus;
	dry_run: boolean;
	actor_email: string | null;
	parent_run_id: string | null;
	resume_from_step_index: number | null;
	input_json: Record<string, unknown>;
	output_json: Record<string, unknown> | null;
	error_message: string | null;
	duration_ms: number | null;
	started_at: string | null;
	completed_at: string | null;
	created_at: string;
	steps?: AutomationStepRunDto[];
}

export interface AutomationImpactItem {
	label: string;
	entity_id?: string;
	action: string;
	detail?: string;
}

export interface AutomationImpact {
	summary: string;
	affected_count: number;
	items: AutomationImpactItem[];
}

export interface DryRunResponse {
	run: AutomationRunDto;
	impact: AutomationImpact;
}

export type ProposeChangeType =
	| "modify_logic"
	| "change_schedule"
	| "fix_failure"
	| "disable_or_retire";

export interface ProposeChangePayload {
	title: string;
	description: string;
	change_type: ProposeChangeType;
	run_id?: string;
	step_key?: string;
}

export interface ProposeNewPayload {
	workflow_domain: WorkflowDomain;
	title: string;
	trigger_description: string;
	desired_outcome: string;
	target_objects?: string[];
}

export interface ProposalTicketResponse {
	ticket_id: string;
	ticket_number: number;
	subject: string;
}

export interface AutomationFilters {
	domain?: WorkflowDomain;
	enabled?: boolean;
	q?: string;
}

export interface AutomationRunFilters {
	slug?: string;
	domain?: WorkflowDomain;
	status?: AutomationRunStatus;
	dry_run?: boolean;
	limit?: number;
}

const BASE = "/v2/admin";

async function automationFetch<T>(
	path: string,
	init: { method?: "GET" | "POST" | "PATCH"; body?: unknown } = {},
): Promise<T> {
	const res = await staffFetch(`${API_BASE_URL}${BASE}${path}`, {
		body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
		credentials: "include",
		headers:
			init.body !== undefined
				? { "Content-Type": "application/json" }
				: undefined,
		method: init.method ?? "GET",
	});
	await ensureOk(res);
	return (await res.json()) as T;
}

function withQuery(
	path: string,
	params: Record<string, string | number | boolean | undefined>,
): string {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined && value !== "") search.set(key, String(value));
	}
	const qs = search.toString();
	return qs ? `${path}?${qs}` : path;
}

/** True when a mutation failed because the caller lacks the policy. */
export function isForbidden(error: unknown): boolean {
	return error instanceof ApiRequestError && error.status === 403;
}

export const automationKeys = {
	all: ["staff", "automations"] as const,
	detail: (slug: string) => [...automationKeys.all, "detail", slug] as const,
	list: (filters: AutomationFilters) =>
		[...automationKeys.all, "list", filters] as const,
	run: (runId: string) => [...automationKeys.all, "run", runId] as const,
	runs: (filters: AutomationRunFilters) =>
		[...automationKeys.all, "runs", filters] as const,
};

export function useAutomations(filters: AutomationFilters = {}) {
	return useQuery({
		queryFn: () =>
			automationFetch<{ automations: AutomationDefinitionDto[] }>(
				withQuery("/automations", { ...filters }),
			).then((r) => r.automations),
		queryKey: automationKeys.list(filters),
	});
}

export function useAutomation(slug: string | null) {
	return useQuery({
		enabled: Boolean(slug),
		queryFn: () =>
			automationFetch<{
				automation: AutomationDefinitionDto;
				recent_runs: AutomationRunDto[];
			}>(`/automations/${encodeURIComponent(slug ?? "")}`),
		queryKey: automationKeys.detail(slug ?? ""),
	});
}

export function useUpdateAutomation() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			slug,
			...body
		}: {
			slug: string;
			enabled?: boolean;
			schedule_override?: string | null;
			timezone?: string;
		}) =>
			automationFetch<{ automation: AutomationDefinitionDto }>(
				`/automations/${encodeURIComponent(slug)}`,
				{ body, method: "PATCH" },
			).then((r) => r.automation),
		onSuccess: () => qc.invalidateQueries({ queryKey: automationKeys.all }),
	});
}

export function useDryRunAutomation() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			slug,
			input,
		}: {
			slug: string;
			input?: Record<string, unknown>;
		}) =>
			automationFetch<DryRunResponse>(
				`/automations/${encodeURIComponent(slug)}/dry-run`,
				{ body: { input }, method: "POST" },
			),
		onSuccess: () => qc.invalidateQueries({ queryKey: automationKeys.all }),
	});
}

export function useRunAutomation() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			slug,
			input,
			idempotency_key,
		}: {
			slug: string;
			input?: Record<string, unknown>;
			idempotency_key?: string;
		}) =>
			automationFetch<{ run: AutomationRunDto }>(
				`/automations/${encodeURIComponent(slug)}/run`,
				{ body: { idempotency_key, input }, method: "POST" },
			).then((r) => r.run),
		onSuccess: () => qc.invalidateQueries({ queryKey: automationKeys.all }),
	});
}

export function useProposeAutomationChange() {
	return useMutation({
		mutationFn: ({ slug, ...body }: ProposeChangePayload & { slug: string }) =>
			automationFetch<ProposalTicketResponse>(
				`/automations/${encodeURIComponent(slug)}/propose-change`,
				{ body, method: "POST" },
			),
	});
}

export function useProposeNewAutomation() {
	return useMutation({
		mutationFn: (body: ProposeNewPayload) =>
			automationFetch<ProposalTicketResponse>("/automations/propose-new", {
				body,
				method: "POST",
			}),
	});
}

export function useAutomationRuns(filters: AutomationRunFilters = {}) {
	return useQuery({
		queryFn: () =>
			automationFetch<{ runs: AutomationRunDto[] }>(
				withQuery("/automation-runs", { limit: 100, ...filters }),
			).then((r) => r.runs),
		queryKey: automationKeys.runs(filters),
	});
}

const LIVE_STATUSES: readonly AutomationRunStatus[] = [
	"queued",
	"running",
	"waiting",
];

export function useAutomationRun(runId: string | null) {
	return useQuery({
		enabled: Boolean(runId),
		queryFn: () =>
			automationFetch<{ run: AutomationRunDto }>(
				`/automation-runs/${encodeURIComponent(runId ?? "")}`,
			).then((r) => r.run),
		queryKey: automationKeys.run(runId ?? ""),
		// Poll while the run is still moving so the step overlay stays live.
		refetchInterval: (query) =>
			query.state.data && LIVE_STATUSES.includes(query.state.data.status)
				? 2000
				: false,
	});
}

export function useRetryAutomationRun() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			runId,
			from_step_index,
			dry_run,
		}: {
			runId: string;
			from_step_index?: number;
			dry_run?: boolean;
		}) =>
			automationFetch<{ run: AutomationRunDto }>(
				`/automation-runs/${encodeURIComponent(runId)}/retry`,
				{ body: { dry_run, from_step_index }, method: "POST" },
			).then((r) => r.run),
		onSuccess: () => qc.invalidateQueries({ queryKey: automationKeys.all }),
	});
}

// Labels and colours, shared by the tables, the graph and the drawers.

export function domainLabel(domain: WorkflowDomain): string {
	switch (domain) {
		case "support":
			return t`Support`;
		case "sales":
			return t`Sales`;
		case "gtm":
			return t`Go-To-Market`;
		case "communications":
			return t`Communications`;
		case "renewals":
			return t`Renewals`;
		case "accounting":
			return t`Accounting`;
		case "analytics":
			return t`Analytics`;
		case "access":
			return t`Access`;
	}
}

export function triggerLabel(kind: AutomationRunTriggerKind): string {
	switch (kind) {
		case "schedule":
			return t`Schedule`;
		case "event":
			return t`Event`;
		case "manual":
			return t`Manual`;
		case "dry_run":
			return t`Dry run`;
		case "retry":
			return t`Rerun`;
	}
}

export function stepKindLabel(kind: AutomationStepKind): string {
	switch (kind) {
		case "trigger":
			return t`Trigger`;
		case "query":
			return t`Query`;
		case "branch":
			return t`Branch`;
		case "for_each":
			return t`For each`;
		case "action":
			return t`Action`;
		case "delay":
			return t`Delay`;
		case "approval":
			return t`Approval`;
		case "notify":
			return t`Notify`;
	}
}

export type AnyStatus = AutomationRunStatus | AutomationStepRunStatus;

export function statusLabel(status: AnyStatus): string {
	switch (status) {
		case "queued":
			return t`Queued`;
		case "running":
			return t`Running`;
		case "waiting":
			return t`Waiting`;
		case "succeeded":
			return t`Succeeded`;
		case "failed":
			return t`Failed`;
		case "cancelled":
			return t`Cancelled`;
		case "pending":
			return t`Pending`;
		case "skipped":
			return t`Skipped`;
		case "reused":
			return t`Reused`;
	}
}

export function statusColor(status: AnyStatus): StaffBadgeColor {
	switch (status) {
		case "succeeded":
			return "green";
		case "failed":
			return "red";
		case "running":
			return "primary";
		case "waiting":
		case "reused":
			return "limeYellow";
		default:
			return "gray";
	}
}

/** The CSS token behind a status dot. */
export function statusToken(status: AnyStatus): string {
	switch (statusColor(status)) {
		case "green":
			return "var(--app-success)";
		case "red":
			return "var(--app-danger)";
		case "primary":
			return "var(--app-action)";
		case "limeYellow":
			return "var(--app-warning)";
		default:
			return "var(--app-muted)";
	}
}

export function formatDuration(ms: number | null | undefined): string {
	if (ms === null || ms === undefined) return "";
	if (ms < 1000) return `${Math.round(ms)} ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
	const minutes = Math.floor(ms / 60_000);
	const seconds = Math.round((ms % 60_000) / 1000);
	return `${minutes}m ${seconds}s`;
}

const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
	day: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	month: "short",
	timeZone: "Europe/Amsterdam",
});

export function formatDateTime(iso: string | null | undefined): string {
	if (!iso) return "";
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? "" : DATE_TIME.format(d);
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function parseCronInt(raw: string, min: number, max: number): number | null {
	if (!/^\d+$/.test(raw)) return null;
	const value = Number.parseInt(raw, 10);
	return value >= min && value <= max ? value : null;
}

function ordinalDay(day: number): string {
	const mod100 = day % 100;
	if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
	switch (day % 10) {
		case 1:
			return `${day}st`;
		case 2:
			return `${day}nd`;
		case 3:
			return `${day}rd`;
		default:
			return `${day}th`;
	}
}

function weekdayPlural(dow: number): string {
	switch (dow) {
		case 0:
		case 7:
			return t`Sundays`;
		case 1:
			return t`Mondays`;
		case 2:
			return t`Tuesdays`;
		case 3:
			return t`Wednesdays`;
		case 4:
			return t`Thursdays`;
		case 5:
			return t`Fridays`;
		case 6:
			return t`Saturdays`;
		default:
			return String(dow);
	}
}

/** Translates common 5-field cron expressions into plain English. */
export function humanizeCron(cron: string | null, _timezone?: string): string {
	if (!cron || cron.trim() === "") return t`Manual`;
	const trimmed = cron.trim();
	const parts = trimmed.split(/\s+/);
	if (parts.length !== 5) return trimmed;
	const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;
	if (month !== "*") return trimmed;

	const minNum = parseCronInt(minute, 0, 59);
	const hourNum = parseCronInt(hour, 0, 23);

	if (hour === "*" && dayOfMonth === "*" && dayOfWeek === "*") {
		if (minute === "*") return t`Every minute`;
		const stepMatch = /^\*\/(\d+)$/.exec(minute);
		if (stepMatch) {
			const step = Number.parseInt(stepMatch[1], 10);
			if (step === 1) return t`Every minute`;
			if (step > 1 && step < 60) return t`Every ${step} minutes`;
		}
		if (minNum !== null) {
			return minNum === 0 ? t`Every hour` : t`Hourly at :${pad2(minNum)}`;
		}
	}

	if (minNum !== null && dayOfMonth === "*" && dayOfWeek === "*") {
		const hourStep = /^\*\/(\d+)$/.exec(hour);
		if (hourStep) {
			const step = Number.parseInt(hourStep[1], 10);
			if (step === 1) {
				return minNum === 0 ? t`Every hour` : t`Hourly at :${pad2(minNum)}`;
			}
			if (step > 1 && step < 24) {
				return minNum === 0
					? t`Every ${step} hours`
					: t`Every ${step} hours at :${pad2(minNum)}`;
			}
		}
	}

	if (minNum !== null && hourNum !== null) {
		const time = `${pad2(hourNum)}:${pad2(minNum)}`;
		if (dayOfMonth === "*" && dayOfWeek === "*") return t`Daily at ${time}`;
		if (dayOfMonth === "*" && dayOfWeek === "1-5")
			return t`Weekdays at ${time}`;
		if (
			dayOfMonth === "*" &&
			(dayOfWeek === "0,6" || dayOfWeek === "6,0" || dayOfWeek === "6-7")
		) {
			return t`Weekends at ${time}`;
		}
		if (dayOfMonth === "*") {
			const dow = parseCronInt(dayOfWeek, 0, 7);
			if (dow !== null) return t`${weekdayPlural(dow)} at ${time}`;
		}
		if (dayOfWeek === "*") {
			const dom = parseCronInt(dayOfMonth, 1, 31);
			if (dom !== null) return t`${ordinalDay(dom)} of month at ${time}`;
		}
	}

	return trimmed;
}

/** Formats raw cron and timezone for an engineer tooltip. */
export function formatCronTooltip(cron: string, timezone?: string): string {
	const trimmed = cron.trim();
	return timezone ? `${trimmed} · ${timezone}` : trimmed;
}
