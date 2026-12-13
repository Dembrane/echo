import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StageTone } from "@/features/staff/charts";
import type { KanbanStageDef, StaffBadgeColor } from "@/features/staff/views";
import { apiJson } from "@/lib/apiJson";

const CRM_BASE = "/v2/admin/crm";

export const CRM_DEAL_STAGE_VALUES = [
	"prospect",
	"qualified",
	"proposal",
	"negotiation",
	"parked",
	"won",
	"lost",
] as const;

export type CrmDealStage = (typeof CRM_DEAL_STAGE_VALUES)[number];

export const CRM_DEAL_KIND_VALUES = [
	"plan",
	"event",
	"partnership",
	"training",
	"consultancy",
] as const;

export type CrmDealKind = (typeof CRM_DEAL_KIND_VALUES)[number];

export interface CrmStageMeta {
	id: CrmDealStage;
	label: string;
	color: StaffBadgeColor;
	tone: StageTone;
	isOpen: boolean;
}

export const CRM_DEAL_STAGE_MAP: Record<CrmDealStage, CrmStageMeta> = {
	lost: {
		color: "red",
		id: "lost",
		isOpen: false,
		label: "Lost",
		tone: "danger",
	},
	negotiation: {
		color: "limeYellow",
		id: "negotiation",
		isOpen: true,
		label: "Negotiation",
		tone: "primary",
	},
	parked: {
		color: "gray",
		id: "parked",
		isOpen: false,
		label: "Parked",
		tone: "muted",
	},
	proposal: {
		color: "primary",
		id: "proposal",
		isOpen: true,
		label: "Proposal",
		tone: "default",
	},
	prospect: {
		color: "gray",
		id: "prospect",
		isOpen: true,
		label: "Prospect",
		tone: "muted",
	},
	qualified: {
		color: "primary",
		id: "qualified",
		isOpen: true,
		label: "Qualified",
		tone: "primary",
	},
	won: {
		color: "green",
		id: "won",
		isOpen: false,
		label: "Won",
		tone: "positive",
	},
};

export const CRM_DEAL_STAGES: readonly CrmStageMeta[] =
	CRM_DEAL_STAGE_VALUES.map((id) => CRM_DEAL_STAGE_MAP[id]);

export const CRM_KANBAN_STAGES: readonly KanbanStageDef[] = CRM_DEAL_STAGES.map(
	(stage) => ({
		color: stage.color,
		id: stage.id,
		label: stage.label,
	}),
);

export const CRM_DEAL_KIND_LABELS: Record<CrmDealKind, string> = {
	consultancy: "Consultancy",
	event: "Event",
	partnership: "Partnership",
	plan: "Plan",
	training: "Training",
};

export interface CrmOrganisation {
	id: string;
	name: string;
	slug?: string | null;
	account_stage?: string | null;
	status?: string | null;
	is_customer?: boolean;
	is_partner?: boolean;
	has_open_deal?: boolean;
	open_deals_count?: number;
	open_pipeline_cents?: number;
	arr_cents?: number | null;
	dpa_signed?: boolean;
	dpa_status?: string | null;
	billing_complete?: boolean;
	has_shared_workspace?: boolean;
	shared_workspace_id?: string | null;
	members_count?: number;
	workspaces_count?: number;
	primary_contact_email?: string | null;
	primary_contact_name?: string | null;
	owner_email?: string | null;
	owner_name?: string | null;
	tier?: string | null;
	created_at?: string | null;
	updated_at?: string | null;
}

export function organisationLabel(org: CrmOrganisation) {
	return [org.name, org.owner_name || org.slug, org.id.slice(-8)]
		.filter(Boolean)
		.join(" · ");
}

export type DealMotion = "new_logo" | "expansion" | "renewal";
export interface PlanRevenue {
	motion?: DealMotion;
	new_arr_eur_cents?: number | null;
}

export interface CrmDeal extends PlanRevenue {
	won_at?: string | null;
	id: string;
	org_id: string;
	org_name?: string | null;
	name: string;
	kind: CrmDealKind;
	stage: CrmDealStage;
	owner_user_id?: string | null;
	owner_email?: string | null;
	owner_name?: string | null;
	expected_value_cents: number | null;
	expected_close_date: string | null;
	partner_org_id?: string | null;
	partner_org_name?: string | null;
	lost_reason?: string | null;
	notes?: string | null;
	quotes_count?: number;
	signed_offers_count?: number;
	documents_count?: number;
	dpa_signed?: boolean;
	billing_complete?: boolean;
	compliance_ready?: boolean;
	created_at?: string | null;
	updated_at?: string | null;
}

