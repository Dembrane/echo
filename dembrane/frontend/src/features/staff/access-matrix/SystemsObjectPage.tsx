import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { PencilSimple, Plus, Warning } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SplitDrawer, StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	DateCell,
	EmailCell,
	EmptyCell,
	type SavedViewPreset,
	SelectCell,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import {
	type CompanySystemCategory,
	type CompanySystemCriticality,
	type CompanySystemRow,
	type CompanySystemStatus,
	describeAccessMutationError,
	useCompanySystems,
	useCreateCompanySystem,
	useUpdateCompanySystem,
} from "./api";

export interface SystemsObjectPageProps {
	readonly embedded?: boolean;
}

const CATEGORY_OPTIONS: SelectOption[] = [
	{ color: "primary", label: "Product", value: "product" },
	{ color: "primary", label: "Engineering", value: "engineering" },
	{ color: "green", label: "Communication", value: "communication" },
	{ color: "limeYellow", label: "Finance", value: "finance" },
	{ color: "primary", label: "Sales & CRM", value: "sales_crm" },
	{ color: "red", label: "Security & ISMS", value: "security_isms" },
	{ color: "gray", label: "Analytics", value: "analytics" },
	{ color: "gray", label: "Infrastructure", value: "infrastructure" },
];

const CRITICALITY_OPTIONS: SelectOption[] = [
	{ color: "red", label: "Critical", value: "critical" },
	{ color: "limeYellow", label: "High", value: "high" },
	{ color: "gray", label: "Standard", value: "standard" },
];

const STATUS_OPTIONS: SelectOption[] = [
	{ color: "green", label: "Verified", value: "verified" },
	{ color: "gray", label: "Draft", value: "draft" },
	{ color: "red", label: "Review due", value: "review_due" },
];

