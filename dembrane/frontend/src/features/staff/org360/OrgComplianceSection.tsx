import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	Modal,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import {
	ArrowSquareOut,
	FileText,
	PencilSimple,
	ShieldCheck,
} from "@phosphor-icons/react";
import { useCallback, useMemo, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	type StaffBadgeColor,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import {
	COMPLIANCE_FRAMEWORKS,
	type ComplianceDocumentOption,
	type ComplianceFrameworkSpec,
	type ComplianceRecord,
	type ComplianceStatus,
	canonicalFrameworkKey,
	useOrgCompliance,
	useUpsertOrgCompliance,
} from "./api";

export interface OrgComplianceSectionProps {
	orgId: string;
	documents?: readonly ComplianceDocumentOption[];
}

function getStatusMeta(status: ComplianceStatus): {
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

function formatDate(iso: string | null | undefined): string {
	if (!iso) return t`None`;
	const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
	if (Number.isNaN(d.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(d);
}

function toDateInputValue(iso: string | null | undefined): string {
	if (!iso) return "";
	return iso.slice(0, 10);
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
	if (!url) return false;
	return /^https?:\/\//i.test(url.trim());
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

interface MatrixRow {
	spec: ComplianceFrameworkSpec;
	record: ComplianceRecord | null;
}

export function OrgComplianceSection({
	orgId,
	documents: externalDocuments,
}: OrgComplianceSectionProps) {
	const { write: canEdit } = useStaffGrant("staff:accounts");
	const query = useOrgCompliance(orgId);
	const upsertMutation = useUpsertOrgCompliance();

	const [editingRow, setEditingRow] = useState<MatrixRow | null>(null);
	const [draftStatus, setDraftStatus] =
		useState<ComplianceStatus>("not_started");
	const [draftOwnerEmail, setDraftOwnerEmail] = useState("");
	const [draftEffectiveAt, setDraftEffectiveAt] = useState("");
	const [draftExpiresAt, setDraftExpiresAt] = useState("");
	const [draftDocumentId, setDraftDocumentId] = useState<string | null>(null);
	const [draftExternalUrl, setDraftExternalUrl] = useState("");
	const [draftNotes, setDraftNotes] = useState("");

	const availableDocuments = useMemo(() => {
		const map = new Map<string, ComplianceDocumentOption>();
		for (const doc of query.data?.documents ?? []) {
			map.set(doc.id, doc);
		}
		for (const doc of externalDocuments ?? []) {
			map.set(doc.id, doc);
		}
		return Array.from(map.values());
	}, [query.data?.documents, externalDocuments]);

	const documentById = useMemo(() => {
		const map = new Map<string, ComplianceDocumentOption>();
		for (const doc of availableDocuments) {
			map.set(doc.id, doc);
		}
		return map;
	}, [availableDocuments]);

	const matrixRows = useMemo<MatrixRow[]>(() => {
		const records = query.data?.records ?? [];
		const byFramework = new Map<string, ComplianceRecord>();
		for (const record of records) {
			byFramework.set(canonicalFrameworkKey(record.framework), record);
		}

		const rows: MatrixRow[] = COMPLIANCE_FRAMEWORKS.map((spec) => ({
			record: byFramework.get(spec.key) ?? null,
			spec,
		}));

		const knownKeys = new Set(COMPLIANCE_FRAMEWORKS.map((f) => f.key));
		for (const record of records) {
			const key = canonicalFrameworkKey(record.framework);
			if (!knownKeys.has(key)) {
				rows.push({
					record,
					spec: {
						description: "Custom compliance record",
						key,
						label: record.framework,
					},
				});
			}
		}

		return rows;
	}, [query.data?.records]);

	const activeCount = useMemo(
		() => matrixRows.filter((r) => r.record?.status === "active").length,
		[matrixRows],
	);

	const openEditModal = useCallback((row: MatrixRow) => {
		setEditingRow(row);
		setDraftStatus(row.record?.status ?? "not_started");
		setDraftOwnerEmail(row.record?.owner_email ?? "");
		setDraftEffectiveAt(toDateInputValue(row.record?.effective_at));
		setDraftExpiresAt(toDateInputValue(row.record?.expires_at));
		setDraftDocumentId(row.record?.document_id ?? null);
		setDraftExternalUrl(row.record?.external_url ?? "");
		setDraftNotes(row.record?.notes ?? "");
	}, []);

	const complianceColumns = useMemo<StaffColumnDef<MatrixRow>[]>(
		() => [
			{
				accessor: (row) => row.spec.label,
				id: "framework",
				isPrimary: true,
				kind: "text",
				label: t`Framework`,
				minWidth: 160,
				render: (row) => (
					<Text size="sm">
						<b>{row.spec.label}</b>
					</Text>
				),
				width: 180,
			},
			{
				accessor: (row) => row.spec.description,
				defaultHidden: true,
				id: "description",
				kind: "text",
				label: t`Description`,
				width: 240,
			},
			{
				accessor: (row) => row.record?.status ?? "not_started",
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "green", label: t`Active`, value: "active" },
					{ color: "primary", label: t`In review`, value: "in_review" },
					{ color: "limeYellow", label: t`Expiring`, value: "expiring" },
					{ color: "red", label: t`Expired`, value: "expired" },
					{ color: "gray", label: t`Not started`, value: "not_started" },
					{ color: "gray", label: t`Waived`, value: "waived" },
				],
				render: (row) => {
					const status: ComplianceStatus = row.record?.status ?? "not_started";
					const meta = getStatusMeta(status);
					return (
						<Badge color={meta.color} size="xs" variant="outline">
							{meta.label}
						</Badge>
					);
				},
				width: 130,
			},
			{
				accessor: (row) => {
					const docId = row.record?.document_id ?? null;
					const linkedDoc = docId ? documentById.get(docId) : undefined;
					return (
						row.record?.document_title ??
						linkedDoc?.title ??
						(docId ? docId : null) ??
						row.record?.external_url ??
						""
					);
				},
				id: "document",
				kind: "text",
				label: t`Document`,
				render: (row) => {
					const docId = row.record?.document_id ?? null;
					const linkedDoc = docId ? documentById.get(docId) : undefined;
					const docLabel =
						row.record?.document_title ??
						linkedDoc?.title ??
						(docId ? docId : null);
					const rawExternalHref =
						row.record?.document_url ??
						linkedDoc?.url ??
						row.record?.external_url ??
						null;
					const externalHref = isSafeHttpUrl(rawExternalHref)
						? rawExternalHref.trim()
						: null;

					if (docLabel) {
						return (
							<Group gap={4} wrap="nowrap">
								<FileText size={16} weight="light" />
								{externalHref ? (
									<Anchor
										href={externalHref}
										target="_blank"
										rel="noreferrer"
										size="xs"
										c="primary"
									>
										{docLabel}
									</Anchor>
								) : docId ? (
									<Anchor
										component={I18nLink}
										to={`/staff/accounts/${orgId}/documents/${docId}`}
										size="xs"
										c="primary"
									>
										{docLabel}
									</Anchor>
								) : (
									<Text size="xs">{docLabel}</Text>
								)}
							</Group>
						);
					}
					if (externalHref) {
						return (
							<Group gap={4} wrap="nowrap">
								<ArrowSquareOut size={16} weight="light" />
								<Anchor
									href={externalHref}
									target="_blank"
									rel="noreferrer"
									size="xs"
									c="primary"
								>
									{formatDocumentUrlLabel(externalHref)}
								</Anchor>
							</Group>
						);
					}
					return (
						<Text size="xs" c="dimmed">
							<Trans>No document linked</Trans>
						</Text>
					);
				},
				width: 220,
			},
			{
				accessor: (row) => {
					const docId = row.record?.document_id ?? null;
					const linkedDoc = docId ? documentById.get(docId) : undefined;
					return row.record?.document_status ?? linkedDoc?.status ?? null;
				},
				defaultHidden: true,
				id: "document_status",
				kind: "text",
				label: t`Document status`,
				width: 130,
			},
			{
				accessor: (row) => row.record?.owner_email ?? "",
				id: "owner",
				kind: "text",
				label: t`Owner`,
				render: (row) => (
					<Text size="xs" c={row.record?.owner_email ? undefined : "dimmed"}>
						{row.record?.owner_email ?? t`Unassigned`}
					</Text>
				),
				width: 190,
			},
			{
				accessor: (row) => row.record?.effective_at ?? null,
				id: "effective_at",
				kind: "date",
				label: t`Effective`,
				render: (row) => (
					<Text
						size="xs"
						c={row.record?.effective_at ? undefined : "dimmed"}
						style={{ fontVariantNumeric: "tabular-nums" }}
					>
						{row.record?.effective_at ? (
							formatDate(row.record.effective_at)
						) : (
							<Trans>None</Trans>
						)}
					</Text>
				),
				width: 130,
			},
			{
				accessor: (row) => row.record?.expires_at ?? null,
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
				render: (row) => {
					const status: ComplianceStatus = row.record?.status ?? "not_started";
					return (
						<Text
							size="xs"
							c={
								status === "expired"
									? "red"
									: status === "expiring"
										? "primary"
										: row.record?.expires_at
											? undefined
											: "dimmed"
							}
							style={{ fontVariantNumeric: "tabular-nums" }}
						>
							{row.record?.expires_at ? (
								formatDate(row.record.expires_at)
							) : (
								<Trans>None</Trans>
							)}
						</Text>
					);
				},
				width: 130,
			},
			{
				accessor: () => "",
				align: "right",
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Action`,
				minWidth: 110,
				render: (row) => (
					<Box data-testid={`compliance-row-${row.spec.key}`}>
						<Button
							size="xs"
							variant="subtle"
							leftSection={<PencilSimple size={16} weight="light" />}
							onClick={() => openEditModal(row)}
						>
							<Trans>Edit</Trans>
						</Button>
					</Box>
				),
				sortable: false,
				width: 110,
			},
		],
		[documentById, openEditModal, orgId],
	);

	const handleSave = async () => {
		if (!editingRow) return;
		await upsertMutation.mutateAsync({
			document_id: draftDocumentId?.trim() ? draftDocumentId.trim() : null,
			effective_at: draftEffectiveAt.trim()
				? `${draftEffectiveAt.trim()}T00:00:00Z`
				: null,
			expires_at: draftExpiresAt.trim()
				? `${draftExpiresAt.trim()}T00:00:00Z`
				: null,
			external_url: draftExternalUrl.trim() || null,
			framework: editingRow.spec.key,
			notes: draftNotes.trim() || null,
			orgId,
			owner_email: draftOwnerEmail.trim() || null,
			status: draftStatus,
		});
		setEditingRow(null);
	};

	if (query.isLoading) {
		return (
			<Box p="md" style={{ border: "1px solid var(--border-subtle)" }}>
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Loading compliance matrix...</Trans>
					</Text>
				</Group>
			</Box>
		);
	}

	if (query.isError) {
		return (
			<Alert color="red">
				<Text size="sm">
					<Trans>
						Could not load compliance records for this organisation.
					</Trans>
				</Text>
			</Alert>
		);
	}

	const statusOptions: { value: ComplianceStatus; label: string }[] = [
		{ label: t`Active`, value: "active" },
		{ label: t`In review`, value: "in_review" },
		{ label: t`Expiring`, value: "expiring" },
		{ label: t`Expired`, value: "expired" },
		{ label: t`Not started`, value: "not_started" },
		{ label: t`Waived`, value: "waived" },
	];

	const documentOptions = availableDocuments.map((doc) => ({
		label: doc.status ? `${doc.title} (${doc.status})` : doc.title,
		value: doc.id,
	}));

	return (
		<Box
			p="md"
			data-testid="org-compliance-section"
			style={{ border: "1px solid var(--border-subtle)" }}
		>
			<Stack gap="md">
				<Group justify="space-between" align="flex-start" gap="sm">
					<Group gap="xs" align="center">
						<ShieldCheck size={20} weight="light" />
						<Stack gap={0}>
							<Title order={4}>
								<Trans>Compliance &amp; trust</Trans>
							</Title>
							<Text size="xs" c="dimmed">
								<Trans>
									DPA, GIBIT, DPIA, AI Act, security, and data residency
									posture.
								</Trans>
							</Text>
						</Stack>
					</Group>
					<Badge color="green" size="xs" variant="outline">
						<Trans>
							{activeCount} of {matrixRows.length} active
						</Trans>
					</Badge>
				</Group>

				<StaffDataView
					objectKey="org_compliance"
					urlNamespace="org_compliance"
					rows={matrixRows}
					columns={
						canEdit
							? complianceColumns
							: complianceColumns.filter((column) => column.id !== "actions")
					}
					getRowId={(row) => row.spec.key}
					enableRemoteViews={false}
					enableCsvExport
					searchPlaceholder={t`Search frameworks, documents, owners...`}
					emptyTitle={t`No compliance records`}
					emptyDescription={t`Compliance frameworks for this organisation will appear here.`}
				/>
			</Stack>

			<Modal
				opened={Boolean(editingRow)}
				onClose={() => setEditingRow(null)}
				title={
					editingRow
						? t`Update ${editingRow.spec.label} compliance`
						: t`Update compliance`
				}
			>
				<Stack gap="md">
					{editingRow && (
						<Text size="xs" c="dimmed">
							{editingRow.spec.description}
						</Text>
					)}
					<Select
						label={t`Status`}
						data={statusOptions}
						size="sm"
						value={draftStatus}
						onChange={(val) => {
							if (
								val === "active" ||
								val === "in_review" ||
								val === "expiring" ||
								val === "expired" ||
								val === "not_started" ||
								val === "waived"
							) {
								setDraftStatus(val);
							}
						}}
					/>
					<TextInput
						label={t`Owner email`}
						placeholder="privacy@organisation.nl"
						size="sm"
						value={draftOwnerEmail}
						onChange={(e) => setDraftOwnerEmail(e.currentTarget.value)}
					/>
					<Group grow gap="sm">
						<TextInput
							label={t`Effective date`}
							type="date"
							size="sm"
							value={draftEffectiveAt}
							onChange={(e) => setDraftEffectiveAt(e.currentTarget.value)}
						/>
						<TextInput
							label={t`Expiry date`}
							type="date"
							size="sm"
							value={draftExpiresAt}
							onChange={(e) => setDraftExpiresAt(e.currentTarget.value)}
						/>
					</Group>
					{documentOptions.length > 0 ? (
						<Select
							label={t`Organisation document`}
							placeholder={t`Select an organisation document`}
							clearable
							searchable
							size="sm"
							data={documentOptions}
							value={draftDocumentId}
							onChange={setDraftDocumentId}
						/>
					) : (
						<TextInput
							label={t`Organisation document ID (optional)`}
							placeholder={t`UUID of organisation document`}
							size="sm"
							value={draftDocumentId ?? ""}
							onChange={(e) =>
								setDraftDocumentId(e.currentTarget.value || null)
							}
						/>
					)}
					<TextInput
						label={t`Document URL (optional)`}
						placeholder="https://..."
						size="sm"
						value={draftExternalUrl}
						onChange={(e) => setDraftExternalUrl(e.currentTarget.value)}
					/>
					<Textarea
						label={t`Notes`}
						placeholder={t`Review notes, DPA addendum version, or renewal reminders`}
						size="sm"
						minRows={2}
						value={draftNotes}
						onChange={(e) => setDraftNotes(e.currentTarget.value)}
					/>
					<Group gap="sm">
						<Button
							size="sm"
							variant="filled"
							loading={upsertMutation.isPending}
							onClick={() => void handleSave()}
						>
							<Trans>Save compliance record</Trans>
						</Button>
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							onClick={() => setEditingRow(null)}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</Box>
	);
}
