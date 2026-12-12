import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Checkbox,
	Group,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	PencilSimple,
	Plus,
	Prohibit,
	Trash,
	Warning,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { SplitDrawer, StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	BooleanCell,
	DEFAULT_VIEW_STATE,
	EmailCell,
	EmptyCell,
	type FilterClause,
	type SavedViewPreset,
	SelectCell,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
	writeViewUrlState,
} from "@/features/staff/views";
import {
	type AccessEntrySource,
	type CompanySystemAccessRow,
	type CompanySystemRow,
	describeAccessMutationError,
	type EmploymentStatus,
	isOffboardingAlertRow,
	useCompanySystemAccess,
	useCompanySystems,
	useDeleteSystemAccess,
	useUpsertSystemAccess,
} from "./api";

export interface SystemAccessObjectPageProps {
	readonly embedded?: boolean;
}

const EMPLOYMENT_OPTIONS: SelectOption[] = [
	{ color: "green", label: "Active", value: "active" },
	{ color: "red", label: "Offboarded", value: "offboarded" },
	{ color: "limeYellow", label: "Contractor", value: "contractor" },
];

const SOURCE_OPTIONS: SelectOption[] = [
	{ color: "green", label: "Live sync", value: "live_sync" },
	{ color: "primary", label: "ISMS", value: "isms" },
	{ color: "gray", label: "Manual", value: "manual" },
	{ color: "red", label: "Unknown", value: "unknown" },
];

const ACCESS_LEVEL_SUGGESTIONS = [
	"Owner",
	"Admin",
	"Write",
	"Read",
	"Billing",
	"Member",
	"None",
] as const;

const OFFBOARDING_FILTERS: FilterClause[] = [
	{ field: "needs_revocation", operator: "eq", value: true },
];