function slugifyName(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

export function SystemsObjectPage({
	embedded = false,
}: SystemsObjectPageProps) {
	const systemsQuery = useCompanySystems();
	const canEdit = useStaffPermissions().write("staff:grant", "staff:audit");
	const [drawerOpen, setDrawerOpen] = useState(false);
	const [editingSystem, setEditingSystem] = useState<CompanySystemRow | null>(
		null,
	);

	const rows = systemsQuery.data ?? [];

	const openCreateDrawer = useCallback(() => {
		setEditingSystem(null);
		setDrawerOpen(true);
	}, []);

	const openEditDrawer = useCallback((row: CompanySystemRow) => {
		setEditingSystem(row);
		setDrawerOpen(true);
	}, []);

	const closeDrawer = useCallback(() => {
		setDrawerOpen(false);
		setEditingSystem(null);
	}, []);

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [{ field: "owner_email", operator: "is_empty" }],
				id: "missing_owner",
				name: t`Missing owner`,
			},
			{
				filters: [{ field: "criticality", operator: "eq", value: "critical" }],
				id: "critical",
				name: t`Critical`,
			},
			{
				filters: [{ field: "status", operator: "eq", value: "review_due" }],
				id: "needs_review",
				name: t`Needs review`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<CompanySystemRow>[]>(
		() => [
			{
				accessor: (row) => row.name,
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`System`,
				minWidth: 160,
				render: (row) => (
					<Text size="sm" truncate>
						{row.name}
					</Text>
				),
				width: 200,
			},
			{
				accessor: (row) => row.category,
				groupable: true,
				id: "category",
				kind: "select",
				label: t`Category`,
				options: CATEGORY_OPTIONS,
				render: (row) => (
					<SelectCell value={row.category} options={CATEGORY_OPTIONS} />
				),
				width: 150,
			},
			{
				accessor: (row) => row.criticality,
				groupable: true,
				id: "criticality",
				kind: "select",
				label: t`Criticality`,
				options: CRITICALITY_OPTIONS,
				render: (row) => (
					<SelectCell value={row.criticality} options={CRITICALITY_OPTIONS} />
				),
				width: 120,
			},
			{
				accessor: (row) => row.owner_email,
				id: "owner_email",
				kind: "email",
				label: t`Owner`,
				render: (row) => <EmailCell value={row.owner_email} />,
				width: 210,
			},
			{
				accessor: (row) => row.approver_email,
				id: "approver_email",
				kind: "email",
				label: t`Approver`,
				render: (row) => <EmailCell value={row.approver_email} />,
				width: 210,
			},
			{
				accessor: (row) => row.read_levels,
				id: "read_levels",
				kind: "text",
				label: t`Read levels`,
				render: (row) =>
					row.read_levels ? (
						<Text size="sm" truncate>
							{row.read_levels}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 150,
			},
			{
				accessor: (row) => row.write_levels,
				id: "write_levels",
				kind: "text",
				label: t`Write levels`,
				render: (row) =>
					row.write_levels ? (
						<Text size="sm" truncate>
							{row.write_levels}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 160,
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: STATUS_OPTIONS,
				render: (row) => (
					<SelectCell value={row.status} options={STATUS_OPTIONS} />
				),
				width: 120,
			},
			{
				accessor: (row) => row.last_reviewed_at,
				id: "last_reviewed_at",
				kind: "date",
				label: t`Last reviewed`,
				render: (row) => <DateCell value={row.last_reviewed_at} />,
				width: 140,
			},
			{
				accessor: (row) => row.id,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				render: (row) => (
					<Button
						size="compact-xs"
						variant="default"
						leftSection={<PencilSimple size={16} weight="light" />}
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						onClick={(event) => {
							event.stopPropagation();
							openEditDrawer(row);
						}}
					>
						<Trans>Edit</Trans>
					</Button>
				),
				sortable: false,
				width: 100,
			},
		],
		[openEditDrawer],
	);

	const addButton = canEdit && (
		<Button
			size="sm"
			variant="filled"
			leftSection={<Plus size={16} weight="light" />}
			onClick={openCreateDrawer}
			data-testid="add-system-btn"
		>
			<Trans>Add system</Trans>
		</Button>
	);

	return (
		<Stack gap="lg" data-testid="systems-object-page">
			{!embedded ? (
				<StaffPageHeader
					title={t`Systems`}
					description={t`Company software stack, designated owners, access approvers, and review status.`}
					primaryAction={addButton}
				/>
			) : null}

			{systemsQuery.isError ? (
				<Alert
					color="red"
					variant="outline"
					icon={<Warning size={16} weight="light" />}
				>
					<Trans>Could not load company systems.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="company_system"
				urlNamespace={embedded ? "company_systems" : undefined}
				rows={rows}
				columns={
					canEdit
						? columns
						: columns.filter((column) => column.id !== "actions")
				}
				getRowId={(row) => row.id}
				presets={presets}
				enableCsvExport
				csvFilename="company-systems"
				enableRemoteViews
				enableCustomFields
				isLoading={systemsQuery.isLoading}
				onRowClick={canEdit ? openEditDrawer : undefined}
				primaryAction={embedded ? addButton : undefined}
				searchPlaceholder={t`Search systems by name, owner, approver, or category`}
				emptyTitle={t`No systems recorded`}
				emptyDescription={t`Add software systems in dembrane's stack to track owners and quarterly access reviews.`}
			/>

			<SystemEditorDrawer
				opened={canEdit && drawerOpen}
				system={editingSystem}
				onClose={closeDrawer}
			/>
		</Stack>
	);
}

function SystemEditorDrawer({
	opened,
	system,
	onClose,
}: {
	readonly opened: boolean;
	readonly system: CompanySystemRow | null;
	readonly onClose: () => void;
}) {
	const createMutation = useCreateCompanySystem();
	const updateMutation = useUpdateCompanySystem();

	const [name, setName] = useState("");
	const [slug, setSlug] = useState("");
	const [slugTouched, setSlugTouched] = useState(false);
	const [category, setCategory] = useState<CompanySystemCategory>("product");
	const [criticality, setCriticality] =
		useState<CompanySystemCriticality>("standard");
	const [ownerEmail, setOwnerEmail] = useState("");
	const [approverEmail, setApproverEmail] = useState("");
	const [readLevels, setReadLevels] = useState("Read");
	const [writeLevels, setWriteLevels] = useState("Admin / Write");
	const [status, setStatus] = useState<CompanySystemStatus>("draft");
	const [lastReviewedDate, setLastReviewedDate] = useState("");
	const [notes, setNotes] = useState("");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	useEffect(() => {
		if (!opened) return;
		if (system) {
			setName(system.name);
			setSlug(system.slug);
			setSlugTouched(true);
			setCategory(system.category);
			setCriticality(system.criticality);
			setOwnerEmail(system.owner_email ?? "");
			setApproverEmail(system.approver_email ?? "");
			setReadLevels(system.read_levels);
			setWriteLevels(system.write_levels);
			setStatus(system.status);
			setLastReviewedDate(
				system.last_reviewed_at ? system.last_reviewed_at.slice(0, 10) : "",
			);
			setNotes(system.notes ?? "");
		} else {
			setName("");
			setSlug("");
			setSlugTouched(false);
			setCategory("product");
			setCriticality("standard");
			setOwnerEmail("");
			setApproverEmail("");
			setReadLevels("Read");
			setWriteLevels("Admin / Write");
			setStatus("draft");
			setLastReviewedDate("");
			setNotes("");
		}
		setErrorMsg(null);
	}, [opened, system]);

	const isSaving = createMutation.isPending || updateMutation.isPending;

	const handleSubmit = async () => {
		setErrorMsg(null);
		const trimmedName = name.trim();
		if (!trimmedName) {
			setErrorMsg(t`Enter a system name.`);
			return;
		}
		const payload = {
			approver_email: approverEmail.trim() || null,
			category,
			criticality,
			last_reviewed_at: lastReviewedDate.trim()
				? new Date(`${lastReviewedDate.trim()}T12:00:00Z`).toISOString()
				: null,
			name: trimmedName,
			notes: notes.trim() || null,
			owner_email: ownerEmail.trim() || null,
			read_levels: readLevels.trim() || "Read",
			slug: slug.trim() || slugifyName(trimmedName) || undefined,
			status,
			write_levels: writeLevels.trim() || "Admin / Write",
		};
		try {
			if (system) {
				await updateMutation.mutateAsync({ data: payload, id: system.id });
			} else {
				await createMutation.mutateAsync(payload);
			}
			onClose();
		} catch (err) {
			setErrorMsg(
				describeAccessMutationError(
					err,
					t`Could not save the system record. Try again.`,
				),
			);
		}
	};

	return (
		<SplitDrawer
			opened={opened}
			onClose={onClose}
			title={system ? t`Edit system` : t`Add system`}
			subtitle={
				system
					? system.slug
					: t`Register a tool or service in dembrane's company stack.`
			}
		>
			<Stack gap="md" data-testid="system-editor-form">
				<TextInput
					label={t`System name`}
					placeholder={t`Linear`}
					required
					value={name}
					onChange={(e) => {
						const next = e.currentTarget.value;
						setName(next);
						if (!slugTouched) {
							setSlug(slugifyName(next));
						}
					}}
				/>

				<TextInput
					label={t`Slug`}
					placeholder={t`linear`}
					value={slug}
					onChange={(e) => {
						setSlugTouched(true);
						setSlug(e.currentTarget.value);
					}}
				/>

				<Select
					label={t`Category`}
					data={CATEGORY_OPTIONS.map((opt) => ({
						label: opt.label,
						value: opt.value,
					}))}
					value={category}
					onChange={(val) => {
						if (val) setCategory(val as CompanySystemCategory);
					}}
				/>

				<Select
					label={t`Criticality`}
					data={CRITICALITY_OPTIONS.map((opt) => ({
						label: opt.label,
						value: opt.value,
					}))}
					value={criticality}
					onChange={(val) => {
						if (val) setCriticality(val as CompanySystemCriticality);
					}}
				/>

				<TextInput
					label={t`Owner email`}
					placeholder="owner@dembrane.com"
					value={ownerEmail}
					onChange={(e) => setOwnerEmail(e.currentTarget.value)}
				/>

				<TextInput
					label={t`Approver email`}
					placeholder="ciso@dembrane.com"
					value={approverEmail}
					onChange={(e) => setApproverEmail(e.currentTarget.value)}
				/>

				<TextInput
					label={t`Read levels`}
					placeholder={t`Read or viewer`}
					value={readLevels}
					onChange={(e) => setReadLevels(e.currentTarget.value)}
				/>

				<TextInput
					label={t`Write levels`}
					placeholder={t`Admin, owner, or write`}
					value={writeLevels}
					onChange={(e) => setWriteLevels(e.currentTarget.value)}
				/>

				<Select
					label={t`Status`}
					data={STATUS_OPTIONS.map((opt) => ({
						label: opt.label,
						value: opt.value,
					}))}
					value={status}
					onChange={(val) => {
						if (val) setStatus(val as CompanySystemStatus);
					}}
				/>

				<TextInput
					type="date"
					label={t`Last reviewed`}
					value={lastReviewedDate}
					onChange={(e) => setLastReviewedDate(e.currentTarget.value)}
				/>

				<Textarea
					label={t`Notes`}
					placeholder={t`SSO configuration, audit evidence source, or open ownership actions.`}
					minRows={3}
					value={notes}
					onChange={(e) => setNotes(e.currentTarget.value)}
				/>

				{errorMsg ? (
					<Alert
						color="red"
						variant="outline"
						icon={<Warning size={16} weight="light" />}
					>
						{errorMsg}
					</Alert>
				) : null}

				<Group gap="sm">
					<Button
						variant="filled"
						loading={isSaving}
						onClick={handleSubmit}
						data-testid="save-system-btn"
					>
						{system ? <Trans>Save changes</Trans> : <Trans>Add system</Trans>}
					</Button>
					<Button variant="subtle" color="gray" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</SplitDrawer>
	);
}
