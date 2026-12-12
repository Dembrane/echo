import {
	keepPreviousData,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { draftId } from "@/features/support/api";
import type {
	StaffOpenRequest,
	StaffTicket,
} from "@/features/support/staff/api";
import { apiJson } from "@/lib/apiJson";
import { ensureOk } from "@/lib/errors/read";
import { hasOwn } from "@/lib/hasOwn";

const SUPPORT_BASE = "/v2/admin/support";
const FEEDBACK_BASE = "/v2/admin/response-feedback";

export type TicketPriority = "urgent" | "high" | "normal" | "low";

export type MacroVisibility = "public" | "internal_note";

export type FeedbackTriageStatus =
	| "untriaged"
	| "reviewed"
	| "ticket_opened"
	| "dismissed";

export interface SupportLabel {
	id: string;
	slug: string;
	name: string;
	color: string | null;
	created_at?: string;
}

export interface CreateSupportLabelPayload {
	name: string;
	slug?: string;
	color?: string | null;
}

export interface TicketMeta {
	ticket_id: string;
	priority: TicketPriority;
	snoozed_until: string | null;
	sla_due_at: string | null;
	status?: string | null;
	labels: SupportLabel[];
	label_ids?: string[];
}

export interface TicketTriagePatch {
	priority?: TicketPriority;
	snoozed_until?: string | null;
	sla_due_at?: string | null;
	label_ids?: string[];
}

/** Safe triage fields only: status and assignee go through the ticket's own versioned calls. */
export interface BulkTicketPayload {
	ticket_ids: string[];
	priority?: TicketPriority;
	category?: string | null;
	add_label_id?: string;
	snoozed_until?: string | null;
}

export interface BulkTicketResult {
	updated_count: number;
	ticket_ids: string[];
}

export interface SupportMacro {
	id: string;
	shortcut: string;
	title: string;
	body: string;
	visibility: MacroVisibility;
	set_category: string | null;
	set_priority: TicketPriority | null;
	set_status: string | null;
	created_by?: string | null;
	created_at?: string;
	updated_at?: string;
}

export interface CreateSupportMacroPayload {
	shortcut: string;
	title: string;
	body: string;
	visibility?: MacroVisibility;
	set_category?: string | null;
	set_priority?: TicketPriority | null;
	set_status?: string | null;
}

export interface UpdateSupportMacroPayload {
	id: string;
	shortcut?: string;
	title?: string;
	body?: string;
	visibility?: MacroVisibility;
	set_category?: string | null;
	set_priority?: TicketPriority | null;
	set_status?: string | null;
}

export interface CustomerCardPerson {
	id: string;
	name: string | null;
	email: string | null;
	avatar?: string | null;
	certified?: boolean;
	trained?: boolean;
	certification_status?: string | null;
	role?: string | null;
}

export interface CustomerCardOrganisation {
	id: string;
	name: string;
	tier?: string | null;
	plan?: string | null;
	workspace_count?: number;
	shared_workspace_id?: string | null;
	shared_workspace_name?: string | null;
	status?: string | null;
}

export interface CustomerCardTicketCounts {
	open: number;
	resolved: number;
	total?: number;
}

export interface CustomerCardFeedbackSnippet {
	id: string;
	rating?: string | null;
	comment: string | null;
	prompt?: string | null;
	reasons?: string[];
	created_at?: string | null;
	date_created?: string | null;
	workspace_name?: string | null;
}

export interface CustomerCardData {
	ticket_id?: string;
	person: CustomerCardPerson | null;
	organisation: CustomerCardOrganisation | null;
	tickets: CustomerCardTicketCounts;
	recent_negative_feedback: CustomerCardFeedbackSnippet[];
}

export interface FeedbackTriageState {
	feedback_id: string;
	triage_status: FeedbackTriageStatus;
	linked_ticket_id: string | null;
}

export interface PatchFeedbackTriagePayload {
	feedbackId: string;
	triage_status: FeedbackTriageStatus;
	linked_ticket_id?: string | null;
}

export interface CreateFollowUpTicketPayload {
	clientTicketId?: string;
	feedbackId: string;
	subject: string;
	body: string;
	internal: boolean;
	requester_email: string | null;
	workspace_id: string | null;
}

export interface SupportLanguageDescriptor {
	code: string;
	name: string;
}

export interface CachedThreadTranslation {
	detected_language_code: string;
	detected_language_name: string;
	subject_en: string;
	messages_en: Record<string, string>;
	translated_at: string;
}

export interface TicketTranslationStatus {
	ticket_id: string;
	client_locale: string | null;
	cached: CachedThreadTranslation | null;
}

export interface TranslateThreadPayload {
	force?: boolean;
}

export interface TranslateThreadResult extends TicketTranslationStatus {
	cached: CachedThreadTranslation;
	from_cache: boolean;
}

export interface TranslateReplyPayload {
	body: string;
	target_language?: string;
}

export interface ReplyTranslationResult {
	translated_body: string;
	back_translation_en: string;
	target_language_code: string;
	target_language_name: string;
}

export const SUPPORT_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
	ar: "Arabic",
	bg: "Bulgarian",
	cs: "Czech",
	da: "Danish",
	de: "German",
	el: "Greek",
	en: "English",
	es: "Spanish",
	et: "Estonian",
	fi: "Finnish",
	fr: "French",
	he: "Hebrew",
	hi: "Hindi",
	hr: "Croatian",
	hu: "Hungarian",
	id: "Indonesian",
	it: "Italian",
	ja: "Japanese",
	ko: "Korean",
	lt: "Lithuanian",
	lv: "Latvian",
	nb: "Norwegian",
	nl: "Dutch",
	no: "Norwegian",
	pl: "Polish",
	pt: "Portuguese",
	ro: "Romanian",
	sk: "Slovak",
	sl: "Slovenian",
	sv: "Swedish",
	th: "Thai",
	tr: "Turkish",
	uk: "Ukrainian",
	vi: "Vietnamese",
	zh: "Chinese",
};

