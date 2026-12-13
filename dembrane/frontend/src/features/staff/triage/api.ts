import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/apiJson";

export type TriageQueueKey =
	| "all"
	| "proposal"
	| "support"
	| "task"
	| "signup"
	| "feedback"
	| "training"
	| "snoozed";

export type TriageItemKind =
	| "proposal"
	| "support"
	| "task"
	| "signup"
	| "calculator"
	| "feedback"
	| "training"
	| (string & {});

export type TriagePriority = "urgent" | "high" | "normal";
export type TriageState = "open" | "snoozed" | "done" | "dismissed";

export interface TriageItem {
	/** The backend's own item kind (ticket, signal, task...), used in action paths. */
	apiKind: string;
	createdAt: string;
	href: string | null;
	id: string;
	itemId: string;
	itemKind: TriageItemKind;
	orgId: string | null;
	orgName: string | null;
	payload: Record<string, unknown>;
	personEmail: string | null;
	priority: TriagePriority;
	proposalKind: string | null;
	queue: Exclude<TriageQueueKey, "all" | "snoozed">;
	snoozedUntil: string | null;
	source: string | null;
	state: TriageState;
	subtitle: string | null;
	summary: string | null;
	ticketId: string | null;
	title: string;
}

export interface TriageQueueCounts {
	all: number;
	feedback: number;
	proposal: number;
	signup: number;
	snoozed: number;
	support: number;
	task: number;
	training: number;
}

export interface TriageListData {
	counts: TriageQueueCounts;
	items: TriageItem[];
}

export interface TriageActPayload {
	action: "done" | "snooze" | "dismiss" | "reopen";
	itemId: string;
	itemKind: string;
	snoozedUntil?: string;
}

export interface DecideProposalPayload {
	decision: "approve" | "decline";
	note?: string;
	proposalId: string;
}

export interface CreateProposalPayload {
	kind: string;
	org_id?: string | null;
	payload?: Record<string, unknown>;
	person_email?: string | null;
	source?: string;
	summary?: string | null;
	title: string;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as UnknownRecord)
		: {};
}