export interface CrmComplianceRecord {
	id: string;
	org_id?: string;
	framework: string;
	status: string;
	document_id?: string | null;
	external_url?: string | null;
	owner_email?: string | null;
	effective_at?: string | null;
	expires_at?: string | null;
	notes?: string | null;
	updated_at?: string | null;
}

export interface CrmQuote {
	id: string;
	org_id: string;
	org_name?: string | null;
	deal_id?: string | null;
	deal_name?: string | null;
	kind: string;
	title: string;
	reference?: string | null;
	template?: string | null;
	status: string;
	requires_signature?: boolean;
	total_cents?: number | null;
	currency?: string | null;
	version?: number | null;
	sent_at?: string | null;
	signed_at?: string | null;
	valid_until?: string | null;
	created_at?: string | null;
	updated_at?: string | null;
}

export interface CrmDealComplianceGate {
	ready: boolean;
	dpa_signed?: boolean;
	billing_complete?: boolean;
	offer_signed?: boolean;
	missing?: string[];
}

export interface CrmDealDetail extends CrmDeal {
	organisation?: {
		id: string;
		name: string;
		account_stage?: string | null;
		dpa_signed?: boolean;
		billing_complete?: boolean;
	} | null;
	quotes?: CrmQuote[];
	documents?: CrmQuote[];
	unattached_documents?: CrmQuote[];
	compliance_records?: CrmComplianceRecord[];
	compliance_gate?: CrmDealComplianceGate | null;
}

export interface CreateCrmDealPayload extends PlanRevenue {
	org_id: string;
	name: string;
	kind: CrmDealKind;
	stage: CrmDealStage;
	expected_value_cents: number | null;
	expected_close_date: string | null;
	notes: string | null;
	partner_org_id?: string | null;
}

export interface UpdateCrmDealPayload extends PlanRevenue {
	name?: string;
	kind?: CrmDealKind;
	stage?: CrmDealStage;
	expected_value_cents?: number | null;
	expected_close_date?: string | null;
	lost_reason?: string | null;
	notes?: string | null;
	owner_user_id?: string | null;
	partner_org_id?: string | null;
}

export interface AttachDocumentToDealPayload {
	documentId: string;
	dealId: string | null;
	expectedDealId: string | null;
}

export interface CrmListParams {
	q?: string;
	org_id?: string;
	stage?: string;
	status?: string;
}

export type OrgSegment =
	| "customer"
	| "pipeline"
	| "signup"
	| "partner"
	| "churned";

export function resolveOrgSegment(org: CrmOrganisation): OrgSegment {
	if (org.is_customer || org.account_stage === "customer") return "customer";
	if (org.account_stage === "churned" || org.status === "churned") {
		return "churned";
	}
	if (org.has_open_deal || (org.open_deals_count ?? 0) > 0) return "pipeline";
	if (org.is_partner || org.status === "partner") return "partner";
	return "signup";
}

export function isOrgDpaSigned(org: CrmOrganisation): boolean {
	if (typeof org.dpa_signed === "boolean") return org.dpa_signed;
	return org.dpa_status === "signed" || org.dpa_status === "complete";
}

export function centsToEur(cents: number | null | undefined): number {
	if (cents == null || !Number.isFinite(cents)) return 0;
	return cents / 100;
}

export function eurToCents(raw: string): number | null {
	const cleaned = raw.trim().replace(",", ".");
	if (!cleaned) return null;
	const num = Number(cleaned);
	if (!Number.isFinite(num) || num < 0) return null;
	return Math.round(num * 100);
}

export function formatEurCents(cents: number | null | undefined): string {
	if (cents == null || !Number.isFinite(cents)) return "€0";
	const eur = cents / 100;
	const hasDecimals = Math.abs(cents % 100) > 0;
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: hasDecimals ? 2 : 0,
		minimumFractionDigits: hasDecimals ? 2 : 0,
		style: "currency",
	}).format(eur);
}