const LANGUAGE_NAME_TO_CODE: ReadonlyMap<string, string> = new Map(
	Object.entries(SUPPORT_LANGUAGE_NAMES).map(([code, name]) => [
		name.toLowerCase(),
		code === "nb" ? "no" : code,
	]),
);

export function resolveSupportLanguage(
	raw: string | null | undefined,
): SupportLanguageDescriptor | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;

	const lower = trimmed.toLowerCase();
	if (hasOwn(SUPPORT_LANGUAGE_NAMES, lower)) {
		const canonical = lower === "nb" ? "no" : lower;
		return {
			code: canonical,
			name: SUPPORT_LANGUAGE_NAMES[canonical],
		};
	}

	const byName = LANGUAGE_NAME_TO_CODE.get(lower);
	if (byName) {
		return {
			code: byName,
			name: SUPPORT_LANGUAGE_NAMES[byName],
		};
	}

	const primary = lower.split(/[-_]/)[0] ?? "";
	if (primary && hasOwn(SUPPORT_LANGUAGE_NAMES, primary)) {
		const canonical = primary === "nb" ? "no" : primary;
		return {
			code: canonical,
			name: SUPPORT_LANGUAGE_NAMES[canonical],
		};
	}

	return null;
}

async function adminDeleteJson<T>(path: string): Promise<T> {
	const res = await fetch(`${API_BASE_URL}${path}`, {
		credentials: "include",
		method: "DELETE",
	});
	await ensureOk(res);
	const text = await res.text();
	return (text ? JSON.parse(text) : { deleted: true }) as T;
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function unwrapArray<T>(payload: unknown, keys: readonly string[]): T[] {
	if (Array.isArray(payload)) return payload as T[];
	const record = asRecord(payload);
	if (!record) return [];
	for (const key of keys) {
		if (Array.isArray(record[key])) return record[key] as T[];
	}
	return [];
}

function unwrapEntity<T>(payload: unknown, key: string): T {
	const record = asRecord(payload);
	if (record && key in record) return record[key] as T;
	return payload as T;
}

export function normalizePriority(value: unknown): TicketPriority {
	if (
		value === "urgent" ||
		value === "high" ||
		value === "normal" ||
		value === "low"
	) {
		return value;
	}
	return "normal";
}

export function normalizeTriageStatus(value: unknown): FeedbackTriageStatus {
	if (
		value === "untriaged" ||
		value === "reviewed" ||
		value === "ticket_opened" ||
		value === "dismissed"
	) {
		return value;
	}
	if (value === "open") return "untriaged";
	return "untriaged";
}

function normalizeTicketMeta(
	payload: unknown,
	fallbackTicketId = "",
): TicketMeta {
	const raw = unwrapEntity<Record<string, unknown>>(payload, "meta");
	const record = asRecord(raw) ?? {};
	const labels = Array.isArray(record.labels)
		? (record.labels as SupportLabel[])
		: [];
	const labelIds = Array.isArray(record.label_ids)
		? (record.label_ids as string[])
		: labels.map((label) => label.id);
	return {
		label_ids: labelIds,
		labels,
		priority: normalizePriority(record.priority),
		sla_due_at:
			typeof record.sla_due_at === "string" ? record.sla_due_at : null,
		snoozed_until:
			typeof record.snoozed_until === "string" ? record.snoozed_until : null,
		status: typeof record.status === "string" ? record.status : null,
		ticket_id:
			typeof record.ticket_id === "string"
				? record.ticket_id
				: typeof record.id === "string"
					? record.id
					: fallbackTicketId,
	};
}

function normalizeCustomerCard(payload: unknown): CustomerCardData {
	const raw = unwrapEntity<Record<string, unknown>>(payload, "card");
	const record = asRecord(raw) ?? {};
	const requester = asRecord(record.requester);
	const person: CustomerCardPerson | null = requester
		? {
				certified: requester.certified === true,
				email: typeof requester.email === "string" ? requester.email : null,
				// Person 360 is keyed on the app user; no link without one.
				id:
					typeof requester.app_user_id === "string"
						? requester.app_user_id
						: "",
				name:
					typeof requester.display_name === "string"
						? requester.display_name
						: null,
			}
		: (asRecord(record.person) as CustomerCardPerson | null);
	const rawOrg = asRecord(record.organisation);
	const organisation = rawOrg
		? ({
				...rawOrg,
				id: typeof rawOrg.org_id === "string" ? rawOrg.org_id : rawOrg.id,
			} as CustomerCardOrganisation)
		: null;
	const rawCounts =
		asRecord(record.tickets) ?? asRecord(record.ticket_counts) ?? {};
	const openCount =
		typeof rawCounts.open === "number"
			? rawCounts.open
			: typeof record.open_ticket_count === "number"
				? record.open_ticket_count
				: 0;
	const resolvedCount =
		typeof rawCounts.resolved === "number"
			? rawCounts.resolved
			: typeof record.resolved_ticket_count === "number"
				? record.resolved_ticket_count
				: 0;
	const totalCount =
		typeof rawCounts.total === "number"
			? rawCounts.total
			: openCount + resolvedCount;
	const snippets = Array.isArray(record.recent_negative_feedback)
		? (record.recent_negative_feedback as CustomerCardFeedbackSnippet[])
		: Array.isArray(record.negative_feedback)
			? (record.negative_feedback as CustomerCardFeedbackSnippet[])
			: [];
	return {
		organisation,
		person,
		recent_negative_feedback: snippets,
		ticket_id:
			typeof record.ticket_id === "string" ? record.ticket_id : undefined,
		tickets: {
			open: openCount,
			resolved: resolvedCount,
			total: totalCount,
		},
	};
}

function normalizeFeedbackTriageItem(
	raw: Record<string, unknown>,
	fallbackId = "",
): FeedbackTriageState {
	const feedbackId =
		typeof raw.feedback_id === "string"
			? raw.feedback_id
			: typeof raw.item_id === "string"
				? raw.item_id
				: typeof raw.id === "string"
					? raw.id
					: fallbackId;
	return {
		feedback_id: feedbackId,
		linked_ticket_id:
			typeof raw.linked_ticket_id === "string" ? raw.linked_ticket_id : null,
		triage_status: normalizeTriageStatus(raw.triage_status),
	};
}

function normalizeFeedbackTriageMap(
	payload: unknown,
): Record<string, FeedbackTriageState> {
	const out: Record<string, FeedbackTriageState> = Object.create(null);
	const list = unwrapArray<Record<string, unknown>>(payload, [
		"states",
		"items",
		"triage_states",
	]);
	if (list.length > 0) {
		for (const item of list) {
			const normalized = normalizeFeedbackTriageItem(item);
			if (normalized.feedback_id) {
				out[normalized.feedback_id] = normalized;
			}
		}
		return out;
	}
	const record = asRecord(payload);
	if (!record) return out;
	const nested =
		asRecord(record.states) ??
		asRecord(record.triage_states) ??
		asRecord(record.by_id) ??
		record;
	for (const [key, value] of Object.entries(nested)) {
		const entry = asRecord(value);
		if (!entry) continue;
		const normalized = normalizeFeedbackTriageItem(entry, key);
		if (normalized.feedback_id) {
			out[normalized.feedback_id] = normalized;
		}
	}
	return out;
}

export const supportEnhancementsKeys = {
	all: ["v2", "admin", "support-enhancements"] as const,
	customerCard: (ticketId: string) =>
		["v2", "admin", "support", "customer-card", ticketId] as const,
	feedbackTriageStates: (feedbackIds?: readonly string[]) =>
		[
			"v2",
			"admin",
			"response-feedback",
			"triage-states",
			feedbackIds && feedbackIds.length > 0
				? [...feedbackIds].sort().join(",")
				: "all",
		] as const,
	labels: () => ["v2", "admin", "support", "labels"] as const,
	macros: () => ["v2", "admin", "support", "macros"] as const,
	ticketMeta: (ticketId: string) =>
		["v2", "admin", "support", "ticket-meta", ticketId] as const,
	ticketsMetaBatch: (ticketIds: readonly string[]) =>
		[
			"v2",
			"admin",
			"support",
			"tickets-meta",
			[...ticketIds].sort().join(","),
		] as const,
	ticketTranslation: (ticketId: string) =>
		["v2", "admin", "support", "ticket-translation", ticketId] as const,
};

// ---------------------------------------------------------------------------
// Support labels (/api/v2/admin/support/labels)
// ---------------------------------------------------------------------------

export function useSupportLabels(enabled = true) {
	return useQuery({
		enabled,
		queryFn: async ({ signal }) => {
			const res = await apiJson<unknown>(`${SUPPORT_BASE}/labels`, { signal });
			return unwrapArray<SupportLabel>(res, ["labels", "items"]);
		},
		queryKey: supportEnhancementsKeys.labels(),
		staleTime: 60_000,
	});
}

export function useCreateSupportLabel() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateSupportLabelPayload) => {
			// The server requires a slug and normalises it, so the name stands in for a missing one.
			const res = await apiJson<unknown>(`${SUPPORT_BASE}/labels`, {
				body: { ...payload, slug: payload.slug || payload.name },
				method: "POST",
			});
			return unwrapEntity<SupportLabel>(res, "label");
		},
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: supportEnhancementsKeys.labels(),
			});
		},
	});
}