function asString(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

function asOptionalString(value: unknown): string | null {
	return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	return null;
}

export function normalizeItemKind(raw: string): TriageItemKind {
	const value = raw.trim().toLowerCase();
	switch (value) {
		case "proposal":
		case "proposals":
		case "sam_proposal":
			return "proposal";
		case "support":
		case "ticket":
		case "support_ticket":
			return "support";
		case "task":
		case "tasks":
		case "customer_task":
		case "account_task":
			return "task";
		case "calculator":
		case "calculator_lead":
			return "calculator";
		case "signup":
		case "signal":
		case "sign_up":
		case "sign-up":
		case "lead":
			return "signup";
		case "feedback":
		case "response_feedback":
		case "model_response_feedback":
			return "feedback";
		case "training":
		case "training_request":
			return "training";
		default:
			return value || "proposal";
	}
}

export function queueForItemKind(
	kind: TriageItemKind,
): Exclude<TriageQueueKey, "all" | "snoozed"> {
	switch (kind) {
		case "proposal":
			return "proposal";
		case "support":
			return "support";
		case "task":
			return "task";
		case "signup":
		case "calculator":
			return "signup";
		case "feedback":
			return "feedback";
		case "training":
			return "training";
		default:
			return "proposal";
	}
}

function normalizePriority(raw: unknown): TriagePriority {
	const value = asString(raw, "normal").trim().toLowerCase();
	if (value === "urgent" || value === "critical" || value === "p0") {
		return "urgent";
	}
	if (value === "high" || value === "p1") return "high";
	return "normal";
}

function normalizeState(
	raw: unknown,
	snoozedUntil: string | null,
): TriageState {
	const value = asString(raw, "").trim().toLowerCase();
	if (value === "done" || value === "resolved" || value === "completed") {
		return "done";
	}
	if (value === "dismissed" || value === "archived" || value === "declined") {
		return "dismissed";
	}
	if (value === "snoozed") return "snoozed";
	if (snoozedUntil) {
		const ts = Date.parse(snoozedUntil);
		if (!Number.isNaN(ts) && ts > Date.now()) return "snoozed";
	}
	return "open";
}

export function resolveTriageDeepLink(
	item: Pick<TriageItem, "href" | "itemKind" | "itemId" | "orgId" | "ticketId">,
): { label: string; to: string } | null {
	if (item.href) {
		return {
			label: "Open record",
			to: item.href.replace(/^\/admin(?=\/|$|\?|#)/, "/staff"),
		};
	}
	if (item.itemKind === "support") {
		const targetTicket = item.ticketId ?? item.itemId;
		return {
			label: "Open ticket",
			to: `/staff/support/${encodeURIComponent(targetTicket)}`,
		};
	}
	if (item.itemKind === "training") {
		return { label: "Open training", to: "/staff/training" };
	}
	if (item.itemKind === "feedback") {
		return { label: "Open feedback", to: "/staff/response-feedback" };
	}
	if (item.orgId) {
		return {
			label: "Open organisation",
			to: `/staff/accounts/${encodeURIComponent(item.orgId)}`,
		};
	}
	if (item.itemKind === "signup" || item.itemKind === "calculator") {
		return {
			label: "Open organisations",
			to: "/staff/organisations?preset=signups",
		};
	}
	return null;
}

export function computeQueueCounts(
	items: readonly TriageItem[],
): TriageQueueCounts {
	const counts: TriageQueueCounts = {
		all: 0,
		feedback: 0,
		proposal: 0,
		signup: 0,
		snoozed: 0,
		support: 0,
		task: 0,
		training: 0,
	};

	for (const item of items) {
		if (item.state === "done" || item.state === "dismissed") continue;
		if (item.state === "snoozed") {
			counts.snoozed += 1;
			continue;
		}
		counts.all += 1;
		counts[item.queue] += 1;
	}

	return counts;
}

export function normalizeTriageResponse(raw: unknown): TriageListData {
	const root = asRecord(raw);
	const rawItems = Array.isArray(raw)
		? raw
		: Array.isArray(root.items)
			? root.items
			: Array.isArray(root.triage)
				? root.triage
				: [];

	const items: TriageItem[] = rawItems.map((entry, idx) => {
		const row = asRecord(entry);
		const apiKind = asString(
			row.item_kind ?? row.itemKind ?? row.kind ?? row.type,
			"proposal",
		);
		const itemKind = normalizeItemKind(apiKind);
		const itemId = asString(
			row.item_id ?? row.itemId ?? row.id,
			`item-${idx + 1}`,
		);
		const snoozedUntil = asOptionalString(
			row.snoozed_until ?? row.snoozedUntil,
		);
		const state = normalizeState(row.state ?? row.status, snoozedUntil);
		const orgId = asOptionalString(row.org_id ?? row.orgId);
		const orgName = asOptionalString(
			row.org_name ?? row.orgName ?? row.organisation_name,
		);
		const personEmail = asOptionalString(
			row.person_email ??
				row.personEmail ??
				row.email ??
				row.requester_email ??
				row.actor_email,
		);
		const subtitle =
			asOptionalString(row.subtitle) ??
			([orgName, personEmail].filter(Boolean).join(" · ") || null);
		const meta = asRecord(row.meta);
		const payload = asRecord(
			row.payload ?? row.meta ?? row.metadata ?? row.details,
		);

		return {
			apiKind,
			createdAt: asString(
				row.created_at ?? row.createdAt ?? row.updated_at,
				new Date().toISOString(),
			),
			href: asOptionalString(row.href ?? row.to),
			id: `${itemKind}:${itemId}`,
			itemId,
			itemKind,
			orgId,
			orgName,
			payload,
			personEmail,
			priority: normalizePriority(row.priority),
			proposalKind: asOptionalString(
				row.proposal_kind ?? row.proposalKind ?? meta.kind,
			),
			queue: queueForItemKind(itemKind),
			snoozedUntil,
			source: asOptionalString(row.source ?? meta.source),
			state,
			subtitle,
			summary:
				itemKind === "support"
					? null
					: asOptionalString(
							row.summary ?? row.description ?? row.body ?? row.preview,
						),
			ticketId: asOptionalString(
				row.ticket_id ??
					row.ticketId ??
					row.linked_ticket_id ??
					meta.linked_ticket_id,
			),
			title: asString(
				row.title ?? row.subject ?? row.name,
				`Item ${itemId.slice(0, 8)}`,
			),
		};
	});

	const derivedCounts = computeQueueCounts(items);
	const rawCounts = asRecord(root.counts);
	const counts: TriageQueueCounts = {
		all:
			asNumber(rawCounts.all ?? rawCounts.total_open ?? rawCounts.open) ??
			derivedCounts.all,
		feedback:
			asNumber(rawCounts.feedback ?? rawCounts.response_feedback) ??
			derivedCounts.feedback,
		proposal:
			asNumber(rawCounts.proposal ?? rawCounts.proposals) ??
			derivedCounts.proposal,
		signup:
			asNumber(
				rawCounts.signup ??
					rawCounts.signups ??
					rawCounts.signal ??
					rawCounts.calculator,
			) ?? derivedCounts.signup,
		snoozed: asNumber(rawCounts.snoozed) ?? derivedCounts.snoozed,
		support:
			asNumber(rawCounts.support ?? rawCounts.ticket ?? rawCounts.tickets) ??
			derivedCounts.support,
		task:
			asNumber(rawCounts.task ?? rawCounts.tasks ?? rawCounts.customer_tasks) ??
			derivedCounts.task,
		training:
			asNumber(rawCounts.training ?? rawCounts.training_requests) ??
			derivedCounts.training,
	};

	return { counts, items };
}

export function apiKindForQueue(
	queue: TriageQueueKey,
): "all" | "proposal" | "ticket" | "task" | "signal" | "feedback" | "training" {
	switch (queue) {
		case "proposal":
			return "proposal";
		case "support":
			return "ticket";
		case "task":
			return "task";
		case "signup":
			return "signal";
		case "feedback":
			return "feedback";
		case "training":
			return "training";
		default:
			return "all";
	}
}

export const staffTriageKeys = {
	all: ["v2", "admin", "triage"] as const,
	filtered: (kind: string) => ["v2", "admin", "triage", kind] as const,
};

// The sidebar stays mounted across workflows. It never needs recipient or
// ticket details, and a failed badge should not retry a rate-limited request.
export function useOpenTriageCount(enabled: boolean) {
	const result = useQuery({
		enabled,
		queryFn: async ({ signal }) => {
			const counts = await apiJson<{ total_open: number }>(
				"/v2/admin/triage/count",
				{ signal },
			);
			return Number.isSafeInteger(counts.total_open) && counts.total_open > 0
				? counts.total_open
				: 0;
		},
		queryKey: [...staffTriageKeys.all, "count"],
		retry: false,
		staleTime: 60_000,
	});
	return enabled && !result.isError ? (result.data ?? 0) : 0;
}

export function useTriageQueue(opts?: {
	enabled?: boolean;
	kind?:
		| "all"
		| "proposal"
		| "ticket"
		| "task"
		| "signal"
		| "feedback"
		| "training";
}) {
	const kindParam = opts?.kind && opts.kind !== "all" ? opts.kind : null;
	const openUrl = kindParam
		? `/v2/admin/triage?kind=${encodeURIComponent(kindParam)}`
		: "/v2/admin/triage";
	return useQuery({
		enabled: opts?.enabled ?? true,
		// The backend lists one state at a time; the Snoozed tab needs both.
		queryFn: async ({ signal }) => {
			const [open, snoozed] = await Promise.all([
				apiJson<unknown>(openUrl, { signal }),
				apiJson<unknown>("/v2/admin/triage?state=snoozed", { signal }),
			]);
			const data = normalizeTriageResponse(open);
			const seen = new Set(data.items.map((item) => item.id));
			const extra = normalizeTriageResponse(snoozed).items.filter(
				(item) => !seen.has(item.id),
			);
			return { counts: data.counts, items: [...data.items, ...extra] };
		},
		queryKey: kindParam
			? staffTriageKeys.filtered(kindParam)
			: staffTriageKeys.all,
		staleTime: 15_000,
	});
}

export function useTriageAct() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			itemKind,
			itemId,
			action,
			snoozedUntil,
		}: TriageActPayload) =>
			apiJson<unknown>(
				`/v2/admin/triage/${encodeURIComponent(itemKind)}/${encodeURIComponent(itemId)}/act`,
				{
					body: {
						action,
						...(snoozedUntil ? { snoozed_until: snoozedUntil } : {}),
					},
					method: "POST",
				},
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffTriageKeys.all });
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "overview"] });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "response-feedback", "triage-states"],
			});
		},
	});
}

export function useDecideProposal() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ proposalId, decision, note }: DecideProposalPayload) =>
			apiJson<unknown>(
				`/v2/admin/proposals/${encodeURIComponent(proposalId)}/decide`,
				{
					body: {
						decision: decision === "approve" ? "approved" : "dismissed",
						...(note ? { note } : {}),
					},
					method: "POST",
				},
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffTriageKeys.all });
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "overview"] });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "response-feedback", "triage-states"],
			});
		},
	});
}

export function useCreateProposal() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (body: CreateProposalPayload) =>
			apiJson<unknown>("/v2/admin/proposals", {
				body: {
					...body,
					source: body.source ?? "staff",
				},
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffTriageKeys.all });
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "overview"] });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "response-feedback", "triage-states"],
			});
		},
	});
}