export function formatShortDate(iso: string | null | undefined): string {
	if (!iso) return "-";
	const normalized = iso.length === 10 ? `${iso}T12:00:00Z` : iso;
	const d = new Date(normalized);
	if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
	return new Intl.DateTimeFormat("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	}).format(d);
}

/** Both Sales and Quotes use the completed document state. On a
 * multi-signature offer, signed_at can be the first customer's signature. */
export function resolveQuoteStatusGroup(
	quote:
		| string
		| Pick<CrmQuote, "status" | "valid_until" | "requires_signature">,
	today = new Date().toISOString().slice(0, 10),
): "draft" | "awaiting" | "signed" | "void" | "expired" | "other" {
	const record = typeof quote === "string" ? { status: quote } : quote;
	switch (record.status.toLowerCase()) {
		case "draft":
			return "draft";
		case "signed":
		case "accepted":
			return "signed";
		case "declined":
		case "void":
			return "void";
		case "expired":
			return "expired";
		case "sent":
		case "viewed":
			if (record.requires_signature === false) return "other";
			if (record.valid_until && record.valid_until.slice(0, 10) < today)
				return "expired";
			return "awaiting";
		default:
			return "other";
	}
}

export function quoteStatusLabel(status: string): string {
	switch (status.toLowerCase()) {
		case "draft":
			return "Draft";
		case "sent":
			return "Sent";
		case "viewed":
			return "Viewed";
		case "signed":
			return "Signed";
		case "declined":
			return "Declined";
		case "void":
			return "Void";
		default:
			return status;
	}
}

export function quoteStatusColor(status: string): StaffBadgeColor {
	switch (status.toLowerCase()) {
		case "signed":
			return "green";
		case "sent":
		case "viewed":
			return "primary";
		case "declined":
			return "red";
		default:
			return "gray";
	}
}

function buildQueryString(params?: CrmListParams): string {
	if (!params) return "";
	const sp = new URLSearchParams();
	if (params.q) sp.set("q", params.q);
	if (params.org_id) sp.set("org_id", params.org_id);
	if (params.stage) sp.set("stage", params.stage);
	if (params.status) sp.set("status", params.status);
	const qs = sp.toString();
	return qs ? `?${qs}` : "";
}

function unwrapArray<T>(payload: unknown, keys: readonly string[]): T[] {
	if (Array.isArray(payload)) return payload as T[];
	if (payload && typeof payload === "object") {
		const record = payload as Record<string, unknown>;
		for (const key of keys) {
			if (Array.isArray(record[key])) {
				return record[key] as T[];
			}
		}
		if (Array.isArray(record.items)) {
			return record.items as T[];
		}
	}
	throw new Error("Missing CRM list in response");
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

export const salesCrmKeys = {
	all: ["v2", "admin", "crm"] as const,
	deal: (dealId: string) => ["v2", "admin", "crm", "deals", dealId] as const,
	deals: (params?: CrmListParams) =>
		["v2", "admin", "crm", "deals", params ?? {}] as const,
	organisations: (params?: CrmListParams) =>
		["v2", "admin", "crm", "organisations", params ?? {}] as const,
	quotes: (params?: CrmListParams) =>
		["v2", "admin", "crm", "quotes", params ?? {}] as const,
};

export function useCrmOrganisations(params?: CrmListParams, enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const res = await apiJson<unknown>(
				`${CRM_BASE}/organisations${buildQueryString(params)}`,
			);
			return unwrapArray<CrmOrganisation>(res, ["organisations", "accounts"]);
		},
		queryKey: salesCrmKeys.organisations(params),
	});
}

export function useCrmDeals(params?: CrmListParams, enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const res = await apiJson<unknown>(
				`${CRM_BASE}/deals${buildQueryString(params)}`,
			);
			return unwrapArray<CrmDeal>(res, ["deals"]);
		},
		queryKey: salesCrmKeys.deals(params),
	});
}

export function useCrmDeal(dealId: string | undefined, enabled = true) {
	return useQuery({
		enabled: enabled && Boolean(dealId),
		queryFn: async () => {
			const res = await apiJson<unknown>(`${CRM_BASE}/deals/${dealId}`);
			const detail = unwrapEntity<CrmDealDetail>(res, "deal");
			if (
				res &&
				typeof res === "object" &&
				"deal" in (res as Record<string, unknown>)
			) {
				const envelope = res as Record<string, unknown>;
				return {
					...detail,
					compliance_gate:
						detail.compliance_gate ??
						(envelope.compliance_gate as CrmDealComplianceGate | null) ??
						null,
					compliance_records:
						detail.compliance_records ??
						(envelope.compliance_records as CrmComplianceRecord[] | undefined),
					documents:
						detail.documents ?? (envelope.documents as CrmQuote[] | undefined),
					organisation:
						detail.organisation ??
						(envelope.organisation as CrmDealDetail["organisation"]) ??
						null,
					quotes: detail.quotes ?? (envelope.quotes as CrmQuote[] | undefined),
					unattached_documents:
						detail.unattached_documents ??
						(envelope.unattached_documents as CrmQuote[] | undefined),
				};
			}
			return detail;
		},
		queryKey: salesCrmKeys.deal(dealId ?? ""),
	});
}

