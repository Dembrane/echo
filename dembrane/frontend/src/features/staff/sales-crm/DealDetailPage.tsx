import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	NativeSelect,
	Stack,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import {
	ArrowSquareOut,
	CheckCircle,
	LinkSimple,
	LinkSimpleBreak,
	WarningCircle,
	XCircle,
} from "@phosphor-icons/react";
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { CrmNotesSection } from "@/features/staff/org360";
import { OrgDataRoomSection } from "@/features/staff/shared-workspaces";
import { RecordPage, type RecordPageTab } from "@/features/staff/shell";
import { LoadFailure } from "@/features/staff/shell/LoadFailure";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	type CustomFieldDef,
	CustomFieldsSection,
	type CustomFieldValueRecord,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { errorCode } from "@/lib/errors/read";
import {
	CRM_DEAL_KIND_LABELS,
	CRM_DEAL_KIND_VALUES,
	CRM_DEAL_STAGE_MAP,
	CRM_DEAL_STAGES,
	type CrmComplianceRecord,
	type CrmDealDetail,
	type CrmDealKind,
	type CrmDealStage,
	type CrmQuote,
	centsToEur,
	eurToCents,
	formatEurCents,
	formatShortDate,
	quoteStatusColor,
	quoteStatusLabel,
	useAttachDocumentToDeal,
	useCrmDeal,
	useCrmQuotes,
	useUpdateCrmDeal,
} from "./api";
import { DealWonReview, needsWonReview } from "./DealWonReview";
import {
	EMPTY_PLAN,
	PlanRevenueFields,
	planPayload,
} from "./PlanRevenueFields";