export function useDeleteSupportLabel() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (labelId: string) =>
			adminDeleteJson<{ deleted?: boolean }>(
				`${SUPPORT_BASE}/labels/${labelId}`,
			),
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: supportEnhancementsKeys.labels(),
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "support", "ticket-meta"],
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "support", "tickets-meta"],
			});
		},
	});
}

// ---------------------------------------------------------------------------
// Ticket meta, triage, and bulk actions
// ---------------------------------------------------------------------------

export function useTicketMeta(ticketId: string, enabled = true) {
	return useQuery({
		enabled: enabled && Boolean(ticketId),
		queryFn: async ({ signal }) => {
			const res = await apiJson<unknown>(
				`${SUPPORT_BASE}/tickets/${ticketId}/meta`,
				{ signal },
			);
			return normalizeTicketMeta(res, ticketId);
		},
		queryKey: supportEnhancementsKeys.ticketMeta(ticketId),
		staleTime: 15_000,
	});
}

/** 100 ids keep the query string near 4KB; the server takes at most 500. */
const META_CHUNK = 100;

export function useTicketsMetaBatch(
	ticketIds: readonly string[],
	enabled = true,
) {
	return useQuery({
		enabled: enabled && ticketIds.length > 0,
		// Show more or a new ticket changes the ids: the rows keep their badges meanwhile.
		placeholderData: keepPreviousData,
		queryFn: async ({ signal }) => {
			const chunks: string[][] = [];
			for (let i = 0; i < ticketIds.length; i += META_CHUNK)
				chunks.push(ticketIds.slice(i, i + META_CHUNK));
			const answers = await Promise.all(
				chunks.map((ids) =>
					apiJson<unknown>(
						`${SUPPORT_BASE}/tickets-meta?${new URLSearchParams({ ticket_ids: ids.join(",") })}`,
						{ signal },
					),
				),
			);
			// GET /tickets-meta answers { tickets: { [id]: meta } }.
			const out: Record<string, TicketMeta> = Object.create(null);
			for (const res of answers) {
				const tickets = asRecord(asRecord(res)?.tickets) ?? {};
				for (const [id, value] of Object.entries(tickets)) {
					if (asRecord(value)) out[id] = normalizeTicketMeta(value, id);
				}
			}
			return out;
		},
		queryKey: supportEnhancementsKeys.ticketsMetaBatch(ticketIds),
		staleTime: 15_000,
	});
}

