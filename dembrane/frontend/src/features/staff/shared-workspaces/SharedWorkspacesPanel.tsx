import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Button,
	Checkbox,
	Group,
	Modal,
	Select,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { ArrowSquareOut, Plus, Sparkle } from "@phosphor-icons/react";
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { SplitDrawer, StaffPageHeader } from "@/features/staff/shell";
import {
	type QuickFilterDef,
	type SavedViewPreset,
	SelectPill,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	type SharedWorkspaceRow,
	useJoinSharedWorkspaceAsStaff,
	useProvisionSharedWorkspace,
	useSharedWorkspaces,
} from "./api";
import { OrgDataRoomSection } from "./OrgDataRoomSection";

const NO_SHRINK: CSSProperties = { flexShrink: 0, whiteSpace: "nowrap" };

function formatShortDate(iso: string | null): string {
	if (!iso) return t`Never`;
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(d);
}

export function SharedWorkspacesPanel() {
	const navigate = useI18nNavigate();
	const [searchParams, setSearchParams] = useSearchParams();
	const query = useSharedWorkspaces(true);
	const provisionMutation = useProvisionSharedWorkspace();
	const joinStaffMutation = useJoinSharedWorkspaceAsStaff();

	const rows = query.data?.items ?? [];
	const summary = query.data?.summary ?? {
		client_observers: 0,
		provisioned_workspaces: 0,
		shared_conversations: 0,
		shared_projects: 0,
		total_data_room_views: 0,
	};

	const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
	const [joiningOrgId, setJoiningOrgId] = useState<string | null>(null);
	const [provisionModalOpen, setProvisionModalOpen] = useState(
		() => searchParams.get("new") === "1",
	);
	const [provisionOrgId, setProvisionOrgId] = useState<string | null>(null);
	const [provisionName, setProvisionName] = useState("");
	const [autoInviteOrgAdmins, setAutoInviteOrgAdmins] = useState(true);

	const openProvisionModalForOrg = useCallback((orgId?: string) => {
		setProvisionOrgId(orgId ?? null);
		setProvisionName("");
		setAutoInviteOrgAdmins(true);
		setProvisionModalOpen(true);
	}, []);

	useEffect(() => {
		if (searchParams.get("new") !== "1") return;
		openProvisionModalForOrg();
		const next = new URLSearchParams(searchParams);
		next.delete("new");
		setSearchParams(next, { replace: true });
	}, [openProvisionModalForOrg, searchParams, setSearchParams]);

	const handleOpenWorkspace = useCallback(
		async (orgId: string, workspaceId: string) => {
			setJoiningOrgId(orgId);
			try {
				const joined = await joinStaffMutation.mutateAsync({ orgId });
				const targetWorkspaceId = joined.workspace_id ?? workspaceId;
				navigate(`/w/${targetWorkspaceId}`);
			} catch (err) {
				toast.error(
					err instanceof Error
						? err.message
						: t`Could not open shared workspace.`,
				);
			} finally {
				setJoiningOrgId(null);
			}
		},
		[joinStaffMutation, navigate],
	);

	const statItems = useMemo<StatStripItem[]>(
		() => [
			{
				id: "provisioned",
				label: t`Provisioned shared workspaces`,
				tone: "primary",
				value: summary.provisioned_workspaces.toLocaleString(),
			},
			{
				id: "projects",
				label: t`Shared projects & demos`,
				value: summary.shared_projects.toLocaleString(),
			},
			{
				id: "conversations",
				label: t`Shared call transcripts`,
				value: summary.shared_conversations.toLocaleString(),
			},
			{
				id: "observers",
				label: t`Client observers`,
				value: summary.client_observers.toLocaleString(),
			},
			{
				id: "views",
				label: t`Total data room views`,
				tone: summary.total_data_room_views > 0 ? "positive" : "default",
				value: summary.total_data_room_views.toLocaleString(),
			},
		],
		[summary],
	);

	const presets = useMemo<readonly SavedViewPreset[]>(() => {
		const provisionedCount = rows.filter((r) => r.provisioned).length;
		const withViewsCount = rows.filter((r) => r.total_views > 0).length;
		const unprovisionedCount = rows.filter((r) => !r.provisioned).length;

		return [
			{
				badgeCount: provisionedCount,
				filters: [{ field: "provisioned", operator: "eq", value: true }],
				id: "provisioned",
				name: t`Provisioned`,
				sorts: [{ direction: "desc", field: "total_views" }],
			},
			{
				badgeCount: withViewsCount,
				filters: [{ field: "total_views", operator: "gt", value: 0 }],
				id: "recent-views",
				name: t`With recent client views`,
				sorts: [{ direction: "desc", field: "last_viewed_at" }],
			},
			{
				badgeCount: unprovisionedCount,
				filters: [{ field: "provisioned", operator: "eq", value: false }],
				id: "unprovisioned",
				name: t`Unprovisioned orgs`,
				sorts: [{ direction: "asc", field: "org_name" }],
			},
			{
				badgeCount: rows.length,
				id: "all",
				name: t`All`,
			},
		];
	}, [rows]);

	const columns = useMemo<readonly StaffColumnDef<SharedWorkspaceRow>[]>(
		() => [
			{
				accessor: (r) => r.org_name,
				aggregation: { kind: "count" },
				id: "org_name",
				isPrimary: true,
				kind: "text",
				label: t`Organisation`,
			},
			{
				accessor: (r) => r.workspace_name ?? "",
				id: "workspace_name",
				kind: "text",
				label: t`Workspace`,
			},
			{
				accessor: (r) => r.provisioned,
				groupable: true,
				id: "provisioned",
				kind: "boolean",
				label: t`Status`,
				render: (r) => (
					<SelectPill
						color={r.provisioned ? "green" : "gray"}
						label={r.provisioned ? t`Provisioned` : t`Unprovisioned`}
					/>
				),
			},
			{
				accessor: (r) => r.project_count,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				id: "project_count",
				kind: "number",
				label: t`Projects`,
			},
			{
				accessor: (r) => r.conversation_count,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				id: "conversation_count",
				kind: "number",
				label: t`Call transcripts`,
			},
			{
				accessor: (r) => r.observer_count,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				id: "observer_count",
				kind: "number",
				label: t`Observers`,
			},
			{
				accessor: (r) => r.total_views,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				id: "total_views",
				kind: "number",
				label: t`Data room views`,
			},
			{
				accessor: (r) => r.last_viewed_at,
				id: "last_viewed_at",
				kind: "date",
				label: t`Last viewed`,
				render: (r) => (
					<Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
						{formatShortDate(r.last_viewed_at)}
					</Text>
				),
			},
			{
				accessor: (r) => r.last_viewed_by_email ?? "",
				id: "last_viewed_by_email",
				kind: "email",
				label: t`Last viewer`,
			},
			{
				accessor: (r) => r.workspace_id ?? "",
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 252,
				render: (r) => (
					<Group gap="sm" wrap="nowrap" style={NO_SHRINK}>
						{r.provisioned && r.workspace_id ? (
							<>
								<Button
									size="xs"
									style={NO_SHRINK}
									loading={joiningOrgId === r.org_id}
									leftSection={<ArrowSquareOut size={16} weight="light" />}
									onClick={() => {
										if (r.workspace_id) {
											void handleOpenWorkspace(r.org_id, r.workspace_id);
										}
									}}
								>
									<Trans>Open workspace</Trans>
								</Button>
								<Anchor
									component={I18nLink}
									to={`/staff/accounts/new-demo?org_id=${encodeURIComponent(r.org_id)}`}
									size="xs"
									c="primary"
									style={NO_SHRINK}
								>
									<Trans>New demo</Trans>
								</Anchor>
							</>
						) : (
							<Button
								size="xs"
								variant="subtle"
								style={NO_SHRINK}
								leftSection={<Sparkle size={16} weight="light" />}
								onClick={() => openProvisionModalForOrg(r.org_id)}
							>
								<Trans>Provision</Trans>
							</Button>
						)}
					</Group>
				),
				resizable: false,
				sortable: false,
				width: 252,
			},
		],
		[handleOpenWorkspace, joiningOrgId, openProvisionModalForOrg],
	);

	const quickFilters = useMemo<readonly QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{ field: "last_viewed_at", operator: "in_last_days", value: 30 },
				],
				id: "viewed-30d",
				label: t`Viewed in 30 days`,
			},
			{
				clauses: [{ field: "last_viewed_at", operator: "is_empty" }],
				id: "never-viewed",
				label: t`Never viewed`,
			},
			{
				clauses: [{ field: "observer_count", operator: "gt", value: 0 }],
				id: "has-observers",
				label: t`Has observers`,
			},
		],
		[],
	);

	const selectedIndex = useMemo(
		() => rows.findIndex((r) => r.org_id === selectedOrgId),
		[rows, selectedOrgId],
	);
	const selectedRow = selectedIndex >= 0 ? rows[selectedIndex] : null;

	const orgSelectOptions = useMemo(
		() =>
			rows.map((r) => ({
				label: r.provisioned
					? t`${r.org_name} (provisioned)`
					: t`${r.org_name} (unprovisioned)`,
				value: r.org_id,
			})),
		[rows],
	);

	const handleProvisionSubmit = async () => {
		if (!provisionOrgId) return;
		await provisionMutation.mutateAsync({
			auto_invite_org_admins: autoInviteOrgAdmins,
			name: provisionName.trim() || undefined,
			orgId: provisionOrgId,
		});
		const createdFor = provisionOrgId;
		setProvisionModalOpen(false);
		setProvisionOrgId(null);
		setProvisionName("");
		setSelectedOrgId(createdFor);
	};

	const getRowId = useCallback((row: SharedWorkspaceRow) => row.org_id, []);

	return (
		<Stack gap="lg" data-testid="shared-workspaces-panel">
			<StaffPageHeader
				title={t`Shared workspaces`}
				description={t`Shared client workspaces, demos, call transcripts, and curated sales data rooms.`}
			/>

			<StatStrip items={statItems} ariaLabel={t`Shared workspace metrics`} />

			{query.isError ? (
				<Alert color="red">
					<Text size="sm">
						<Trans>Could not load shared workspaces.</Trans>
					</Text>
				</Alert>
			) : (
				<StaffDataView
					objectKey="shared_workspace"
					rows={rows}
					columns={columns}
					getRowId={getRowId}
					presets={presets}
					quickFilters={quickFilters}
					primaryAction={
						<Button
							size="xs"
							variant="filled"
							leftSection={<Plus size={16} weight="light" />}
							onClick={() => openProvisionModalForOrg()}
						>
							<Trans>Provision shared workspace</Trans>
						</Button>
					}
					onCreateRow={() => openProvisionModalForOrg()}
					createRowLabel={t`Provision shared workspace`}
					isLoading={query.isLoading}
					searchPlaceholder={t`Search organisations or workspace names...`}
					csvFilename="shared-workspaces.csv"
					emptyTitle={t`No shared workspaces yet`}
					emptyDescription={t`Provision a shared workspace to host client demos and sales data rooms.`}
					onOpenPeek={(row) => setSelectedOrgId(row.org_id)}
				/>
			)}

			<SplitDrawer
				opened={Boolean(selectedRow)}
				onClose={() => setSelectedOrgId(null)}
				size="xl"
				title={selectedRow?.org_name ?? t`Shared workspace`}
				subtitle={
					selectedRow?.workspace_name ?? t`Shared workspace and sales data room`
				}
				hasPrevious={selectedIndex > 0}
				hasNext={selectedIndex >= 0 && selectedIndex < rows.length - 1}
				onPrevious={() => {
					if (selectedIndex > 0) {
						setSelectedOrgId(rows[selectedIndex - 1].org_id);
					}
				}}
				onNext={() => {
					if (selectedIndex >= 0 && selectedIndex < rows.length - 1) {
						setSelectedOrgId(rows[selectedIndex + 1].org_id);
					}
				}}
			>
				{selectedRow && (
					<OrgDataRoomSection
						orgId={selectedRow.org_id}
						orgName={selectedRow.org_name}
					/>
				)}
			</SplitDrawer>

			<Modal
				opened={provisionModalOpen}
				onClose={() => setProvisionModalOpen(false)}
				title={t`Provision shared workspace`}
			>
				<Stack gap="md">
					<Text size="xs" c="dimmed">
						<Trans>
							Creates a dembrane x Client workspace that staff can open directly
							and share with client observers.
						</Trans>
					</Text>
					<Select
						label={t`Organisation`}
						placeholder={t`Select an organisation`}
						searchable
						required
						size="sm"
						data={orgSelectOptions}
						value={provisionOrgId}
						onChange={setProvisionOrgId}
					/>
					<TextInput
						label={t`Workspace name (optional)`}
						placeholder={t`Defaults to dembrane x Organisation`}
						size="sm"
						value={provisionName}
						onChange={(e) => setProvisionName(e.currentTarget.value)}
					/>
					<Checkbox
						label={t`Automatically invite organisation admins as client observers`}
						size="sm"
						checked={autoInviteOrgAdmins}
						onChange={(e) => setAutoInviteOrgAdmins(e.currentTarget.checked)}
					/>
					<Group gap="sm">
						<Button
							size="sm"
							variant="filled"
							disabled={!provisionOrgId}
							loading={provisionMutation.isPending}
							onClick={() => void handleProvisionSubmit()}
						>
							<Trans>Provision workspace</Trans>
						</Button>
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							onClick={() => setProvisionModalOpen(false)}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</Stack>
	);
}