export interface DealDetailPageProps {
	dealId?: string;
	deal?: CrmDealDetail;
	customFields?: readonly CustomFieldDef[];
	customFieldValues?: readonly CustomFieldValueRecord[];
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

function complianceStatusColor(
	status: string,
): "green" | "primary" | "red" | "gray" {
	const normalized = status.toLowerCase();
	if (
		normalized === "active" ||
		normalized === "waived" ||
		normalized === "signed" ||
		normalized === "complete" ||
		normalized === "verified"
	) {
		return "green";
	}
	if (
		normalized === "in_review" ||
		normalized === "in_progress" ||
		normalized === "pending"
	) {
		return "primary";
	}
	if (
		normalized === "expiring" ||
		normalized === "expired" ||
		normalized === "missing"
	) {
		return "red";
	}
	if (normalized === "not_started") {
		return "gray";
	}
	return "gray";
}

type ComplianceRecordWithEvidence = CrmComplianceRecord & {
	document_title?: string | null;
	document_url?: string | null;
	evidence_document_title?: string | null;
	evidence_url?: string | null;
};

const COMPLIANCE_FRAMEWORK_LABELS: Record<string, string> = {
	ai_act: "AI Act",
	bio: "BIO",
	bio_iso27001: "BIO / ISO 27001",
	data_residency: "Data residency",
	dpa: "DPA",
	dpia: "DPIA",
	gibit: "GIBIT",
	iso_27001: "ISO 27001",
	iso27001: "ISO 27001",
	soc_2: "SOC 2",
	soc2: "SOC 2",
	subprocessor_notice: "Subprocessor notice",
};

function complianceFrameworkLabel(framework: string): string {
	const trimmed = framework.trim();
	const mapped = COMPLIANCE_FRAMEWORK_LABELS[trimmed.toLowerCase()];
	return mapped ?? trimmed;
}

function documentKindLabel(kind: string): string {
	switch (kind.toLowerCase()) {
		case "offer":
			return t`Offer`;
		case "dpa":
			return t`DPA`;
		case "invoice":
			return t`Invoice`;
		case "other":
			return t`Document`;
		case "terms":
			return t`Terms`;
		case "sla":
			return t`SLA`;
		case "order_form":
			return t`Order form`;
		case "proposal":
			return t`Proposal`;
		case "agreement":
			return t`Agreement`;
		default: {
			const cleaned = kind.replace(/[_-]+/g, " ").trim();
			return cleaned
				? cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
				: t`Document`;
		}
	}
}

function formatEvidenceUrlLabel(url: string): string {
	try {
		const parsed = new URL(url);
		const path = parsed.pathname.replace(/\/$/, "");
		return path && path !== "/" ? `${parsed.hostname}${path}` : parsed.hostname;
	} catch {
		return url;
	}
}

function complianceStatusLabel(status: string): string {
	switch (status.toLowerCase()) {
		case "active":
			return t`Active`;
		case "waived":
			return t`Waived`;
		case "in_review":
			return t`In review`;
		case "expiring":
			return t`Expiring`;
		case "expired":
			return t`Expired`;
		case "not_started":
			return t`Not started`;
		case "in_progress":
			return t`In progress`;
		case "signed":
			return t`Signed`;
		case "complete":
			return t`Complete`;
		case "verified":
			return t`Verified`;
		case "pending":
			return t`Pending`;
		default:
			return status;
	}
}

export function DealDetailPage({
	dealId: propDealId,
	deal: providedDeal,
	customFields,
	customFieldValues,
}: DealDetailPageProps = {}) {
	const { write: canEdit } = useStaffGrant("staff:accounts");
	const params = useParams<{ dealId?: string }>();
	const resolvedDealId = propDealId ?? params.dealId ?? providedDeal?.id;

	const dealQuery = useCrmDeal(resolvedDealId, providedDeal === undefined);
	const deal = providedDeal ?? dealQuery.data ?? null;

	const orgQuotesQuery = useCrmQuotes(
		deal ? { org_id: deal.org_id } : undefined,
		Boolean(deal) && deal?.unattached_documents === undefined,
	);
	const updateDeal = useUpdateCrmDeal();
	const attachDocument = useAttachDocumentToDeal();

	const [name, setName] = useState("");
	const [kind, setKind] = useState<CrmDealKind>("plan");
	const [stage, setStage] = useState<CrmDealStage>("prospect");
	const [currentStage, setCurrentStage] = useState<CrmDealStage>("prospect");
	const [valueEur, setValueEur] = useState("");
	const [plan, setPlan] = useState(EMPTY_PLAN);
	const [closeDate, setCloseDate] = useState("");
	const [lostReason, setLostReason] = useState("");
	const [notes, setNotes] = useState("");
	const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [stageFeedback, setStageFeedback] = useState<string | null>(null);
	const [stageError, setStageError] = useState<string | null>(null);
	const [wonReview, setWonReview] = useState<"stage" | "overview" | null>(null);

	const [selectedDocId, setSelectedDocId] = useState("");

	const [attachFeedback, setAttachFeedback] = useState<string | null>(null);

	useEffect(() => {
		if (!deal) return;
		setWonReview(null);
		setName(deal.name);
		setKind(deal.kind);
		setPlan({
			amount:
				deal.new_arr_eur_cents != null
					? String(deal.new_arr_eur_cents / 100)
					: "",
			motion: deal.motion ?? "new_logo",
		});
		setStage(deal.stage);
		setCurrentStage(deal.stage);
		setValueEur(
			deal.expected_value_cents != null
				? String(centsToEur(deal.expected_value_cents))
				: "",
		);
		setCloseDate(deal.expected_close_date?.slice(0, 10) ?? "");
		setLostReason(deal.lost_reason ?? "");
		setNotes(deal.notes ?? "");
	}, [deal]);

	const attachedDocuments = useMemo<readonly CrmQuote[]>(() => {
		if (!deal) return [];
		const merged = new Map<string, CrmQuote>();
		for (const doc of deal.quotes ?? []) merged.set(doc.id, doc);
		for (const doc of deal.documents ?? []) merged.set(doc.id, doc);
		return [...merged.values()];
	}, [deal]);

	const availableDocuments = useMemo<readonly CrmQuote[]>(() => {
		if (!deal) return [];
		const attachedIds = new Set(attachedDocuments.map((d) => d.id));
		const source = deal.unattached_documents ?? orgQuotesQuery.data ?? [];
		return source.filter(
			(doc) =>
				doc.org_id === deal.org_id &&
				doc.deal_id === null &&
				doc.kind !== "dpa" &&
				!attachedIds.has(doc.id),
		);
	}, [deal, attachedDocuments, orgQuotesQuery.data]);

	const selectedDocument = availableDocuments.find(
		(doc) => doc.id === selectedDocId,
	);

	const complianceRecords = useMemo<readonly ComplianceRecordWithEvidence[]>(
		() => deal?.compliance_records ?? [],
		[deal],
	);

	const documentById = useMemo(() => {
		const map = new Map<string, CrmQuote>();
		for (const doc of attachedDocuments) map.set(doc.id, doc);
		for (const doc of availableDocuments) map.set(doc.id, doc);
		for (const doc of orgQuotesQuery.data ?? []) map.set(doc.id, doc);
		return map;
	}, [attachedDocuments, availableDocuments, orgQuotesQuery.data]);

	const complianceSummary = useMemo(() => {
		if (!deal) {
			return {
				billingComplete: false,
				dpaSigned: false,
				offerSigned: false,
				ready: false,
			};
		}
		const gate = deal.compliance_gate;
		const dpaSigned =
			gate?.dpa_signed ??
			deal.dpa_signed ??
			deal.organisation?.dpa_signed ??
			complianceRecords.some(
				(rec) =>
					rec.framework.toLowerCase() === "dpa" &&
					(rec.status === "active" ||
						rec.status === "waived" ||
						rec.status === "signed" ||
						rec.status === "complete"),
			);
		const billingComplete =
			gate?.billing_complete ??
			deal.billing_complete ??
			deal.organisation?.billing_complete ??
			false;
		const offerSigned =
			gate?.offer_signed ??
			attachedDocuments.some(
				(doc) => doc.kind === "offer" && doc.status === "signed",
			);
		const ready =
			gate?.ready ??
			deal.compliance_ready ??
			Boolean(dpaSigned && billingComplete && offerSigned);
		return { billingComplete, dpaSigned, offerSigned, ready };
	}, [deal, complianceRecords, attachedDocuments]);

	const handleSaveOverview = async (reviewed = false) => {
		if (!deal || !canEdit || !name.trim() || updateDeal.isPending) return;
		if (!reviewed && needsWonReview(currentStage, stage)) {
			setWonReview("overview");
			return;
		}
		setSaveFeedback(null);
		setSaveError(null);
		try {
			await updateDeal.mutateAsync({
				dealId: deal.id,
				payload: {
					expected_close_date: closeDate.trim() || null,
					expected_value_cents: eurToCents(valueEur),
					...planPayload(kind, plan),
					kind,
					lost_reason: stage === "lost" ? lostReason.trim() || null : null,
					name: name.trim(),
					notes: notes.trim() || null,
					stage,
				},
			});
			setCurrentStage(stage);
			setSaveFeedback(t`Deal saved.`);
		} catch (err) {
			setSaveError(
				err instanceof Error ? err.message : t`Could not save deal.`,
			);
		}
	};

	const applyStageChange = async (nextStage: CrmDealStage) => {
		if (!deal || !canEdit || nextStage === currentStage || updateDeal.isPending)
			return;
		setStageError(null);
		setStageFeedback(null);
		try {
			await updateDeal.mutateAsync({
				dealId: deal.id,
				payload: { stage: nextStage },
			});
			setCurrentStage(nextStage);
			setStage(nextStage);
			const nextLabel = CRM_DEAL_STAGE_MAP[nextStage]?.label ?? nextStage;
			setStageFeedback(t`Stage updated to ${nextLabel}.`);
		} catch (err) {
			setStageError(
				err instanceof Error ? err.message : t`Could not update stage.`,
			);
		}
	};

	const requestStageChange = (nextStage: CrmDealStage) => {
		if (!deal || !canEdit || nextStage === currentStage || updateDeal.isPending)
			return;
		if (needsWonReview(currentStage, nextStage)) {
			setWonReview("stage");
			return;
		}
		void applyStageChange(nextStage);
	};

	const changeLink = useCallback(
		async (doc: CrmQuote, attach: boolean) => {
			if (
				!canEdit ||
				!deal ||
				doc.org_id !== deal.org_id ||
				attachDocument.isPending
			)
				return;
			const expectedDealId = attach ? null : deal.id;
			if (doc.deal_id !== expectedDealId || doc.kind === "dpa") return;
			setAttachFeedback(null);
			try {
				await attachDocument.mutateAsync({
					dealId: attach ? deal.id : null,
					documentId: doc.id,
					expectedDealId,
				});
				setSelectedDocId("");
				setAttachFeedback(
					attach ? t`Document attached to deal.` : t`Document detached.`,
				);
			} catch (err) {
				if (errorCode(err) === "document.changed") {
					setSelectedDocId("");
					setAttachFeedback(
						t`The document link changed. Check its current deal before trying again.`,
					);
				} else {
					setAttachFeedback(
						err instanceof Error
							? err.message
							: t`Could not update the document link.`,
					);
				}
			}
		},
		[attachDocument, canEdit, deal],
	);

	const dealOrgId = deal?.org_id ?? "";

	const attachedDocumentColumns = useMemo<StaffColumnDef<CrmQuote>[]>(
		() => [
			{
				accessor: (doc) => doc.title,
				id: "document",
				isPrimary: true,
				kind: "text",
				label: t`Document`,
				render: (doc) => (
					<I18nLink
						to={`/staff/accounts/${dealOrgId}/documents/${doc.id}`}
						className="text-sm hover:underline"
					>
						<b>{doc.title}</b>
					</I18nLink>
				),
				width: 240,
			},
			{
				accessor: (doc) => doc.reference ?? "",
				defaultHidden: true,
				id: "reference",
				kind: "text",
				label: t`Reference`,
				render: (doc) => (
					<Text size="xs" c="dimmed">
						{doc.reference ?? "-"}
					</Text>
				),
				width: 140,
			},
			{
				accessor: (doc) => doc.kind,
				id: "kind",
				kind: "text",
				label: t`Kind`,
				render: (doc) => (
					<Badge color="gray" size="xs" style={{ whiteSpace: "nowrap" }}>
						{documentKindLabel(doc.kind)}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (doc) => doc.status,
				id: "status",
				kind: "text",
				label: t`Status`,
				render: (doc) => (
					<Badge
						color={quoteStatusColor(doc.status)}
						size="xs"
						style={{ whiteSpace: "nowrap" }}
					>
						{quoteStatusLabel(doc.status)}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (doc) => doc.total_cents ?? 0,
				align: "right",
				id: "value",
				kind: "number",
				label: t`Value`,
				render: (doc) => (
					<Text size="sm" style={TABULAR}>
						{doc.total_cents != null ? formatEurCents(doc.total_cents) : "-"}
					</Text>
				),
				width: 120,
			},
			{
				accessor: (doc) => doc.sent_at ?? doc.created_at ?? null,
				id: "sent",
				kind: "date",
				label: t`Sent`,
				render: (doc) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(doc.sent_at ?? doc.created_at)}
					</Text>
				),
				width: 130,
			},
			{
				accessor: () => "",
				align: "right",
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 210,
				render: (doc) => (
					<Group gap="xs" justify="flex-end" wrap="nowrap">
						<Button
							component={I18nLink}
							to={`/staff/accounts/${dealOrgId}/documents/${doc.id}`}
							size="xs"
							variant="subtle"
							rightSection={<ArrowSquareOut size={16} weight="light" />}
						>
							<Trans>Open</Trans>
						</Button>
						{canEdit && doc.deal_id === deal?.id && doc.kind !== "dpa" && (
							<ActionIcon
								aria-label={t`Detach ${doc.title}`}
								color="gray"
								size="sm"
								variant="subtle"
								disabled={attachDocument.isPending}
								onClick={() => void changeLink(doc, false)}
							>
								<LinkSimpleBreak size={16} weight="light" />
							</ActionIcon>
						)}
					</Group>
				),
				sortable: false,
				width: 210,
			},
		],
		[dealOrgId, deal?.id, canEdit, changeLink, attachDocument.isPending],
	);

	const complianceColumns = useMemo<
		StaffColumnDef<ComplianceRecordWithEvidence>[]
	>(
		() => [
			{
				accessor: (rec) => complianceFrameworkLabel(rec.framework),
				id: "framework",
				isPrimary: true,
				kind: "text",
				label: t`Framework`,
				render: (rec) => (
					<Text size="sm">
						<b>{complianceFrameworkLabel(rec.framework)}</b>
					</Text>
				),
				width: 170,
			},
			{
				accessor: (rec) => {
					const linkedDoc = rec.document_id
						? documentById.get(rec.document_id)
						: undefined;
					return (
						rec.evidence_document_title?.trim() ||
						rec.document_title?.trim() ||
						linkedDoc?.title?.trim() ||
						rec.evidence_url?.trim() ||
						rec.document_url?.trim() ||
						rec.external_url?.trim() ||
						""
					);
				},
				id: "document",
				kind: "text",
				label: t`Document`,
				render: (rec) => {
					const linkedDoc = rec.document_id
						? documentById.get(rec.document_id)
						: undefined;
					const docTitle =
						rec.evidence_document_title?.trim() ||
						rec.document_title?.trim() ||
						linkedDoc?.title?.trim() ||
						null;
					const evidenceUrl =
						rec.evidence_url?.trim() ||
						rec.document_url?.trim() ||
						rec.external_url?.trim() ||
						null;
					const internalHref = rec.document_id
						? `/staff/accounts/${dealOrgId}/documents/${rec.document_id}`
						: null;

					if (internalHref) {
						return (
							<I18nLink
								to={internalHref}
								className="inline-flex items-center gap-1 text-sm hover:underline"
							>
								<span>{docTitle ?? t`Open document`}</span>
								<ArrowSquareOut
									size={16}
									weight="light"
									style={{ flexShrink: 0 }}
								/>
							</I18nLink>
						);
					}
					if (evidenceUrl) {
						return (
							<a
								href={evidenceUrl}
								target="_blank"
								rel="noreferrer"
								className="inline-flex items-center gap-1 text-sm hover:underline"
							>
								<span>{docTitle ?? formatEvidenceUrlLabel(evidenceUrl)}</span>
								<ArrowSquareOut
									size={16}
									weight="light"
									style={{ flexShrink: 0 }}
								/>
							</a>
						);
					}
					if (docTitle) {
						return <Text size="sm">{docTitle}</Text>;
					}
					return (
						<Text size="sm" c="dimmed">
							<Trans>No document linked</Trans>
						</Text>
					);
				},
				width: 240,
			},
			{
				accessor: (rec) => rec.notes?.trim() ?? "",
				defaultHidden: true,
				id: "notes",
				kind: "text",
				label: t`Notes`,
				render: (rec) => (
					<Text size="xs" c="dimmed">
						{rec.notes?.trim() || "-"}
					</Text>
				),
				width: 220,
			},
			{
				accessor: (rec) => rec.status,
				id: "status",
				kind: "text",
				label: t`Status`,
				render: (rec) => (
					<Badge
						color={complianceStatusColor(rec.status)}
						size="xs"
						style={{ whiteSpace: "nowrap" }}
					>
						{complianceStatusLabel(rec.status)}
					</Badge>
				),
				width: 130,
			},
			{
				accessor: (rec) => rec.owner_email ?? "",
				id: "owner",
				kind: "text",
				label: t`Owner`,
				render: (rec) => (
					<Text size="sm" c="dimmed">
						{rec.owner_email ?? "-"}
					</Text>
				),
				width: 190,
			},
			{
				accessor: (rec) => rec.expires_at ?? null,
				id: "expires",
				kind: "date",
				label: t`Expires`,
				render: (rec) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(rec.expires_at)}
					</Text>
				),
				width: 130,
			},
		],
		[dealOrgId, documentById],
	);

	if (dealQuery.isLoading && providedDeal === undefined) {
		return (
			<Box py="xl" style={{ display: "flex", justifyContent: "center" }}>
				<Loader size="sm" />
			</Box>
		);
	}

	if (dealQuery.isError || !deal)
		return <LoadFailure retry={() => void dealQuery.refetch()} />;

	const stageMeta = CRM_DEAL_STAGE_MAP[currentStage];
	const orgName = deal.organisation?.name ?? deal.org_name ?? deal.org_id;
	const attachedQuotesCents = attachedDocuments.reduce(
		(sum, doc) => sum + (doc.total_cents ?? 0),
		0,
	);
	const openStages = CRM_DEAL_STAGES.filter((s) => s.isOpen);
	const activeOpenIndex = openStages.findIndex((s) => s.id === currentStage);

	const healthStats: StatStripItem[] = [
		{
			id: "deal-expected-value",
			label: t`Expected value`,
			tone: "primary",
			value:
				deal.expected_value_cents != null
					? formatEurCents(deal.expected_value_cents)
					: "-",
		},
		{
			hint: deal.won_at
				? t`First won ${formatShortDate(deal.won_at)}`
				: deal.expected_close_date
					? t`Target ${formatShortDate(deal.expected_close_date)}`
					: undefined,
			id: "deal-stage",
			label: t`Stage`,
			tone:
				currentStage === "won"
					? "positive"
					: currentStage === "lost"
						? "danger"
						: "default",
			value: stageMeta?.label ?? currentStage,
		},
		{
			id: "deal-kind",
			label: t`Kind`,
			value: CRM_DEAL_KIND_LABELS[deal.kind] ?? deal.kind,
		},
		{
			hint:
				attachedQuotesCents > 0
					? formatEurCents(attachedQuotesCents)
					: undefined,
			id: "deal-attached-quotes",
			label: t`Attached quotes`,
			value: attachedDocuments.length.toLocaleString("en-GB"),
		},
		{
			hint: complianceSummary.dpaSigned ? t`DPA signed` : t`DPA missing`,
			id: "deal-compliance-gate",
			label: t`Compliance gate`,
			tone: complianceSummary.ready ? "positive" : "danger",
			value: complianceSummary.ready ? t`Ready` : t`Pending`,
		},
	];

	const overviewPanel = (
		<Stack gap="md" data-testid="deal-overview-tab">
			{saveError && <Alert color="red">{saveError}</Alert>}
			{saveFeedback && <Alert color="green">{saveFeedback}</Alert>}

			<fieldset
				disabled={!canEdit || updateDeal.isPending}
				style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}
			>
				<Stack gap="md">
					<TextInput
						label={t`Deal name`}
						size="sm"
						value={name}
						onChange={(e) => setName(e.currentTarget.value)}
					/>

					<Group gap="md" grow>
						<NativeSelect
							label={t`Stage`}
							size="sm"
							value={stage}
							onChange={(e) => setStage(e.currentTarget.value as CrmDealStage)}
							data={CRM_DEAL_STAGES.map((s) => ({
								label: s.label,
								value: s.id,
							}))}
						/>
						<NativeSelect
							label={t`Kind`}
							size="sm"
							value={kind}
							onChange={(e) => setKind(e.currentTarget.value as CrmDealKind)}
							data={CRM_DEAL_KIND_VALUES.map((k) => ({
								label: CRM_DEAL_KIND_LABELS[k],
								value: k,
							}))}
						/>
					</Group>

					{kind === "plan" && (
						<PlanRevenueFields value={plan} onChange={setPlan} />
					)}
					<Group gap="md" grow>
						<TextInput
							label={t`Expected value (EUR)`}
							size="sm"
							type="number"
							min={0}
							step="100"
							value={valueEur}
							onChange={(e) => setValueEur(e.currentTarget.value)}
						/>
						<TextInput
							label={t`Expected close date`}
							size="sm"
							type="date"
							value={closeDate}
							onChange={(e) => setCloseDate(e.currentTarget.value)}
						/>
					</Group>

					{stage === "lost" && (
						<TextInput
							label={t`Lost reason`}
							placeholder={t`Budget, timing, procurement, competitor`}
							size="sm"
							value={lostReason}
							onChange={(e) => setLostReason(e.currentTarget.value)}
						/>
					)}

					<Textarea
						label={t`Notes`}
						minRows={4}
						size="sm"
						value={notes}
						onChange={(e) => setNotes(e.currentTarget.value)}
					/>

					{canEdit && (
						<Group gap="sm">
							<Button
								size="sm"
								variant="filled"
								disabled={!name.trim() || updateDeal.isPending}
								loading={updateDeal.isPending}
								onClick={() => void handleSaveOverview()}
							>
								<Trans>Save deal</Trans>
							</Button>
						</Group>
					)}
				</Stack>
			</fieldset>
			<CrmNotesSection
				orgId={deal.org_id}
				dealId={deal.id}
				enabled={providedDeal === undefined}
			/>
		</Stack>
	);

	const quotesPanel = (
		<Stack gap="lg" data-testid="deal-quotes-tab">
			{attachFeedback && (
				<Text size="sm" role="status">
					{attachFeedback}
				</Text>
			)}

			{canEdit && (
				<Stack gap="sm">
					<Title order={5}>
						<Trans>Attach existing document</Trans>
					</Title>
					{orgQuotesQuery.isError && !deal.unattached_documents ? (
						<LoadFailure retry={() => void orgQuotesQuery.refetch()} />
					) : orgQuotesQuery.isLoading && !deal.unattached_documents ? (
						<Loader size="sm" />
					) : availableDocuments.length ? (
						<Group gap="sm" align="flex-end" wrap="wrap">
							<NativeSelect
								label={t`Organisation document`}
								size="xs"
								style={{ flex: 1, minWidth: 240 }}
								value={selectedDocument?.id ?? ""}
								disabled={attachDocument.isPending}
								onChange={(e) => setSelectedDocId(e.currentTarget.value)}
								data={[
									{ label: t`Choose a document`, value: "" },
									...availableDocuments.map((doc) => ({
										label: [
											doc.title,
											doc.reference,
											doc.version != null ? `v${doc.version}` : null,
											quoteStatusLabel(doc.status),
											doc.id.slice(-8),
										]
											.filter(Boolean)
											.join(" · "),
										value: doc.id,
									})),
								]}
							/>
							{selectedDocument && (
								<Button
									component={I18nLink}
									size="xs"
									variant="subtle"
									to={`/staff/accounts/${deal.org_id}/documents/${selectedDocument.id}`}
								>
									<Trans>Check document</Trans>
								</Button>
							)}
							<Button
								size="xs"
								variant="filled"
								leftSection={<LinkSimple size={16} weight="light" />}
								disabled={!selectedDocument || attachDocument.isPending}
								loading={attachDocument.isPending}
								onClick={() =>
									selectedDocument && void changeLink(selectedDocument, true)
								}
							>
								<Trans>Attach document</Trans>
							</Button>
						</Group>
					) : (
						<Text size="sm" c="dimmed">
							<Trans>No unlinked documents for this organisation.</Trans>
						</Text>
					)}
				</Stack>
			)}

			{attachedDocuments.length === 0 ? (
				<Box
					p="lg"
					style={{
						border: "1px solid var(--mantine-color-default-border)",
					}}
				>
					<Text size="sm" c="dimmed">
						<Trans>No quotes or documents attached to this deal yet.</Trans>
					</Text>
				</Box>
			) : (
				<StaffDataView
					objectKey="deal_documents"
					urlNamespace="deal_docs"
					rows={attachedDocuments}
					columns={attachedDocumentColumns}
					getRowId={(doc) => doc.id}
					enableRemoteViews={false}
					enableCsvExport
					searchPlaceholder={t`Search attached documents...`}
					emptyTitle={t`No attached documents`}
					emptyDescription={t`Quotes and documents attached to this deal will appear here.`}
				/>
			)}
		</Stack>
	);

	const complianceGates = [
		{
			label: t`Data processing agreement (DPA) signed`,
			passed: complianceSummary.dpaSigned,
		},
		{
			label: t`Billing and invoicing details complete`,
			passed: complianceSummary.billingComplete,
		},
		{
			label: t`Commercial offer signed`,
			passed: complianceSummary.offerSigned,
		},
	];

	const compliancePanel = (
		<Stack gap="lg" data-testid="deal-compliance-tab" style={{ minWidth: 0 }}>
			<Stack gap="sm">
				<Title order={5}>
					<Trans>Closing checklist</Trans>
				</Title>
				<Box
					style={{
						border: "1px solid var(--mantine-color-default-border)",
					}}
				>
					<Stack gap={0}>
						{complianceGates.map((gate, index) => (
							<Group
								key={gate.label}
								justify="space-between"
								px="md"
								py="sm"
								style={{
									borderTop:
										index > 0
											? "1px solid var(--mantine-color-default-border)"
											: undefined,
								}}
							>
								<Group gap="xs" wrap="nowrap">
									{gate.passed ? (
										<CheckCircle
											size={16}
											weight="light"
											color="var(--mantine-color-green-7)"
										/>
									) : (
										<WarningCircle
											size={16}
											weight="light"
											color="var(--mantine-color-red-7)"
										/>
									)}
									<Text size="sm">{gate.label}</Text>
								</Group>
								<Badge
									color={gate.passed ? "green" : "red"}
									size="xs"
									style={{ whiteSpace: "nowrap" }}
								>
									{gate.passed ? t`Complete` : t`Missing`}
								</Badge>
							</Group>
						))}
					</Stack>
				</Box>
			</Stack>

			<Stack gap="sm" style={{ minWidth: 0 }}>
				<Title order={5}>
					<Trans>Compliance records</Trans>
				</Title>
				{complianceRecords.length === 0 ? (
					<Box
						p="md"
						style={{
							border: "1px solid var(--mantine-color-default-border)",
						}}
					>
						<Text size="sm" c="dimmed">
							<Trans>No organisation compliance records linked yet.</Trans>
						</Text>
					</Box>
				) : (
					<StaffDataView
						objectKey="deal_compliance"
						urlNamespace="deal_compliance"
						rows={complianceRecords}
						columns={complianceColumns}
						getRowId={(rec) => rec.id}
						enableRemoteViews={false}
						enableCsvExport
						searchPlaceholder={t`Search frameworks, documents, owners...`}
						emptyTitle={t`No compliance records`}
						emptyDescription={t`Organisation compliance records for this deal will appear here.`}
					/>
				)}
			</Stack>
		</Stack>
	);

	const dataRoomPanel = (
		<Box data-testid="deal-data-room-tab">
			<OrgDataRoomSection
				orgId={deal.org_id}
				dealId={deal.id}
				orgName={orgName}
			/>
		</Box>
	);

	const tabs: RecordPageTab[] = [
		{
			label: <Trans>Overview</Trans>,
			panel: overviewPanel,
			value: "overview",
		},
		{
			count: attachedDocuments.length,
			label: <Trans>Quotes & documents</Trans>,
			panel: quotesPanel,
			value: "quotes",
		},
		{
			label: <Trans>Shared workspace & data room</Trans>,
			panel: dataRoomPanel,
			value: "data-room",
		},
		{
			count: complianceRecords.length,
			label: <Trans>Closing compliance</Trans>,
			panel: compliancePanel,
			value: "compliance",
		},
	];

	const rightRail = (
		<Stack gap="lg" style={{ minWidth: 0 }}>
			<Stack gap="xs">
				<Title order={5}>
					<Trans>Context</Trans>
				</Title>
				<Group justify="space-between">
					<Text size="xs" c="dimmed">
						<Trans>Organisation</Trans>
					</Text>
					<I18nLink
						to={`/staff/accounts/${deal.org_id}`}
						className="text-xs hover:underline"
					>
						{orgName}
					</I18nLink>
				</Group>
				{deal.owner_email && (
					<Group justify="space-between">
						<Text size="xs" c="dimmed">
							<Trans>Owner</Trans>
						</Text>
						<Text size="xs">{deal.owner_name ?? deal.owner_email}</Text>
					</Group>
				)}
				{deal.partner_org_id && (
					<Group justify="space-between">
						<Text size="xs" c="dimmed">
							<Trans>Partner</Trans>
						</Text>
						<I18nLink
							to={`/staff/accounts/${deal.partner_org_id}`}
							className="text-xs hover:underline"
						>
							{deal.partner_org_name ?? deal.partner_org_id}
						</I18nLink>
					</Group>
				)}
				<Group justify="space-between">
					<Text size="xs" c="dimmed">
						<Trans>Created</Trans>
					</Text>
					<Text size="xs" style={TABULAR}>
						{formatShortDate(deal.created_at)}
					</Text>
				</Group>
			</Stack>

			<CustomFieldsSection
				objectKey="deal"
				entityId={deal.id}
				fields={customFields}
				values={
					customFieldValues
						? customFieldValues.filter((val) => val.entity_id === deal.id)
						: undefined
				}
			/>
		</Stack>
	);

	return (
		<>
			<RecordPage
				breadcrumbs={[
					{ label: <Trans>Deals</Trans>, to: "/staff/deals" },
					{ label: deal.name },
				]}
				title={deal.name}
				subtitle={
					<>
						<I18nLink
							to={`/staff/accounts/${deal.org_id}`}
							className="hover:underline"
						>
							{orgName}
						</I18nLink>
						{deal.owner_email
							? ` · ${deal.owner_name ?? deal.owner_email}`
							: ""}
					</>
				}
				statusBadges={
					<>
						<Badge color={stageMeta?.color ?? "gray"} size="xs">
							{stageMeta?.label ?? currentStage}
						</Badge>
						<Badge color="gray" size="xs">
							{CRM_DEAL_KIND_LABELS[deal.kind] ?? deal.kind}
						</Badge>
					</>
				}
				primaryAction={
					canEdit && currentStage !== "won" ? (
						<Button
							size="xs"
							variant="filled"
							disabled={!canEdit || updateDeal.isPending}
							leftSection={<CheckCircle size={16} weight="light" />}
							onClick={() => requestStageChange("won")}
						>
							<Trans>Mark won</Trans>
						</Button>
					) : undefined
				}
				secondaryActions={
					<>
						{canEdit && currentStage !== "lost" && (
							<Button
								size="xs"
								variant="outline"
								color="red"
								disabled={!canEdit || updateDeal.isPending}
								leftSection={<XCircle size={16} weight="light" />}
								onClick={() => requestStageChange("lost")}
							>
								<Trans>Mark lost</Trans>
							</Button>
						)}
						<Button
							component={I18nLink}
							to={`/staff/accounts/${deal.org_id}`}
							size="xs"
							variant="outline"
							rightSection={<ArrowSquareOut size={16} weight="light" />}
						>
							<Trans>Open organisation</Trans>
						</Button>
					</>
				}
				healthStrip={
					<Stack gap="md">
						<Stack gap="xs" data-testid="deal-stage-progression">
							<Group
								justify="space-between"
								align="center"
								gap="sm"
								wrap="wrap"
							>
								<Group
									gap={0}
									className="app-joined"
									data-joined
									role="group"
									aria-label={t`Deal stage progression`}
								>
									{CRM_DEAL_STAGES.map((stageOption) => {
										const isActive = currentStage === stageOption.id;
										const openStageIndex = openStages.findIndex(
											(s) => s.id === stageOption.id,
										);
										const isPassed =
											stageOption.isOpen &&
											(currentStage === "won" ||
												(activeOpenIndex >= 0 &&
													openStageIndex >= 0 &&
													openStageIndex < activeOpenIndex));
										return (
											<Button
												key={stageOption.id}
												size="xs"
												aria-pressed={isActive}
												color={
													isActive
														? stageOption.id === "won"
															? "green"
															: stageOption.id === "lost"
																? "red"
																: stageOption.id === "parked"
																	? "gray"
																	: "primary"
														: isPassed
															? "green"
															: undefined
												}
												data-active={isActive || undefined}
												disabled={!canEdit || updateDeal.isPending}
												leftSection={
													isPassed || (isActive && stageOption.id === "won") ? (
														<CheckCircle size={16} weight="light" />
													) : undefined
												}
												onClick={() => requestStageChange(stageOption.id)}
											>
												{stageOption.label}
											</Button>
										);
									})}
								</Group>

								{canEdit &&
									!complianceSummary.dpaSigned &&
									currentStage !== "won" && (
										<Group gap="xs" wrap="nowrap">
											<WarningCircle
												size={16}
												weight="light"
												color="var(--mantine-color-red-7)"
											/>
											<Text size="xs" c="dimmed">
												<Trans>
													Unsigned DPA: marking won requires staff override
												</Trans>
											</Text>
										</Group>
									)}
							</Group>

							{stageError && <Alert color="red">{stageError}</Alert>}
							{stageFeedback && <Alert color="green">{stageFeedback}</Alert>}
						</Stack>

						<StatStrip
							items={healthStats}
							ariaLabel={t`Deal summary metrics`}
						/>
					</Stack>
				}
				tabs={tabs}
				defaultTab="overview"
				aside={rightRail}
				asideTitle={t`Deal properties`}
				defaultAsideCollapsed={false}
			/>

			{canEdit && wonReview && (
				<DealWonReview
					{...complianceSummary}
					name={wonReview === "overview" ? name : deal.name}
					organisation={orgName}
					onCancel={() => setWonReview(null)}
					onConfirm={() => {
						setWonReview(null);
						if (wonReview === "overview") void handleSaveOverview(true);
						else void applyStageChange("won");
					}}
				/>
			)}
		</>
	);
}