export function usePatchTicketTriage(ticketId: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (patch: TicketTriagePatch) => {
			const res = await apiJson<unknown>(
				`${SUPPORT_BASE}/tickets/${ticketId}/triage`,
				{
					body: patch,
					method: "PATCH",
				},
			);
			return normalizeTicketMeta(res, ticketId);
		},
		onSuccess: (nextMeta) => {
			qc.setQueryData(supportEnhancementsKeys.ticketMeta(ticketId), nextMeta);
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "support", "tickets-meta"],
			});
			void qc.invalidateQueries({ queryKey: ["support", "staff", "inbox"] });
			void qc.invalidateQueries({
				queryKey: ["support", "staff", "ticket", ticketId],
			});
		},
	});
}

export function useBulkTicketAction() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: BulkTicketPayload) =>
			apiJson<BulkTicketResult>(`${SUPPORT_BASE}/tickets/bulk`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "support", "ticket-meta"],
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "support", "tickets-meta"],
			});
			void qc.invalidateQueries({ queryKey: ["support", "staff", "inbox"] });
			void qc.invalidateQueries({ queryKey: ["support", "staff", "ticket"] });
			void qc.invalidateQueries({ queryKey: ["support", "staff", "metrics"] });
		},
	});
}

// ---------------------------------------------------------------------------
// Canned responses / macros (/api/v2/admin/support/macros)
// ---------------------------------------------------------------------------