export function SystemAccessObjectPage({
	embedded = false,
}: SystemAccessObjectPageProps) {
	const accessQuery = useCompanySystemAccess();
	const systemsQuery = useCompanySystems();
	const upsertMutation = useUpsertSystemAccess();
	const [, setSearchParams] = useSearchParams();

	const canEdit = useStaffPermissions().write("staff:grant", "staff:audit");
	const [drawerOpen, setDrawerOpen] = useState(false);
	const [editingEntry, setEditingEntry] =
		useState<CompanySystemAccessRow | null>(null);
	const [revokingId, setRevokingId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const rows = accessQuery.data ?? [];
	const systems = systemsQuery.data ?? [];
	const urlNamespace = embedded ? "company_system_access" : undefined;

	const systemNameById = useMemo(() => {
		const map = new Map<string, string>();
		for (const sys of systems) {
			map.set(sys.id, sys.name);
		}
		return map;
	}, [systems]);

	const offboardingAlertsCount = useMemo(
		() => rows.filter(isOffboardingAlertRow).length,
		[rows],
	);

	const openCreateDrawer = useCallback(() => {
		setEditingEntry(null);
		setDrawerOpen(true);
	}, []);

	const openEditDrawer = useCallback((row: CompanySystemAccessRow) => {
		setEditingEntry(row);
		setDrawerOpen(true);
	}, []);

	const closeDrawer = useCallback(() => {
		setDrawerOpen(false);
		setEditingEntry(null);
	}, []);

	const handleMarkRevoked = useCallback(
		async (row: CompanySystemAccessRow) => {
			setActionError(null);
			setRevokingId(row.id);
			try {
				await upsertMutation.mutateAsync({
					access_level: "None",
					approved_at: row.approved_at,
					approved_by_email: row.approved_by_email,
					can_admin: false,
					can_read: false,
					can_write: false,
					employment_status: row.employment_status,
					id: row.id,
					needs_revocation: false,
					open_question: row.open_question,
					person_email: row.person_email,
					person_name: row.person_name,
					source: row.source,
					staff_app_user_id: row.staff_app_user_id,
					system_id: row.system_id,
				});
			} catch (err) {
				setActionError(
					describeAccessMutationError(
						err,
						t`Could not mark this access record as revoked.`,
					),
				);
			} finally {
				setRevokingId(null);
			}
		},
		[upsertMutation],
	);

	const handleFilterToOffboardingAlerts = useCallback(() => {
		setSearchParams(
			(prev) =>
				writeViewUrlState(
					prev,
					{
						...DEFAULT_VIEW_STATE,
						activeViewId: "offboarding_alerts",
						filters: OFFBOARDING_FILTERS,
					},
					{
						activeViewId: "all",
						hiddenColumns: ["needs_revocation"],
					},
					urlNamespace,
				),
			{ replace: true },
		);
	}, [setSearchParams, urlNamespace]);

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				badgeCount: offboardingAlertsCount,
				filters: OFFBOARDING_FILTERS,
				id: "offboarding_alerts",
				name: t`Offboarding alerts`,
			},
			{
				filters: [{ field: "can_admin", operator: "eq", value: true }],
				id: "admin_access",
				name: t`Admin access`,
			},
			{
				filters: [{ field: "open_question", operator: "is_not_empty" }],
				id: "open_questions",
				name: t`Open questions`,
			},
			{
				filters: [
					{ field: "source", operator: "in", value: ["manual", "unknown"] },
				],
				id: "unverified_source",
				name: t`Unverified source`,
			},
		],
		[offboardingAlertsCount],
	);

	const columns = useMemo<StaffColumnDef<CompanySystemAccessRow>[]>(
		() => [
			{
				accessor: (row) => row.person_name,
				id: "person_name",
				isPrimary: true,
				kind: "text",
				label: t`Person`,
				minWidth: 150,
				render: (row) => (
					<Text size="sm" truncate>
						{row.person_name}
					</Text>
				),
				width: 170,
			},
			{
				accessor: (row) => row.person_email,
				id: "person_email",
				kind: "email",
				label: t`Email`,
				render: (row) => <EmailCell value={row.person_email} />,
				width: 210,
			},
			{
				accessor: (row) =>
					row.system_name ?? systemNameById.get(row.system_id) ?? row.system_id,
				groupable: true,
				id: "system_name",
				kind: "text",
				label: t`System`,
				render: (row) => (
					<Text size="sm" truncate>
						{row.system_name ??
							systemNameById.get(row.system_id) ??
							row.system_id}
					</Text>
				),
				width: 160,
			},
			{
				accessor: (row) => row.employment_status,
				groupable: true,
				id: "employment_status",
				kind: "select",
				label: t`Employment`,
				options: EMPLOYMENT_OPTIONS,
				render: (row) => (
					<SelectCell
						value={row.employment_status}
						options={EMPLOYMENT_OPTIONS}
					/>
				),
				width: 130,
			},
			{
				accessor: (row) => row.access_level,
				groupable: true,
				id: "access_level",
				kind: "text",
				label: t`Access level`,
				render: (row) =>
					row.access_level ? (
						<Text size="sm" truncate>
							{row.access_level}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 130,
			},
			{
				accessor: (row) => row.can_read,
				id: "can_read",
				kind: "boolean",
				label: t`Read`,
				render: (row) => <BooleanCell value={row.can_read} />,
				width: 90,
			},
			{
				accessor: (row) => row.can_write,
				id: "can_write",
				kind: "boolean",
				label: t`Write`,
				render: (row) => <BooleanCell value={row.can_write} />,
				width: 90,
			},
			{
				accessor: (row) => row.can_admin,
				id: "can_admin",
				kind: "boolean",
				label: t`Admin`,
				render: (row) => <BooleanCell value={row.can_admin} />,
				width: 90,
			},
			{
				accessor: (row) => row.source,
				groupable: true,
				id: "source",
				kind: "select",
				label: t`Source`,
				options: SOURCE_OPTIONS,
				render: (row) => (
					<SelectCell value={row.source} options={SOURCE_OPTIONS} />
				),
				width: 120,
			},
			{
				accessor: (row) => row.approved_by_email,
				id: "approved_by_email",
				kind: "email",
				label: t`Approver`,
				render: (row) => <EmailCell value={row.approved_by_email} />,
				width: 200,
			},
			{
				accessor: (row) => row.open_question,
				id: "open_question",
				kind: "text",
				label: t`Open question`,
				render: (row) =>
					row.open_question ? (
						<Text size="sm" truncate title={row.open_question}>
							{row.open_question}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 220,
			},
			{
				accessor: (row) => isOffboardingAlertRow(row),
				defaultHidden: true,
				id: "needs_revocation",
				kind: "boolean",
				label: t`Needs revocation`,
				render: (row) => <BooleanCell value={isOffboardingAlertRow(row)} />,
				width: 140,
			},
			{
				accessor: (row) => row.id,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				render: (row) => {
					const canRevoke =
						isOffboardingAlertRow(row) ||
						row.access_level.trim().toLowerCase() !== "none";
					return (
						<Group gap="xs" wrap="nowrap">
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
							{canRevoke ? (
								<Button
									size="compact-xs"
									variant="default"
									color="red"
									leftSection={<Prohibit size={16} weight="light" />}
									loading={revokingId === row.id}
									style={{ flexShrink: 0, whiteSpace: "nowrap" }}
									onClick={(event) => {
										event.stopPropagation();
										void handleMarkRevoked(row);
									}}
								>
									<Trans>Mark revoked</Trans>
								</Button>
							) : null}
						</Group>
					);
				},
				sortable: false,
				width: 210,
			},
		],
		[systemNameById, openEditDrawer, revokingId, handleMarkRevoked],
	);

	const addButton = canEdit && (
		<Button
			size="sm"
			variant="filled"
			leftSection={<Plus size={16} weight="light" />}
			onClick={openCreateDrawer}
			data-testid="add-system-access-btn"
		>
			<Trans>Add access</Trans>
		</Button>
	);

	return (
		<Stack gap="lg" data-testid="system-access-object-page">
			{!embedded ? (
				<StaffPageHeader
					title={t`System access`}
					description={t`Per-person access ledger across dembrane's company stack, with offboarding alerts and approval provenance.`}
					primaryAction={addButton}
				/>
			) : null}

			{offboardingAlertsCount > 0 ? (
				<Alert
					color="red"
					variant="outline"
					icon={<Warning size={16} weight="light" />}
					data-testid="offboarding-alerts-strip"
				>
					<Group justify="space-between" align="center" gap="sm" wrap="wrap">
						<Text size="sm">
							<b>
								<Trans>
									{offboardingAlertsCount} offboarding access{" "}
									{offboardingAlertsCount === 1 ? "alert" : "alerts"}:
								</Trans>
							</b>{" "}
							<Trans>
								offboarded team members or contractors still hold active system
								access that must be revoked.
							</Trans>
						</Text>
						<Button
							size="xs"
							variant="default"
							color="red"
							onClick={handleFilterToOffboardingAlerts}
							data-testid="filter-offboarding-alerts-btn"
						>
							<Trans>Show offboarding alerts</Trans>
						</Button>
					</Group>
				</Alert>
			) : null}

			{accessQuery.isError ? (
				<Alert
					color="red"
					variant="outline"
					icon={<Warning size={16} weight="light" />}
				>
					<Trans>Could not load company system access records.</Trans>
				</Alert>
			) : null}

			{actionError ? (
				<Alert
					color="red"
					variant="outline"
					icon={<Warning size={16} weight="light" />}
				>
					{actionError}
				</Alert>
			) : null}

			<StaffDataView
				objectKey="company_system_access"
				urlNamespace={urlNamespace}
				rows={rows}
				columns={
					canEdit
						? columns
						: columns.filter((column) => column.id !== "actions")
				}
				getRowId={(row) => row.id}
				presets={presets}
				enableCsvExport
				csvFilename="company-system-access"
				enableRemoteViews
				enableCustomFields
				isLoading={accessQuery.isLoading}
				onRowClick={canEdit ? openEditDrawer : undefined}
				primaryAction={embedded ? addButton : undefined}
				searchPlaceholder={t`Search by person, email, system, access level, or open question`}
				emptyTitle={t`No system access entries`}
				emptyDescription={t`Record who holds access to each company system to surface offboarding alerts and prepare quarterly reviews.`}
			/>

			<SystemAccessEditorDrawer
				opened={canEdit && drawerOpen}
				entry={editingEntry}
				systems={systems}
				onClose={closeDrawer}
			/>
		</Stack>
	);
}

function SystemAccessEditorDrawer({
	opened,
	entry,
	systems,
	onClose,
}: {
	readonly opened: boolean;
	readonly entry: CompanySystemAccessRow | null;
	readonly systems: readonly CompanySystemRow[];
	readonly onClose: () => void;
}) {
	const upsertMutation = useUpsertSystemAccess();
	const deleteMutation = useDeleteSystemAccess();

	const [systemId, setSystemId] = useState<string | null>(null);
	const [personName, setPersonName] = useState("");
	const [personEmail, setPersonEmail] = useState("");
	const [employmentStatus, setEmploymentStatus] =
		useState<EmploymentStatus>("active");
	const [accessLevel, setAccessLevel] = useState("Read");
	const [canRead, setCanRead] = useState(true);
	const [canWrite, setCanWrite] = useState(false);
	const [canAdmin, setCanAdmin] = useState(false);
	const [source, setSource] = useState<AccessEntrySource>("manual");
	const [approvedByEmail, setApprovedByEmail] = useState("");
	const [openQuestion, setOpenQuestion] = useState("");
	const [needsRevocation, setNeedsRevocation] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	useEffect(() => {
		if (!opened) return;
		if (entry) {
			setSystemId(entry.system_id);
			setPersonName(entry.person_name);
			setPersonEmail(entry.person_email);
			setEmploymentStatus(entry.employment_status);
			setAccessLevel(entry.access_level);
			setCanRead(entry.can_read);
			setCanWrite(entry.can_write);
			setCanAdmin(entry.can_admin);
			setSource(entry.source);
			setApprovedByEmail(entry.approved_by_email ?? "");
			setOpenQuestion(entry.open_question ?? "");
			setNeedsRevocation(entry.needs_revocation);
		} else {
			setSystemId(systems[0]?.id ?? null);
			setPersonName("");
			setPersonEmail("");
			setEmploymentStatus("active");
			setAccessLevel("Read");
			setCanRead(true);
			setCanWrite(false);
			setCanAdmin(false);
			setSource("manual");
			setApprovedByEmail("");
			setOpenQuestion("");
			setNeedsRevocation(false);
		}
		setErrorMsg(null);
	}, [opened, entry, systems]);

	const systemOptions = useMemo(
		() => systems.map((sys) => ({ label: sys.name, value: sys.id })),
		[systems],
	);

	const isBusy = upsertMutation.isPending || deleteMutation.isPending;

	const handleSubmit = async () => {
		setErrorMsg(null);
		if (!systemId) {
			setErrorMsg(t`Select a system.`);
			return;
		}
		if (!personName.trim() || !personEmail.trim()) {
			setErrorMsg(t`Enter both person name and email.`);
			return;
		}
		if (!accessLevel.trim()) {
			setErrorMsg(
				t`Enter an access level such as Read, Write, Admin, or None.`,
			);
			return;
		}

		try {
			await upsertMutation.mutateAsync({
				access_level: accessLevel.trim(),
				approved_by_email: approvedByEmail.trim() || null,
				can_admin: canAdmin,
				can_read: canRead,
				can_write: canWrite,
				employment_status: employmentStatus,
				...(entry ? { id: entry.id } : {}),
				needs_revocation: needsRevocation,
				open_question: openQuestion.trim() || null,
				person_email: personEmail.trim(),
				person_name: personName.trim(),
				source,
				system_id: systemId,
			});
			onClose();
		} catch (err) {
			setErrorMsg(
				describeAccessMutationError(
					err,
					t`Could not save this system access record. Try again.`,
				),
			);
		}
	};

	const handleDelete = async () => {
		if (!entry) return;
		setErrorMsg(null);
		try {
			await deleteMutation.mutateAsync(entry.id);
			onClose();
		} catch (err) {
			setErrorMsg(
				describeAccessMutationError(
					err,
					t`Could not delete this system access record.`,
				),
			);
		}
	};

	return (
		<SplitDrawer
			opened={opened}
			onClose={onClose}
			title={entry ? t`Edit system access` : t`Add system access`}
			subtitle={
				entry
					? `${entry.person_name} · ${entry.person_email}`
					: t`Record one person's concrete access level in a company system.`
			}
		>
			<Stack gap="md" data-testid="system-access-editor-form">
				<Select
					label={t`System`}
					placeholder={t`Select system`}
					required
					searchable
					data={systemOptions}
					value={systemId}
					onChange={setSystemId}
				/>

				<TextInput
					label={t`Person name`}
					placeholder={t`Noor Vermeer`}
					required
					value={personName}
					onChange={(e) => setPersonName(e.currentTarget.value)}
				/>

				<TextInput
					label={t`Person email`}
					placeholder="noor@dembrane.com"
					required
					value={personEmail}
					onChange={(e) => setPersonEmail(e.currentTarget.value)}
				/>

				<Select
					label={t`Employment status`}
					data={EMPLOYMENT_OPTIONS.map((opt) => ({
						label: opt.label,
						value: opt.value,
					}))}
					value={employmentStatus}
					onChange={(val) => {
						if (val) setEmploymentStatus(val as EmploymentStatus);
					}}
				/>

				<TextInput
					label={t`Access level`}
					description={t`Common levels: ${ACCESS_LEVEL_SUGGESTIONS.join(", ")}.`}
					placeholder="Admin"
					required
					value={accessLevel}
					onChange={(e) => setAccessLevel(e.currentTarget.value)}
				/>

				<Group gap="md" wrap="wrap">
					<Checkbox
						label={t`Read`}
						checked={canRead}
						onChange={(e) => setCanRead(e.currentTarget.checked)}
					/>
					<Checkbox
						label={t`Write`}
						checked={canWrite}
						onChange={(e) => setCanWrite(e.currentTarget.checked)}
					/>
					<Checkbox
						label={t`Admin`}
						checked={canAdmin}
						onChange={(e) => setCanAdmin(e.currentTarget.checked)}
					/>
				</Group>

				<Select
					label={t`Source`}
					data={SOURCE_OPTIONS.map((opt) => ({
						label: opt.label,
						value: opt.value,
					}))}
					value={source}
					onChange={(val) => {
						if (val) setSource(val as AccessEntrySource);
					}}
				/>

				<TextInput
					label={t`Approver email`}
					placeholder="ciso@dembrane.com"
					value={approvedByEmail}
					onChange={(e) => setApprovedByEmail(e.currentTarget.value)}
				/>

				<Textarea
					label={t`Open question`}
					placeholder={t`Confirm whether admin scope is still required after migration.`}
					minRows={2}
					value={openQuestion}
					onChange={(e) => setOpenQuestion(e.currentTarget.value)}
				/>

				<Checkbox
					label={t`Flag for revocation (offboarding alert)`}
					checked={needsRevocation}
					onChange={(e) => setNeedsRevocation(e.currentTarget.checked)}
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
						loading={upsertMutation.isPending}
						disabled={isBusy}
						onClick={handleSubmit}
						data-testid="save-system-access-btn"
					>
						{entry ? <Trans>Save changes</Trans> : <Trans>Add access</Trans>}
					</Button>
					<Button variant="subtle" color="gray" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
					{entry ? (
						<Button
							variant="default"
							color="red"
							leftSection={<Trash size={16} weight="light" />}
							loading={deleteMutation.isPending}
							disabled={isBusy}
							onClick={handleDelete}
							data-testid="delete-system-access-btn"
						>
							<Trans>Delete</Trans>
						</Button>
					) : null}
				</Group>
			</Stack>
		</SplitDrawer>
	);
}