export function useCreateCrmDeal() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateCrmDealPayload) => {
			const res = await apiJson<unknown>(`${CRM_BASE}/deals`, {
				body: payload,
				method: "POST",
			});
			return unwrapEntity<CrmDeal>(res, "deal");
		},
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: ["v2", "admin", "crm", "deals"] });
			qc.invalidateQueries({
				queryKey: ["v2", "admin", "crm", "organisations"],
			});
			qc.invalidateQueries({ queryKey: salesCrmKeys.organisations() });
			qc.invalidateQueries({ queryKey: ["staff", "gtm"] });
			qc.invalidateQueries({ queryKey: ["v2", "admin", "overview"] });
		},
	});
}

interface UpdateDealMutationContext {
	dealId: string;
	previousDeals: [readonly unknown[], CrmDeal[] | undefined][];
	previousDetail: CrmDealDetail | undefined;
}

export function useUpdateCrmDeal() {
	const qc = useQueryClient();
	return useMutation<
		CrmDeal,
		Error,
		{ dealId: string; payload: UpdateCrmDealPayload },
		UpdateDealMutationContext
	>({
		mutationFn: async ({ dealId, payload }) => {
			const res = await apiJson<unknown>(`${CRM_BASE}/deals/${dealId}`, {
				body: payload,
				method: "PATCH",
			});
			return unwrapEntity<CrmDeal>(res, "deal");
		},
		onError: (_err, _vars, context) => {
			if (!context) return;
			for (const [queryKey, previous] of context.previousDeals) {
				qc.setQueryData(queryKey, previous);
			}
			if (context.previousDetail !== undefined) {
				qc.setQueryData(
					salesCrmKeys.deal(context.dealId),
					context.previousDetail,
				);
			}
		},
		onMutate: async ({ dealId, payload }) => {
			await qc.cancelQueries({ queryKey: ["v2", "admin", "crm", "deals"] });
			const previousDeals = qc.getQueriesData<CrmDeal[]>({
				queryKey: ["v2", "admin", "crm", "deals"],
			});
			const previousDetail = qc.getQueryData<CrmDealDetail>(
				salesCrmKeys.deal(dealId),
			);

			for (const [queryKey, data] of previousDeals) {
				if (!Array.isArray(data)) continue;
				qc.setQueryData<CrmDeal[]>(
					queryKey,
					data.map((item) =>
						item.id === dealId ? { ...item, ...payload } : item,
					),
				);
			}
			if (previousDetail) {
				qc.setQueryData<CrmDealDetail>(salesCrmKeys.deal(dealId), {
					...previousDetail,
					...payload,
				});
			}

			return { dealId, previousDeals, previousDetail };
		},
		onSettled: (_data, _err, { dealId }) => {
			qc.invalidateQueries({ queryKey: ["v2", "admin", "crm", "deals"] });
			qc.invalidateQueries({ queryKey: salesCrmKeys.deal(dealId) });
			qc.invalidateQueries({
				queryKey: ["v2", "admin", "crm", "organisations"],
			});
			qc.invalidateQueries({ queryKey: salesCrmKeys.organisations() });
			qc.invalidateQueries({ queryKey: ["staff", "gtm"] });
			qc.invalidateQueries({ queryKey: ["v2", "admin", "overview"] });
		},
	});
}

export function useCrmQuotes(params?: CrmListParams, enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const res = await apiJson<unknown>(
				`${CRM_BASE}/quotes${buildQueryString(params)}`,
			);
			return unwrapArray<CrmQuote>(res, ["quotes", "documents"]);
		},
		queryKey: salesCrmKeys.quotes(params),
	});
}

export function useAttachDocumentToDeal() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			documentId,
			dealId,
			expectedDealId,
		}: AttachDocumentToDealPayload) => {
			const res = await apiJson<unknown>(
				`${CRM_BASE}/documents/${documentId}/attach-deal`,
				{
					body: { deal_id: dealId, expected_deal_id: expectedDealId },
					method: "POST",
				},
			);
			return unwrapEntity<CrmQuote>(res, "document");
		},
		onSettled: async () => {
			await Promise.all([
				qc.invalidateQueries({ queryKey: salesCrmKeys.all }),
				qc.invalidateQueries({ queryKey: ["accounts", "staff", "card"] }),
			]);
		},
	});
}