export function useSupportMacros(enabled = true) {
	return useQuery({
		enabled,
		queryFn: async ({ signal }) => {
			const res = await apiJson<unknown>(`${SUPPORT_BASE}/macros`, { signal });
			return unwrapArray<SupportMacro>(res, ["macros", "items"]);
		},
		queryKey: supportEnhancementsKeys.macros(),
		staleTime: 60_000,
	});
}

export function useCreateSupportMacro() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateSupportMacroPayload) => {
			const res = await apiJson<unknown>(`${SUPPORT_BASE}/macros`, {
				body: {
					...payload,
					visibility: payload.visibility ?? "public",
				},
				method: "POST",
			});
			return unwrapEntity<SupportMacro>(res, "macro");
		},
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: supportEnhancementsKeys.macros(),
			});
		},
	});
}

export function useUpdateSupportMacro() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ id, ...patch }: UpdateSupportMacroPayload) => {
			const res = await apiJson<unknown>(`${SUPPORT_BASE}/macros/${id}`, {
				body: patch,
				method: "PATCH",
			});
			return unwrapEntity<SupportMacro>(res, "macro");
		},
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: supportEnhancementsKeys.macros(),
			});
		},
	});
}

export function useDeleteSupportMacro() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (macroId: string) =>
			adminDeleteJson<{ deleted?: boolean }>(
				`${SUPPORT_BASE}/macros/${macroId}`,
			),
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: supportEnhancementsKeys.macros(),
			});
		},
	});
}

