import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	Modal,
	SegmentedControl,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	ArrowSquareOut,
	DownloadSimple,
	FileText,
	PencilSimple,
	ShieldWarning,
	Trash,
} from "@phosphor-icons/react";
import { useCallback, useMemo, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import {
	useOrgCompliance,
	useUpsertOrgCompliance,
} from "@/features/staff/org360/api";
import { SplitDrawer, StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import sectionTabStyles from "@/features/staff/staffSectionTabs.module.css";
import {
	type QuickFilterDef,
	type SavedViewPreset,
	type StaffBadgeColor,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	type ComplianceRegisterRecord,
	type GovernanceComplianceStatus,
	type GovernanceFramework,
	type PersonPrivacyEraseResult,
	type PersonPrivacyExportResult,
	type StaffAuditEventRecord,
	useComplianceRegister,
	useErasePersonData,
	useExportPersonData,
	useStaffAuditEvents,
	useStaffRoster,
} from "./api";

type ComplianceRegisterRow = ComplianceRegisterRecord & {
	evidence_document_id?: string | null;
	evidence_document_title?: string | null;
	evidence_document_reference?: string | null;
	evidence_document_status?: string | null;
	evidence_url?: string | null;
	document?:
		| (NonNullable<ComplianceRegisterRecord["document"]> & {
				reference?: string | null;
				status?: string | null;
		  })
		| null;
};

function resolveComplianceDocument(row: ComplianceRegisterRow): {
	documentId: string | null;
	title: string | null;
	reference: string | null;
	status: string | null;
	url: string | null;
} {
	return {
		documentId:
			row.evidence_document_id ?? row.document_id ?? row.document?.id ?? null,
		reference:
			row.evidence_document_reference ?? row.document?.reference ?? null,
		status: row.evidence_document_status ?? row.document?.status ?? null,
		title: row.evidence_document_title ?? row.document?.title ?? null,
		url: row.evidence_url ?? row.external_url ?? null,
	};
}

function formatDocumentUrlLabel(url: string): string {
	try {
		const parsed = new URL(url);
		const path =
			parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
		return `${parsed.host}${path}`;
	} catch {
		return url;
	}
}

type ComplianceTab = "register" | "matrix" | "gdpr" | "audit";

function safeHttpUrl(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!/^https?:\/\//i.test(trimmed)) return null;
	try {
		const parsed = new URL(trimmed);
		return parsed.protocol === "http:" || parsed.protocol === "https:"
			? trimmed
			: null;
	} catch {
		return null;
	}
}

function isExpiringWithin60Days(expiresAt: string | null | undefined): boolean {
	if (!expiresAt) return false;
	const ts = Date.parse(expiresAt);
	if (Number.isNaN(ts)) return false;
	const diff = ts - Date.now();
	return diff >= 0 && diff <= 60 * 86_400_000;
}

function isExpiredDate(expiresAt: string | null | undefined): boolean {
	if (!expiresAt) return false;
	const ts = Date.parse(expiresAt);
	return !Number.isNaN(ts) && ts < Date.now();
}

const GOVERNANCE_FRAMEWORKS: readonly GovernanceFramework[] = [
	"ai_act",
	"bio_iso27001",
	"data_residency",
	"dpa",
	"dpia",
	"gibit",
	"subprocessor_notice",
];

function getFrameworkLabel(framework: GovernanceFramework): string {
	switch (framework) {
		case "ai_act":
			return t`AI Act`;
		case "bio_iso27001":
			return t`BIO / ISO 27001`;
		case "data_residency":
			return t`Data residency`;
		case "dpa":
			return t`DPA`;
		case "dpia":
			return t`DPIA`;
		case "gibit":
			return t`GIBIT`;
		case "subprocessor_notice":
			return t`Subprocessor notice`;
	}
}

const GOVERNANCE_STATUSES: readonly GovernanceComplianceStatus[] = [
	"active",
	"in_review",
	"expiring",
	"expired",
	"not_started",
	"waived",
];

function getGovernanceStatusMeta(status: GovernanceComplianceStatus): {
	label: string;
	color: StaffBadgeColor;
} {
	switch (status) {
		case "active":
			return { color: "green", label: t`Active` };
		case "expired":
			return { color: "red", label: t`Expired` };
		case "expiring":
			return { color: "limeYellow", label: t`Expiring` };
		case "in_review":
			return { color: "primary", label: t`In review` };
		case "waived":
			return { color: "gray", label: t`Waived` };
		default:
			return { color: "gray", label: t`Not started` };
	}
}

function formatDateTime(iso: string | null | undefined): string {
	if (!iso) return t`None`;
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(parsed);
}

function toDateInput(iso: string | null | undefined): string {
	return iso ? iso.slice(0, 10) : "";
}

function toIsoStart(dateStr: string): string | null {
	const trimmed = dateStr.trim();
	if (!trimmed) return null;
	return `${trimmed}T00:00:00.000Z`;
}

export function ComplianceGovernancePanel() {
	const navigate = useI18nNavigate();
	const { read, write } = useStaffPermissions();
	const accounts = read("staff:accounts");
	const audit = read("staff:audit");
	const manage = write("staff:accounts");
	const privacy = write("staff:privacy");
	const allowed: Record<ComplianceTab, boolean> = {
		audit,
		gdpr: privacy,
		matrix: accounts,
		register: accounts,
	};
	const [requestedTab, setActiveTab] = useState<ComplianceTab>("register");
	const activeTab = allowed[requestedTab]
		? requestedTab
		: accounts
			? "register"
			: audit
				? "audit"
				: privacy
					? "gdpr"
					: null;

	// Audit server filter state
	const [auditPermission, setAuditPermission] = useState<string | null>(null);
	const [auditStaffId, setAuditStaffId] = useState<string | null>(null);
	const [auditTargetType, setAuditTargetType] = useState<string>("");
	const [selectedAuditEvent, setSelectedAuditEvent] =
		useState<StaffAuditEventRecord | null>(null);

	// Inline compliance status edit modal state
	const [editingRow, setEditingRow] = useState<ComplianceRegisterRow | null>(
		null,
	);
	const [formStatus, setFormStatus] =
		useState<GovernanceComplianceStatus>("active");
	const [formOwnerEmail, setFormOwnerEmail] = useState("");
	const [formDocumentId, setFormDocumentId] = useState<string | null>(null);
	const [formExternalUrl, setFormExternalUrl] = useState("");
	const [formEffectiveAt, setFormEffectiveAt] = useState("");
	const [formExpiresAt, setFormExpiresAt] = useState("");
	const [formNotes, setFormNotes] = useState("");
	const [saveError, setSaveError] = useState<string | null>(null);

	// Readiness matrix filter state
	const [matrixFilter, setMatrixFilter] = useState<"all" | "gaps">("all");
	const [matrixSearch, setMatrixSearch] = useState("");

	// GDPR Data subject requests (Art. 15 export + Art. 17 erasure)
	const exportMutation = useExportPersonData();
	const eraseMutation = useErasePersonData();
	const [exportEmail, setExportEmail] = useState("");
	const [exportResult, setExportResult] =
		useState<PersonPrivacyExportResult | null>(null);
	const [exportError, setExportError] = useState<string | null>(null);

	const [eraseEmail, setEraseEmail] = useState("");
	const [eraseDryRunResult, setEraseDryRunResult] =
		useState<PersonPrivacyEraseResult | null>(null);
	const [eraseConfirmEmail, setEraseConfirmEmail] = useState("");
	const [allowOrphanOrgs, setAllowOrphanOrgs] = useState(false);
	const [eraseFinalResult, setEraseFinalResult] =
		useState<PersonPrivacyEraseResult | null>(null);
	const [eraseError, setEraseError] = useState<string | null>(null);

	const complianceQuery = useComplianceRegister(accounts);
	const editingOrgComplianceQuery = useOrgCompliance(
		manage ? (editingRow?.org_id ?? "") : "",
	);
	const rosterQuery = useStaffRoster(audit);
	const auditQuery = useStaffAuditEvents(
		{
			limit: 200,
			...(auditPermission ? { permission: auditPermission } : {}),
			...(auditStaffId ? { staff_user_id: auditStaffId } : {}),
			...(auditTargetType.trim()
				? { target_type: auditTargetType.trim() }
				: {}),
		},
		audit,
	);
	const upsertMutation = useUpsertOrgCompliance();

	const complianceRows: ComplianceRegisterRow[] = accounts
		? (complianceQuery.data?.records ?? [])
		: [];
	const auditItems = audit ? (auditQuery.data?.items ?? []) : [];
	const permissionsFacet = auditQuery.data?.permissions_facet ?? [];
	const staffPrincipals = audit
		? (rosterQuery.data?.staff_principals ?? [])
		: [];

	const orgDocumentOptions = useMemo(() => {
		const options = new Map<string, string>();
		for (const doc of editingOrgComplianceQuery.data?.documents ?? []) {
			const statusSuffix = doc.status ? ` (${doc.status})` : "";
			options.set(doc.id, `${doc.title}${statusSuffix}`);
		}
		if (editingRow) {
			const linked = resolveComplianceDocument(editingRow);
			if (linked.documentId && !options.has(linked.documentId)) {
				const refSuffix = linked.reference ? ` (${linked.reference})` : "";
				options.set(
					linked.documentId,
					`${linked.title ?? linked.documentId}${refSuffix}`,
				);
			}
		}
		return Array.from(options.entries()).map(([value, label]) => ({
			label,
			value,
		}));
	}, [editingOrgComplianceQuery.data?.documents, editingRow]);

	const statItems = useMemo<StatStripItem[]>(() => {
		const signedDpaOrgs = new Set(
			complianceRows
				.filter((r) => r.framework === "dpa" && r.status === "active")
				.map((r) => r.org_id),
		).size;
		const gibitActive = complianceRows.filter(
			(r) => r.framework === "gibit" && r.status === "active",
		).length;
		const aiActAttested = complianceRows.filter(
			(r) => r.framework === "ai_act" && r.status === "active",
		).length;
		const rosterAudit30d = staffPrincipals.reduce(
			(acc, p) => acc + (p.audit_count_30d || 0),
			0,
		);
		const audit30d = auditQuery.data?.count_30d ?? rosterAudit30d;

		return [
			{
				id: "dpa-signed",
				label: t`Organisations with signed DPA`,
				tone: signedDpaOrgs > 0 ? "positive" : "default",
				value: signedDpaOrgs,
			},
			{
				id: "gibit-active",
				label: t`GIBIT active`,
				tone: gibitActive > 0 ? "primary" : "default",
				value: gibitActive,
			},
			{
				id: "ai-act-attested",
				label: t`AI Act attested`,
				tone: aiActAttested > 0 ? "positive" : "default",
				value: aiActAttested,
			},
			{
				id: "audit-events-30d",
				label: t`Staff audit events (30d)`,
				value: audit30d,
			},
		];
	}, [complianceRows, staffPrincipals, auditQuery.data?.count_30d]);

	const openEditModal = useCallback((row: ComplianceRegisterRow) => {
		const linked = resolveComplianceDocument(row);
		setEditingRow(row);
		setFormStatus(row.status);
		setFormOwnerEmail(row.owner_email ?? "");
		setFormDocumentId(linked.documentId);
		setFormExternalUrl(linked.url ?? "");
		setFormEffectiveAt(toDateInput(row.effective_at));
		setFormExpiresAt(toDateInput(row.expires_at));
		setFormNotes(row.notes ?? "");
		setSaveError(null);
	}, []);

	const handleSaveCompliance = async () => {
		if (!editingRow) return;
		setSaveError(null);
		try {
			await upsertMutation.mutateAsync({
				document_id: formDocumentId?.trim() || null,
				effective_at: toIsoStart(formEffectiveAt),
				expires_at: toIsoStart(formExpiresAt),
				external_url: formExternalUrl.trim() || null,
				framework: editingRow.framework,
				notes: formNotes.trim() || null,
				orgId: editingRow.org_id,
				owner_email: formOwnerEmail.trim() || null,
				status: formStatus,
			});
			setEditingRow(null);
		} catch (err) {
			setSaveError(
				err instanceof Error
					? err.message
					: t`Unable to save compliance status.`,
			);
		}
	};

	const compliancePresets = useMemo<readonly SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [
					{ field: "status", operator: "in", value: ["expiring", "expired"] },
				],
				id: "expiring_or_expired",
				name: t`Expiring or expired`,
			},
			{
				filters: [{ field: "status", operator: "eq", value: "in_review" }],
				id: "in_review",
				name: t`In review`,
			},
			{
				filters: [{ field: "framework", operator: "eq", value: "dpa" }],
				id: "dpa",
				name: t`DPA`,
			},
			{
				filters: [{ field: "framework", operator: "eq", value: "gibit" }],
				id: "gibit",
				name: t`GIBIT`,
			},
			{
				filters: [{ field: "framework", operator: "eq", value: "ai_act" }],
				id: "ai_act",
				name: t`AI Act`,
			},
		],
		[],
	);

	const complianceQuickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [{ field: "expires_at", operator: "in_next_days", value: 60 }],
				id: "expiring-60d",
				label: t`Expiring in 60 days`,
			},
			{
				clauses: [{ field: "linked_document", operator: "is_empty" }],
				id: "no-document",
				label: t`No document linked`,
			},
		],
		[],
	);

	const auditQuickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [{ field: "created_at", operator: "in_last_days", value: 7 }],
				id: "last-7d",
				label: t`Last 7 days`,
			},
			{
				clauses: [{ field: "created_at", operator: "in_last_days", value: 30 }],
				id: "last-30d",
				label: t`Last 30 days`,
			},
		],
		[],
	);

	const complianceColumns = useMemo<StaffColumnDef<ComplianceRegisterRow>[]>(
		() => [
			{
				accessor: (r) => r.org_name,
				aggregation: { kind: "count" },
				id: "org_name",
				isPrimary: true,
				kind: "text",
				label: t`Organisation`,
				render: (r) => (
					<Group gap="xs" wrap="nowrap">
						<Anchor
							component={I18nLink}
							to={`/staff/accounts/${r.org_id}`}
							onClick={(e) => e.stopPropagation()}
							size="sm"
							truncate
							style={{ minWidth: 0 }}
						>
							<b>{r.org_name}</b>
						</Anchor>
						<Anchor
							component={I18nLink}
							to={`/staff/accounts/${r.org_id}`}
							onClick={(e) => e.stopPropagation()}
							size="xs"
							c="dimmed"
							aria-label={t`Open ${r.org_name} 360`}
							style={{ display: "inline-flex", flexShrink: 0 }}
						>
							<ArrowSquareOut size={16} weight="light" />
						</Anchor>
					</Group>
				),
			},
			{
				accessor: (r) => r.framework,
				groupable: true,
				id: "framework",
				kind: "select",
				label: t`Framework`,
				options: GOVERNANCE_FRAMEWORKS.map((value) => ({
					label: getFrameworkLabel(value),
					value,
				})),
			},
			{
				accessor: (r) => r.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: GOVERNANCE_STATUSES.map((value) => {
					const meta = getGovernanceStatusMeta(value);
					return {
						color: meta.color,
						label: meta.label,
						value,
					};
				}),
			},
			{
				accessor: (r) => {
					const doc = resolveComplianceDocument(r);
					return doc.title ?? doc.reference ?? doc.url ?? "";
				},
				id: "document",
				kind: "text",
				label: t`Document`,
				render: (r) => {
					const doc = resolveComplianceDocument(r);
					if (doc.title || doc.documentId) {
						const label = doc.title ?? doc.documentId ?? "";
						return (
							<Group gap={4} wrap="nowrap">
								<FileText size={16} weight="light" style={{ flexShrink: 0 }} />
								{doc.documentId ? (
									<Anchor
										component={I18nLink}
										to={`/staff/accounts/${r.org_id}/documents/${doc.documentId}`}
										size="sm"
										truncate
										style={{ minWidth: 0 }}
										onClick={(e) => e.stopPropagation()}
									>
										{label}
									</Anchor>
								) : (
									<Text size="sm" truncate>
										{label}
									</Text>
								)}
								{doc.url ? (
									<Anchor
										href={doc.url}
										target="_blank"
										rel="noreferrer"
										size="xs"
										c="dimmed"
										aria-label={t`Open document URL`}
										style={{ display: "inline-flex", flexShrink: 0 }}
										onClick={(e) => e.stopPropagation()}
									>
										<ArrowSquareOut size={16} weight="light" />
									</Anchor>
								) : null}
							</Group>
						);
					}
					if (doc.url) {
						return (
							<Group gap={4} wrap="nowrap">
								<ArrowSquareOut
									size={16}
									weight="light"
									style={{ flexShrink: 0 }}
								/>
								<Anchor
									href={doc.url}
									target="_blank"
									rel="noreferrer"
									size="sm"
									truncate
									style={{ minWidth: 0 }}
									onClick={(e) => e.stopPropagation()}
								>
									{formatDocumentUrlLabel(doc.url)}
								</Anchor>
							</Group>
						);
					}
					return (
						<Text size="sm" c="dimmed" truncate>
							<Trans>No document linked</Trans>
						</Text>
					);
				},
				width: 240,
			},
			{
				accessor: (r) => resolveComplianceDocument(r).reference,
				id: "document_reference",
				kind: "text",
				label: t`Reference`,
				width: 150,
			},
			{
				accessor: (r) => resolveComplianceDocument(r).status,
				id: "document_status",
				kind: "text",
				label: t`Document status`,
				width: 150,
			},
			{
				accessor: (r) => {
					const doc = resolveComplianceDocument(r);
					return doc.documentId ?? doc.title ?? doc.reference ?? doc.url ?? "";
				},
				defaultHidden: true,
				id: "linked_document",
				kind: "text",
				label: t`Linked document`,
			},
			{
				accessor: (r) => r.owner_email ?? "",
				id: "owner_email",
				kind: "email",
				label: t`Owner`,
			},
			{
				accessor: (r) => r.effective_at ?? "",
				id: "effective_at",
				kind: "date",
				label: t`Effective`,
			},
			{
				accessor: (r) => r.expires_at ?? "",
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
			},
			{
				accessor: (r) => r.status,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 160,
				render: (r) => (
					<Button
						size="xs"
						variant="subtle"
						radius={0}
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						leftSection={<PencilSimple size={16} weight="light" />}
						onClick={(e) => {
							e.stopPropagation();
							openEditModal(r);
						}}
					>
						<Trans>Update status</Trans>
					</Button>
				),
				resizable: false,
				sortable: false,
				width: 160,
			},
		],
		[openEditModal],
	);

	const auditColumns = useMemo<StaffColumnDef<StaffAuditEventRecord>[]>(
		() => [
			{
				accessor: (r) => r.created_at,
				id: "created_at",
				kind: "date",
				label: t`Timestamp`,
				render: (r) => (
					<Text
						size="sm"
						c="dimmed"
						style={{ fontVariantNumeric: "tabular-nums" }}
					>
						{formatDateTime(r.created_at)}
					</Text>
				),
			},
			{
				accessor: (r) => r.staff_name ?? r.staff_email ?? r.staff_user_id,
				id: "staff_name",
				kind: "text",
				label: t`Staff member`,
				render: (r) => (
					<Text size="sm" truncate>
						<b>{r.staff_name ?? r.staff_email ?? r.staff_user_id}</b>
					</Text>
				),
			},
			{
				accessor: (r) => r.staff_email ?? null,
				id: "staff_email",
				kind: "email",
				label: t`Staff email`,
			},
			{
				accessor: (r) => r.permission,
				groupable: true,
				id: "permission",
				kind: "select",
				label: t`Permission`,
				options: permissionsFacet.map((f) => ({
					color: "gray",
					label: f.permission,
					value: f.permission,
				})),
			},
			{
				accessor: (r) => r.action,
				aggregation: { kind: "count" },
				id: "action",
				isPrimary: true,
				kind: "text",
				label: t`Action`,
			},
			{
				accessor: (r) => r.target_type ?? null,
				groupable: true,
				id: "target_type",
				kind: "text",
				label: t`Target type`,
			},
			{
				accessor: (r) => r.target_id ?? null,
				id: "target_id",
				kind: "text",
				label: t`Target ID`,
			},
			{
				accessor: (r) => r.request_id ?? "",
				id: "request_id",
				kind: "text",
				label: t`Request ID`,
			},
		],
		[permissionsFacet],
	);

	const orgMatrixRows = useMemo(() => {
		const byOrg = new Map<
			string,
			{
				orgId: string;
				orgName: string;
				byFramework: Partial<
					Record<GovernanceFramework, ComplianceRegisterRow>
				>;
			}
		>();
		for (const row of complianceRows) {
			let entry = byOrg.get(row.org_id);
			if (!entry) {
				entry = {
					byFramework: {},
					orgId: row.org_id,
					orgName: row.org_name,
				};
				byOrg.set(row.org_id, entry);
			}
			entry.byFramework[row.framework] = row;
		}
		const query = matrixSearch.trim().toLowerCase();
		return Array.from(byOrg.values())
			.map((entry) => {
				let gapCount = 0;
				let expiringCount = 0;
				let activeCount = 0;
				for (const fw of GOVERNANCE_FRAMEWORKS) {
					const rec = entry.byFramework[fw];
					const status = rec?.status ?? "not_started";
					const expiring = isExpiringWithin60Days(rec?.expires_at);
					const expired =
						status === "expired" || isExpiredDate(rec?.expires_at);
					if (status === "active" && !expired) {
						activeCount += 1;
						if (expiring) expiringCount += 1;
					} else if (status !== "waived") {
						gapCount += 1;
					}
				}
				return {
					...entry,
					activeCount,
					expiringCount,
					gapCount,
				};
			})
			.filter((entry) => {
				if (query && !entry.orgName.toLowerCase().includes(query)) return false;
				if (matrixFilter === "gaps") {
					return entry.gapCount > 0 || entry.expiringCount > 0;
				}
				return true;
			})
			.sort(
				(a, b) =>
					b.gapCount - a.gapCount ||
					b.expiringCount - a.expiringCount ||
					a.orgName.localeCompare(b.orgName),
			);
	}, [complianceRows, matrixFilter, matrixSearch]);

	const readinessMatrixColumns = useMemo<
		StaffColumnDef<(typeof orgMatrixRows)[number]>[]
	>(
		() => [
			{
				accessor: (entry) => entry.orgName,
				id: "organisation",
				isPrimary: true,
				kind: "text",
				label: t`Organisation`,
				minWidth: 200,
				render: (entry) => (
					<Anchor
						component={I18nLink}
						to={`/staff/accounts/${entry.orgId}`}
						size="sm"
					>
						<b>{entry.orgName}</b>
					</Anchor>
				),
				width: 220,
			},
			...GOVERNANCE_FRAMEWORKS.map(
				(fw): StaffColumnDef<(typeof orgMatrixRows)[number]> => ({
					accessor: (entry) => entry.byFramework[fw]?.status ?? "not_started",
					id: `fw_${fw}`,
					kind: "select",
					label: getFrameworkLabel(fw),
					options: GOVERNANCE_STATUSES.map((value) => {
						const meta = getGovernanceStatusMeta(value);
						return {
							color: meta.color,
							label: meta.label,
							value,
						};
					}),
					render: (entry) => {
						const rec = entry.byFramework[fw];
						const status: GovernanceComplianceStatus =
							rec?.status ?? "not_started";
						const meta = getGovernanceStatusMeta(status);
						const expiring =
							status === "active" && isExpiringWithin60Days(rec?.expires_at);
						const expired =
							status === "expired" || isExpiredDate(rec?.expires_at);
						const badgeColor = expired
							? "red"
							: expiring
								? "yellow"
								: status === "not_started"
									? "red"
									: meta.color;
						const badgeLabel = expired
							? t`Expired`
							: expiring
								? t`Expiring`
								: meta.label;
						if (!manage)
							return (
								<Badge size="xs" color={badgeColor} variant="outline">
									{badgeLabel}
								</Badge>
							);
						const syntheticRow: ComplianceRegisterRow = rec ?? {
							auto_detected: false,
							document: null,
							document_id: null,
							effective_at: null,
							expires_at: null,
							external_url: null,
							framework: fw,
							id: `${entry.orgId}:${fw}`,
							notes: null,
							org_id: entry.orgId,
							org_name: entry.orgName,
							owner_email: null,
							status: "not_started",
							updated_at: null,
							updated_by: null,
						};
						return (
							<button
								type="button"
								onClick={() => openEditModal(syntheticRow)}
								style={{
									background: "transparent",
									border: "none",
									cursor: "pointer",
									padding: 0,
								}}
								aria-label={t`Edit ${getFrameworkLabel(fw)} for ${entry.orgName}`}
							>
								<Badge
									size="xs"
									color={badgeColor}
									variant={status === "not_started" ? "light" : "outline"}
									style={{
										flexShrink: 0,
										whiteSpace: "nowrap",
									}}
								>
									{badgeLabel}
								</Badge>
							</button>
						);
					},
					width: 120,
				}),
			),
			{
				accessor: (entry) => entry.activeCount,
				align: "right",
				id: "score",
				kind: "number",
				label: t`Score`,
				render: (entry) => (
					<Text
						size="xs"
						c={
							entry.gapCount > 0
								? "red"
								: entry.expiringCount > 0
									? "yellow"
									: "green"
						}
						style={{ fontVariantNumeric: "tabular-nums" }}
					>
						<b>
							{entry.activeCount}/{GOVERNANCE_FRAMEWORKS.length}
						</b>
					</Text>
				),
				width: 100,
			},
		],
		[openEditModal, manage],
	);

	const handleRunGdprExport = async () => {
		const trimmed = exportEmail.trim();
		if (!trimmed) {
			setExportError(t`Enter the data subject's email address.`);
			return;
		}
		setExportError(null);
		setExportResult(null);
		try {
			const res = await exportMutation.mutateAsync({ email: trimmed });
			setExportResult(res);
		} catch (err) {
			setExportError(
				err instanceof Error
					? err.message
					: t`Could not generate personal data export.`,
			);
		}
	};

	const handleDownloadExportJson = () => {
		if (!exportResult) return;
		const payload = {
			email: exportEmail.trim(),
			exported_at: new Date().toISOString(),
			...exportResult,
		};
		const blob = new Blob([JSON.stringify(payload, null, 2)], {
			type: "application/json",
		});
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		const safeSlug = exportEmail
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9@._-]+/g, "-");
		a.download = `gdpr-export-${safeSlug || "person"}.json`;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		URL.revokeObjectURL(url);
	};

	const handleRunEraseDryRun = async () => {
		const trimmed = eraseEmail.trim();
		if (!trimmed) {
			setEraseError(t`Enter the data subject's email address.`);
			return;
		}
		setEraseError(null);
		setEraseDryRunResult(null);
		setEraseFinalResult(null);
		setEraseConfirmEmail("");
		setAllowOrphanOrgs(false);
		try {
			const res = await eraseMutation.mutateAsync({
				allow_orphan_orgs: false,
				dry_run: true,
				email: trimmed,
			});
			setEraseDryRunResult(res);
		} catch (err) {
			setEraseError(
				err instanceof Error
					? err.message
					: t`Could not preview erasure plan for this email.`,
			);
		}
	};

	const handleConfirmPermanentErase = async () => {
		const targetEmail = eraseEmail.trim();
		if (
			!targetEmail ||
			eraseConfirmEmail.trim().toLowerCase() !== targetEmail.toLowerCase()
		) {
			setEraseError(
				t`Type the exact email address to confirm permanent erasure.`,
			);
			return;
		}
		setEraseError(null);
		try {
			const res = await eraseMutation.mutateAsync({
				allow_orphan_orgs: allowOrphanOrgs,
				confirm_email: eraseConfirmEmail.trim(),
				dry_run: false,
				email: targetEmail,
			});
			setEraseFinalResult(res);
			setEraseDryRunResult(null);
			setEraseConfirmEmail("");
		} catch (err) {
			setEraseError(
				err instanceof Error ? err.message : t`Permanent erasure failed.`,
			);
		}
	};

	const statusSelectOptions = GOVERNANCE_STATUSES.map((value) => ({
		label: getGovernanceStatusMeta(value).label,
		value,
	}));

	const tabs: { key: ComplianceTab; label: string; count?: number }[] = [
		{
			count: complianceRows.length,
			key: "register",
			label: t`Customer compliance register`,
		},
		{
			count: orgMatrixRows.length,
			key: "matrix",
			label: t`Readiness matrix`,
		},
		{
			key: "gdpr",
			label: t`Data subject requests (GDPR)`,
		},
		{
			count: auditItems.length,
			key: "audit",
			label: t`Staff audit log`,
		},
	];

	if (!activeTab)
		return (
			<Alert>
				<Trans>
					No compliance tools are available with your current permissions.
				</Trans>
			</Alert>
		);
	return (
		<Stack gap="lg">
			<StaffPageHeader
				title={t`Compliance and governance`}
				description={t`Customer regulatory attestations across Dutch and EU frameworks alongside the immutable staff audit trail.`}
			/>

			{(accounts || audit) && (
				<StatStrip
					items={statItems.filter((item) =>
						item.id === "audit-events-30d" ? audit : accounts,
					)}
					ariaLabel={t`Compliance governance summary`}
				/>
			)}

			<div
				role="tablist"
				aria-label={t`Compliance governance tabs`}
				className={sectionTabStyles.tabList}
				style={{ flexWrap: "wrap", rowGap: 4 }}
			>
				{tabs
					.filter((tab) => allowed[tab.key])
					.map((tab) => {
						const isActive = tab.key === activeTab;
						return (
							<button
								key={tab.key}
								type="button"
								role="tab"
								aria-selected={isActive}
								onClick={() => setActiveTab(tab.key)}
								className={sectionTabStyles.tab}
								style={{ flexShrink: 0, whiteSpace: "nowrap" }}
							>
								<span>{tab.label}</span>
								{tab.count !== undefined ? (
									<span className={sectionTabStyles.count}>{tab.count}</span>
								) : null}
							</button>
						);
					})}
			</div>

			{activeTab === "register" ? (
				<StaffDataView
					objectKey="compliance"
					urlNamespace="compliance"
					rows={complianceRows}
					columns={
						manage
							? complianceColumns
							: complianceColumns.filter((column) => column.id !== "actions")
					}
					getRowId={(r) => `${r.org_id}:${r.framework}`}
					presets={compliancePresets}
					quickFilters={complianceQuickFilters}
					defaultState={{ aggregations: { org_name: "count" } }}
					enableCsvExport
					csvFilename="customer-compliance-register"
					enableRemoteViews={false}
					enableCustomFields={false}
					isLoading={complianceQuery.isLoading}
					onOpenPeek={manage ? openEditModal : undefined}
					onOpenFull={(r) => navigate(`/staff/accounts/${r.org_id}`)}
					openLabel={manage ? t`Edit` : t`View`}
					searchPlaceholder={t`Search organisation, framework, document, or owner...`}
					emptyTitle={t`No compliance records found`}
					emptyDescription={t`Compliance attestations appear here once organisations sign a DPA or record framework reviews.`}
				/>
			) : activeTab === "matrix" ? (
				<Stack gap="md" data-testid="compliance-readiness-matrix">
					<Group justify="space-between" align="center" gap="sm" wrap="wrap">
						<Group gap="sm" wrap="wrap">
							<TextInput
								aria-label={t`Filter organisations in readiness matrix`}
								placeholder={t`Filter organisation...`}
								value={matrixSearch}
								onChange={(e) => setMatrixSearch(e.currentTarget.value)}
								size="xs"
								w={240}
							/>
							<SegmentedControl
								size="xs"
								value={matrixFilter}
								onChange={(v) => setMatrixFilter(v as "all" | "gaps")}
								data={[
									{ label: t`All organisations`, value: "all" },
									{ label: t`Gaps and expiring only`, value: "gaps" },
								]}
							/>
						</Group>
						<Text size="xs" c="dimmed">
							<Trans>
								Click any cell to update an organisation's framework attestation
								status.
							</Trans>
						</Text>
					</Group>

					<StaffDataView
						objectKey="compliance_matrix"
						urlNamespace="readiness"
						rows={orgMatrixRows}
						columns={readinessMatrixColumns}
						getRowId={(entry) => entry.orgId}
						enableRemoteViews={false}
						enableCsvExport
						searchPlaceholder={t`Search organisations...`}
						emptyTitle={t`No organisations match`}
						emptyDescription={t`No organisations match the active matrix filter.`}
					/>
				</Stack>
			) : activeTab === "gdpr" ? (
				<Stack gap="lg" data-testid="compliance-gdpr-panel">
					<Alert
						color="primary"
						variant="outline"
						icon={<ShieldWarning size={20} weight="light" />}
						title={t`GDPR data subject requests (staff:privacy)`}
					>
						<Trans>
							Every personal data export and erasure request is logged to the
							immutable staff audit trail. Erasure always starts with a dry-run
							impact plan and requires explicit email confirmation before any
							data is modified.
						</Trans>
					</Alert>

					<Box
						p="md"
						style={{ border: "1px solid var(--mantine-color-default-border)" }}
					>
						<Stack gap="md">
							<Stack gap={0}>
								<Text size="sm">
									<b>
										<Trans>Art. 15: Personal data export</Trans>
									</b>
								</Text>
								<Text size="xs" c="dimmed">
									<Trans>
										Generate a portable archive and structured manifest for a
										data subject via POST /api/v2/admin/people/export.
									</Trans>
								</Text>
							</Stack>

							{exportError ? (
								<Alert color="red" variant="outline">
									{exportError}
								</Alert>
							) : null}

							<Group align="flex-end" gap="sm" wrap="wrap">
								<TextInput
									label={t`Data subject email`}
									placeholder="person@organisation.org"
									value={exportEmail}
									onChange={(e) => setExportEmail(e.currentTarget.value)}
									w={320}
									size="xs"
									data-testid="gdpr-export-email"
								/>
								<Button
									size="xs"
									variant="filled"
									leftSection={<DownloadSimple size={16} weight="light" />}
									loading={exportMutation.isPending}
									onClick={() => void handleRunGdprExport()}
									data-testid="gdpr-export-submit"
								>
									<Trans>Generate data export</Trans>
								</Button>
							</Group>

							{exportResult ? (
								<Stack gap="sm" data-testid="gdpr-export-result">
									<Group justify="space-between" align="center" wrap="wrap">
										<Text size="xs" c="dimmed">
											<Trans>
												Export ID {exportResult.export_id} ·{" "}
												{exportResult.bytes.toLocaleString("en-US")} bytes ·
												expires {formatDateTime(exportResult.expires_at)}
											</Trans>
										</Text>
										<Group gap="xs">
											<Button
												size="xs"
												variant="outline"
												leftSection={
													<DownloadSimple size={16} weight="light" />
												}
												onClick={handleDownloadExportJson}
												data-testid="gdpr-export-download-json"
											>
												<Trans>Download JSON manifest</Trans>
											</Button>
											{safeHttpUrl(exportResult.download_url) ? (
												<Button
													component="a"
													href={
														safeHttpUrl(exportResult.download_url) ?? undefined
													}
													target="_blank"
													rel="noreferrer"
													size="xs"
													variant="filled"
													leftSection={
														<ArrowSquareOut size={16} weight="light" />
													}
												>
													<Trans>Download ZIP archive</Trans>
												</Button>
											) : null}
										</Group>
									</Group>
									<Box
										p="sm"
										style={{
											backgroundColor: "var(--app-quiet)",
											border: "1px solid var(--mantine-color-default-border)",
											maxHeight: 260,
											overflow: "auto",
										}}
									>
										<pre className="m-0 font-mono text-xs whitespace-pre-wrap">
											{JSON.stringify(
												{
													bytes: exportResult.bytes,
													counts: exportResult.counts,
													expires_at: exportResult.expires_at,
													export_id: exportResult.export_id,
													files: exportResult.files,
												},
												null,
												2,
											)}
										</pre>
									</Box>
								</Stack>
							) : null}
						</Stack>
					</Box>

					<Box
						p="md"
						style={{ border: "1px solid var(--mantine-color-red-5)" }}
					>
						<Stack gap="md">
							<Stack gap={0}>
								<Text size="sm" c="red">
									<b>
										<Trans>Art. 17: Right to erasure (permanent)</Trans>
									</b>
								</Text>
								<Text size="xs" c="dimmed">
									<Trans>
										Preview what will be removed, scrubbed, and retained before
										confirming irreversible deletion via POST
										/api/v2/admin/people/erase.
									</Trans>
								</Text>
							</Stack>

							{eraseError ? (
								<Alert color="red" variant="outline">
									{eraseError}
								</Alert>
							) : null}

							<Group align="flex-end" gap="sm" wrap="wrap">
								<TextInput
									label={t`Data subject email`}
									placeholder="person@organisation.org"
									value={eraseEmail}
									onChange={(e) => {
										setEraseEmail(e.currentTarget.value);
										setEraseDryRunResult(null);
										setEraseConfirmEmail("");
									}}
									w={320}
									size="xs"
									data-testid="gdpr-erase-email"
								/>
								<Button
									size="xs"
									variant="outline"
									color="red"
									loading={eraseMutation.isPending && !eraseDryRunResult}
									onClick={() => void handleRunEraseDryRun()}
									data-testid="gdpr-erase-dry-run"
								>
									<Trans>Preview erasure plan (dry run)</Trans>
								</Button>
							</Group>

							{eraseDryRunResult ? (
								<Stack gap="md" data-testid="gdpr-erase-plan">
									<Alert
										color="red"
										variant="light"
										title={t`Irreversible action: confirm before erasing ${eraseEmail.trim()}`}
									>
										<Trans>
											Executing erasure permanently deletes this person's
											account, memberships, and private chats, and scrubs their
											identity from shared records. This cannot be undone.
										</Trans>
									</Alert>

									{eraseDryRunResult.blockers.length > 0 ? (
										<Alert color="yellow" variant="outline">
											<Text size="xs">
												<b>
													<Trans>Blockers detected:</Trans>
												</b>{" "}
												{eraseDryRunResult.blockers.join(", ")}
											</Text>
										</Alert>
									) : null}

									<Box
										p="sm"
										style={{
											backgroundColor: "var(--app-quiet)",
											border: "1px solid var(--mantine-color-default-border)",
											maxHeight: 240,
											overflow: "auto",
										}}
									>
										<pre className="m-0 font-mono text-xs whitespace-pre-wrap">
											{JSON.stringify(
												{
													keeps: eraseDryRunResult.keeps,
													removes: eraseDryRunResult.removes,
													scrubs: eraseDryRunResult.scrubs,
													sole_admin_orgs: eraseDryRunResult.sole_admin_orgs,
												},
												null,
												2,
											)}
										</pre>
									</Box>

									{eraseDryRunResult.sole_admin_orgs.length > 0 ? (
										<Checkbox
											size="xs"
											color="red"
											checked={allowOrphanOrgs}
											onChange={(e) =>
												setAllowOrphanOrgs(e.currentTarget.checked)
											}
											label={t`Allow orphaning ${eraseDryRunResult.sole_admin_orgs.length} organisation(s) where this person is the sole admin`}
										/>
									) : null}

									<Group align="flex-end" gap="sm" wrap="wrap">
										<TextInput
											label={t`Type "${eraseEmail.trim()}" to confirm permanent erasure`}
											placeholder={eraseEmail.trim()}
											value={eraseConfirmEmail}
											onChange={(e) =>
												setEraseConfirmEmail(e.currentTarget.value)
											}
											w={320}
											size="xs"
											data-testid="gdpr-erase-confirm-input"
										/>
										<Button
											size="xs"
											variant="filled"
											color="red"
											leftSection={<Trash size={16} weight="light" />}
											loading={eraseMutation.isPending}
											disabled={
												eraseConfirmEmail.trim().toLowerCase() !==
													eraseEmail.trim().toLowerCase() ||
												(eraseDryRunResult.sole_admin_orgs.length > 0 &&
													!allowOrphanOrgs)
											}
											onClick={() => void handleConfirmPermanentErase()}
											data-testid="gdpr-erase-execute"
										>
											<Trans>Permanently erase person</Trans>
										</Button>
									</Group>
								</Stack>
							) : null}

							{eraseFinalResult ? (
								<Alert
									color="green"
									variant="outline"
									data-testid="gdpr-erase-complete"
								>
									<Trans>
										Erasure completed for user {eraseFinalResult.user_id}.
										Removed records and scrubbed references have been audited.
									</Trans>
								</Alert>
							) : null}
						</Stack>
					</Box>
				</Stack>
			) : (
				<Stack gap="md">
					<Group gap="md" align="flex-end" wrap="wrap">
						<Select
							label={t`Permission`}
							placeholder={t`All permissions`}
							clearable
							value={auditPermission}
							onChange={setAuditPermission}
							data={permissionsFacet.map((f) => ({
								label: `${f.permission} (${f.count})`,
								value: f.permission,
							}))}
							w={240}
							size="xs"
						/>
						<Select
							label={t`Staff principal`}
							placeholder={t`All staff`}
							clearable
							value={auditStaffId}
							onChange={setAuditStaffId}
							data={staffPrincipals.map((p) => ({
								label: p.email ? `${p.name ?? p.email} (${p.email})` : p.id,
								value: p.id,
							}))}
							w={260}
							size="xs"
						/>
						<TextInput
							label={t`Target type`}
							placeholder={t`e.g. workspace, organisation`}
							value={auditTargetType}
							onChange={(e) => setAuditTargetType(e.currentTarget.value)}
							w={220}
							size="xs"
						/>
						{(auditPermission || auditStaffId || auditTargetType) && (
							<Button
								size="xs"
								variant="subtle"
								onClick={() => {
									setAuditPermission(null);
									setAuditStaffId(null);
									setAuditTargetType("");
								}}
							>
								<Trans>Reset server filters</Trans>
							</Button>
						)}
					</Group>

					<StaffDataView
						objectKey="audit"
						urlNamespace="audit"
						rows={auditItems}
						columns={auditColumns}
						getRowId={(r) => r.id}
						quickFilters={auditQuickFilters}
						defaultState={{ aggregations: { action: "count" } }}
						enableCsvExport
						csvFilename="staff-audit-events"
						enableRemoteViews={false}
						enableCustomFields={false}
						isLoading={auditQuery.isLoading}
						onOpenPeek={(r) => setSelectedAuditEvent(r)}
						openLabel={t`Inspect`}
						searchPlaceholder={t`Filter actions, targets, or request IDs...`}
						emptyTitle={t`No audit events match this filter`}
						emptyDescription={t`Every staff permission check writes an immutable row to staff_audit_event.`}
					/>
				</Stack>
			)}

			<Modal
				opened={manage && editingRow !== null}
				onClose={() => setEditingRow(null)}
				title={
					editingRow
						? `${editingRow.org_name} · ${getFrameworkLabel(editingRow.framework) ?? editingRow.framework}`
						: t`Update compliance status`
				}
			>
				<Stack gap="md">
					{saveError ? (
						<Alert color="red" variant="outline">
							{saveError}
						</Alert>
					) : null}

					<Select
						label={t`Compliance status`}
						data={statusSelectOptions}
						value={formStatus}
						onChange={(v) => {
							if (v) setFormStatus(v as GovernanceComplianceStatus);
						}}
					/>

					<TextInput
						label={t`Owner email`}
						placeholder="privacy@organisation.nl"
						value={formOwnerEmail}
						onChange={(e) => setFormOwnerEmail(e.currentTarget.value)}
					/>

					{orgDocumentOptions.length > 0 ? (
						<Select
							label={t`Organisation document`}
							placeholder={t`Select an organisation document`}
							clearable
							searchable
							data={orgDocumentOptions}
							value={formDocumentId}
							onChange={setFormDocumentId}
						/>
					) : (
						<TextInput
							label={t`Organisation document ID (optional)`}
							placeholder={t`UUID of organisation document`}
							value={formDocumentId ?? ""}
							onChange={(e) =>
								setFormDocumentId(e.currentTarget.value.trim() || null)
							}
						/>
					)}

					<TextInput
						label={t`Document URL (optional)`}
						placeholder="https://..."
						value={formExternalUrl}
						onChange={(e) => setFormExternalUrl(e.currentTarget.value)}
					/>

					<Group grow gap="md">
						<TextInput
							label={t`Effective date`}
							type="date"
							value={formEffectiveAt}
							onChange={(e) => setFormEffectiveAt(e.currentTarget.value)}
						/>
						<TextInput
							label={t`Expiry date`}
							type="date"
							value={formExpiresAt}
							onChange={(e) => setFormExpiresAt(e.currentTarget.value)}
						/>
					</Group>

					<Textarea
						label={t`Governance notes`}
						minRows={3}
						value={formNotes}
						onChange={(e) => setFormNotes(e.currentTarget.value)}
					/>

					<Group justify="space-between" align="center">
						<Group gap="xs">
							<Button
								variant="filled"
								size="xs"
								loading={upsertMutation.isPending}
								onClick={() => void handleSaveCompliance()}
							>
								<Trans>Save status</Trans>
							</Button>
							<Button
								variant="outline"
								size="xs"
								onClick={() => setEditingRow(null)}
							>
								<Trans>Cancel</Trans>
							</Button>
						</Group>
						{editingRow ? (
							<Anchor
								component={I18nLink}
								to={`/staff/accounts/${editingRow.org_id}`}
								size="xs"
							>
								<Trans>Open Organisation 360°</Trans>
							</Anchor>
						) : null}
					</Group>
				</Stack>
			</Modal>

			<SplitDrawer
				opened={audit && selectedAuditEvent !== null}
				onClose={() => setSelectedAuditEvent(null)}
				title={selectedAuditEvent?.action ?? t`Audit event`}
				subtitle={
					selectedAuditEvent
						? `${selectedAuditEvent.permission} · ${formatDateTime(selectedAuditEvent.created_at)}`
						: undefined
				}
			>
				{selectedAuditEvent ? (
					<Stack gap="md">
						<Stack gap={4}>
							<Text size="xs" c="dimmed">
								<Trans>Staff actor</Trans>
							</Text>
							<Text size="sm">
								<b>
									{selectedAuditEvent.staff_name ??
										selectedAuditEvent.staff_email ??
										selectedAuditEvent.staff_user_id}
								</b>
							</Text>
							{selectedAuditEvent.staff_email ? (
								<Text size="xs" c="dimmed">
									{selectedAuditEvent.staff_email} ·{" "}
									{selectedAuditEvent.staff_user_id}
								</Text>
							) : null}
						</Stack>

						<Group gap="lg" wrap="wrap">
							<Stack gap={4}>
								<Text size="xs" c="dimmed">
									<Trans>Target resource</Trans>
								</Text>
								<Text size="sm">
									{selectedAuditEvent.target_type
										? `${selectedAuditEvent.target_type} · ${selectedAuditEvent.target_id ?? ""}`
										: t`None`}
								</Text>
							</Stack>
							<Stack gap={4}>
								<Text size="xs" c="dimmed">
									<Trans>Request ID</Trans>
								</Text>
								<Text size="sm">
									{selectedAuditEvent.request_id ?? t`None`}
								</Text>
							</Stack>
						</Group>

						<Stack gap="xs">
							<Text size="xs" c="dimmed">
								<Trans>Structured event detail (JSON)</Trans>
							</Text>
							<Box
								p="md"
								style={{
									backgroundColor: "var(--app-quiet)",
									border: "1px solid var(--mantine-color-default-border)",
									overflowX: "auto",
								}}
							>
								<pre className="m-0 font-mono text-xs whitespace-pre-wrap">
									{JSON.stringify(
										{
											action: selectedAuditEvent.action,
											created_at: selectedAuditEvent.created_at,
											detail: selectedAuditEvent.detail,
											id: selectedAuditEvent.id,
											permission: selectedAuditEvent.permission,
											request_id: selectedAuditEvent.request_id,
											staff_email: selectedAuditEvent.staff_email,
											staff_user_id: selectedAuditEvent.staff_user_id,
											target_id: selectedAuditEvent.target_id,
											target_type: selectedAuditEvent.target_type,
										},
										null,
										2,
									)}
								</pre>
							</Box>
						</Stack>
					</Stack>
				) : null}
			</SplitDrawer>
		</Stack>
	);
}