// ---------------------------------------------------------------------------
// Customer 360 card (/api/v2/admin/support/tickets/:id/customer-card)
// ---------------------------------------------------------------------------

export function useCustomerCard(ticketId: string, enabled = true) {
	return useQuery({
		enabled: enabled && Boolean(ticketId),
		queryFn: async ({ signal }) => {
			const res = await apiJson<unknown>(
				`${SUPPORT_BASE}/tickets/${ticketId}/customer-card`,
				{ signal },
			);
			return normalizeCustomerCard(res);
		},
		queryKey: supportEnhancementsKeys.customerCard(ticketId),
		staleTime: 30_000,
	});
}

// ---------------------------------------------------------------------------
// Response feedback triage (/api/v2/admin/response-feedback/...)
// ---------------------------------------------------------------------------

/** States for the given entries only: the server answers nothing without ids. */
export function useFeedbackTriageStates(
	feedbackIds: readonly string[],
	enabled = true,
) {
	return useQuery({
		enabled: enabled && feedbackIds.length > 0,
		queryFn: async ({ signal }) => {
			const q = new URLSearchParams({ ids: feedbackIds.join(",") });
			const res = await apiJson<unknown>(
				`${FEEDBACK_BASE}/triage-states?${q}`,
				{ signal },
			);
			return normalizeFeedbackTriageMap(res);
		},
		queryKey: supportEnhancementsKeys.feedbackTriageStates(feedbackIds),
		staleTime: 15_000,
	});
}

export function usePatchFeedbackTriage() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			feedbackId,
			triage_status,
			linked_ticket_id,
		}: PatchFeedbackTriagePayload) => {
			const res = await apiJson<unknown>(
				`${FEEDBACK_BASE}/${feedbackId}/triage`,
				{
					body: {
						...(linked_ticket_id !== undefined && { linked_ticket_id }),
						triage_status,
					},
					method: "PATCH",
				},
			);
			const raw = unwrapEntity<Record<string, unknown>>(res, "triage");
			return normalizeFeedbackTriageItem(asRecord(raw) ?? {}, feedbackId);
		},
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "response-feedback", "triage-states"],
			});
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "triage"] });
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "overview"] });
		},
	});
}

export function useCreateFollowUpTicket() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateFollowUpTicketPayload) => {
			const request: StaffOpenRequest = {
				body: payload.body,
				id: payload.clientTicketId ?? draftId(),
				internal: payload.internal,
				requester_email: payload.internal ? null : payload.requester_email,
				subject: payload.subject,
				workspace_id: payload.workspace_id,
			};
			const ticket = await apiJson<StaffTicket>(`${SUPPORT_BASE}/tickets`, {
				body: request,
				method: "POST",
			});
			const triageRes = await apiJson<unknown>(
				`${FEEDBACK_BASE}/${payload.feedbackId}/triage`,
				{
					body: {
						linked_ticket_id: ticket.id,
						triage_status: "ticket_opened",
					},
					method: "PATCH",
				},
			);
			const rawTriage = unwrapEntity<Record<string, unknown>>(
				triageRes,
				"triage",
			);
			return {
				ticket,
				triage: normalizeFeedbackTriageItem(
					asRecord(rawTriage) ?? {
						linked_ticket_id: ticket.id,
						triage_status: "ticket_opened",
					},
					payload.feedbackId,
				),
			};
		},
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "response-feedback", "triage-states"],
			});
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "triage"] });
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "overview"] });
			void qc.invalidateQueries({ queryKey: ["support", "staff", "inbox"] });
			void qc.invalidateQueries({ queryKey: ["support", "staff", "metrics"] });
		},
	});
}

// ---------------------------------------------------------------------------
// Bidirectional ticket & reply translation
// ---------------------------------------------------------------------------

function parseCachedThreadTranslation(
	raw: unknown,
): CachedThreadTranslation | null {
	const record = asRecord(raw);
	if (!record) return null;
	const code =
		typeof record.detected_language_code === "string"
			? record.detected_language_code.trim()
			: "";
	const name =
		typeof record.detected_language_name === "string"
			? record.detected_language_name.trim()
			: "";
	const subjectEn =
		typeof record.subject_en === "string" ? record.subject_en : "";
	const translatedAt =
		typeof record.translated_at === "string" ? record.translated_at : "";
	const rawMessages = asRecord(record.messages_en);
	if (!code || !name || !rawMessages) return null;

	const messagesEn: Record<string, string> = Object.create(null);
	for (const [id, val] of Object.entries(rawMessages)) {
		if (typeof val === "string") {
			messagesEn[id] = val;
		}
	}

	return {
		detected_language_code: code,
		detected_language_name: name,
		messages_en: messagesEn,
		subject_en: subjectEn,
		translated_at: translatedAt,
	};
}

export function normalizeTicketTranslationStatus(
	payload: unknown,
	fallbackTicketId = "",
): TicketTranslationStatus {
	const record = asRecord(payload) ?? {};
	const clientRecord = asRecord(record.client);
	const clientLocale =
		typeof record.client_locale === "string"
			? record.client_locale
			: typeof clientRecord?.locale === "string"
				? clientRecord.locale
				: null;

	return {
		cached: parseCachedThreadTranslation(record.cached),
		client_locale: clientLocale,
		ticket_id:
			typeof record.ticket_id === "string"
				? record.ticket_id
				: typeof record.id === "string"
					? record.id
					: fallbackTicketId,
	};
}

export function useTicketTranslation(ticketId: string, enabled = true) {
	return useQuery({
		enabled: enabled && Boolean(ticketId),
		queryFn: async ({ signal }) => {
			const res = await apiJson<unknown>(
				`${SUPPORT_BASE}/tickets/${ticketId}/translation`,
				{ signal },
			);
			return normalizeTicketTranslationStatus(res, ticketId);
		},
		queryKey: supportEnhancementsKeys.ticketTranslation(ticketId),
		staleTime: 30_000,
	});
}

export function useTranslateTicketThread(ticketId: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload?: TranslateThreadPayload) => {
			const res = await apiJson<TranslateThreadResult>(
				`${SUPPORT_BASE}/tickets/${ticketId}/translate-thread`,
				{
					body: { force: Boolean(payload?.force) },
					method: "POST",
				},
			);
			return res;
		},
		onSuccess: (data) => {
			qc.setQueryData<TicketTranslationStatus>(
				supportEnhancementsKeys.ticketTranslation(ticketId),
				{
					cached: data.cached,
					client_locale: data.client_locale,
					ticket_id: data.ticket_id || ticketId,
				},
			);
		},
	});
}

export function useTranslateTicketReply(ticketId: string) {
	return useMutation({
		mutationFn: async (payload: TranslateReplyPayload) => {
			const bodyPayload: TranslateReplyPayload = {
				body: payload.body,
				...(payload.target_language
					? { target_language: payload.target_language }
					: {}),
			};
			return apiJson<ReplyTranslationResult>(
				`${SUPPORT_BASE}/tickets/${ticketId}/translate-reply`,
				{
					body: bodyPayload,
					method: "POST",
				},
			);
		},
	});
}
