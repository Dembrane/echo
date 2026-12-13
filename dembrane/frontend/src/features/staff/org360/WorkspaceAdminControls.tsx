import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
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
	Title,
} from "@mantine/core";
import {
	ArrowCounterClockwise,
	CrownSimple,
	GearSix,
	Users,
	WarningCircle,
} from "@phosphor-icons/react";
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { roles, tagTints } from "@/colors";
import { toast } from "@/components/common/Toaster";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import {
	type OrgWorkspaceSummary,
	useChangeWorkspaceAdmin,
	useOrgWorkspaces,
	useResetWorkspaceUsage,
	useWorkspaceMembers,
	type WorkspaceMemberRecord,
} from "./api";

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

function formatUtcCycleWindow(
	cycleStart?: string | null,
	cycleEndExclusive?: string | null,
): string {
	const fmt = new Intl.DateTimeFormat("en-GB", {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
		year: "numeric",
	});
	if (cycleStart && cycleEndExclusive) {
		const startMs = Date.parse(cycleStart);
		const endMs = Date.parse(cycleEndExclusive);
		if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
			const inclusiveEnd = new Date(endMs - 86_400_000);
			return `${fmt.format(new Date(startMs))} - ${fmt.format(inclusiveEnd)} UTC`;
		}
	}
	const now = new Date();
	const y = now.getUTCFullYear();
	const m = now.getUTCMonth();
	const start = new Date(Date.UTC(y, m, 1));
	const end = new Date(Date.UTC(y, m + 1, 0));
	return `${fmt.format(start)} - ${fmt.format(end)} UTC`;
}

function formatRoleLabel(role: string): string {
	const key = role.trim().toLowerCase();
	switch (key) {
		case "owner":
			return t`Owner`;
		case "admin":
			return t`Admin`;
		case "member":
			return t`Member`;
		case "editor":
			return t`Editor`;
		case "external":
			return t`External`;
		case "observer":
			return t`Observer`;
		default:
			return key ? key.charAt(0).toUpperCase() + key.slice(1) : t`Member`;
	}
}

function isOutsiderRole(role: string): boolean {
	const key = role.trim().toLowerCase();
	return key === "external" || key === "observer";
}

function isAdminRole(role: string): boolean {
	const key = role.trim().toLowerCase();
	return key === "admin" || key === "owner";
}

function memberDisplayName(member: WorkspaceMemberRecord): string {
	if (member.display_name && member.email) {
		return `${member.display_name} (${member.email})`;
	}
	return member.display_name ?? member.email ?? member.user_id;
}

export interface WorkspaceAdminModalProps {
	canManage: boolean;
	opened: boolean;
	onClose: () => void;
	workspaceId: string | null;
	workspaceName: string;
	initialAction?: "overview" | "change-admin" | "reset-usage";
	audioHours?: number | null;
	audioHoursIncluded?: number | null;
	seatCount?: number | null;
	seatsIncluded?: number | null;
	cycleStart?: string | null;
	cycleEndExclusive?: string | null;
}

export function WorkspaceAdminModal({
	canManage,
	opened,
	onClose,
	workspaceId,
	workspaceName,
	initialAction = "overview",
	audioHours,
	audioHoursIncluded,
	seatCount,
	seatsIncluded,
	cycleStart,
	cycleEndExclusive,
}: WorkspaceAdminModalProps) {
	const membersQuery = useWorkspaceMembers(workspaceId, {
		enabled: opened && Boolean(workspaceId),
	});
	const changeAdmin = useChangeWorkspaceAdmin();
	const resetUsage = useResetWorkspaceUsage();

	const [selectedMembershipId, setSelectedMembershipId] = useState<
		string | null
	>(null);
	const [changeAdminError, setChangeAdminError] = useState<string | null>(null);
	const [confirmResetOpen, setConfirmResetOpen] = useState(
		initialAction === "reset-usage",
	);
	const [resetReason, setResetReason] = useState("");
	const [resetError, setResetError] = useState<string | null>(null);

	useEffect(() => {
		if (!opened || !workspaceId) return;
		setSelectedMembershipId(null);
		setChangeAdminError(null);
		setResetReason("");
		setResetError(null);
		setConfirmResetOpen(initialAction === "reset-usage");
	}, [opened, workspaceId, initialAction]);

	const members = membersQuery.data ?? [];
	const eligibleMembers = useMemo(
		() => members.filter((m) => !isOutsiderRole(m.role)),
		[members],
	);
	const promotableMembers = useMemo(
		() => eligibleMembers.filter((m) => !isAdminRole(m.role)),
		[eligibleMembers],
	);

	const selectData = useMemo(() => {
		const list =
			promotableMembers.length > 0 ? promotableMembers : eligibleMembers;
		return list.map((m) => ({
			label: `${memberDisplayName(m)} · ${formatRoleLabel(m.role)}`,
			value: m.membership_id,
		}));
	}, [promotableMembers, eligibleMembers]);

	const cycleWindow = useMemo(
		() => formatUtcCycleWindow(cycleStart, cycleEndExclusive),
		[cycleStart, cycleEndExclusive],
	);

	const memberColumns = useMemo<StaffColumnDef<WorkspaceMemberRecord>[]>(
		() => [
			{
				accessor: (member) => member.display_name || t`Unnamed member`,
				id: "member",
				isPrimary: true,
				kind: "text",
				label: t`Member`,
				render: (member) => (
					<Text size="xs">
						<b>{member.display_name || t`Unnamed member`}</b>
					</Text>
				),
				width: 200,
			},
			{
				accessor: (member) => member.email ?? "",
				id: "email",
				kind: "text",
				label: t`Email`,
				render: (member) => (
					<Text size="xs" c="dimmed">
						{member.email ?? "-"}
					</Text>
				),
				width: 220,
			},
			{
				accessor: (member) => member.role,
				id: "role",
				kind: "text",
				label: t`Role`,
				render: (member) => (
					<Badge
						size="xs"
						variant={isAdminRole(member.role) ? "light" : "outline"}
						color={isAdminRole(member.role) ? "primary" : "gray"}
					>
						{formatRoleLabel(member.role)}
					</Badge>
				),
				width: 120,
			},
		],
		[],
	);

	const handleChangeAdmin = async () => {
		if (!workspaceId || !selectedMembershipId || changeAdmin.isPending) return;
		setChangeAdminError(null);
		try {
			await changeAdmin.mutateAsync({
				membershipId: selectedMembershipId,
				workspaceId,
			});
			setSelectedMembershipId(null);
			toast.success(t`Workspace admin updated`);
		} catch (err) {
			setChangeAdminError(
				err instanceof Error
					? err.message
					: t`Could not update workspace admin.`,
			);
		}
	};

	const handleResetUsage = async () => {
		const trimmed = resetReason.trim();
		if (!workspaceId || !trimmed || resetUsage.isPending) return;
		setResetError(null);
		try {
			await resetUsage.mutateAsync({
				reason: trimmed,
				workspaceId,
			});
			setResetReason("");
			setConfirmResetOpen(false);
			toast.success(t`Workspace usage reset`);
		} catch (err) {
			setResetError(
				err instanceof Error
					? err.message
					: t`Could not reset workspace usage.`,
			);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Workspace controls: ${workspaceName}`}
			size="lg"
			data-testid="workspace-admin-modal"
		>
			<Stack gap="lg">
				<Box
					p="sm"
					style={{
						backgroundColor: "var(--surface-hover)",
						border: "1px solid var(--border-subtle)",
					}}
				>
					<Group
						justify="space-between"
						align="flex-start"
						gap="md"
						wrap="wrap"
					>
						<Stack gap={0}>
							<Text size="xs" c="dimmed">
								<Trans>Active UTC billing cycle</Trans>
							</Text>
							<Text size="sm" style={TABULAR}>
								<b>{cycleWindow}</b>
							</Text>
						</Stack>
						{audioHours != null && (
							<Stack gap={0}>
								<Text size="xs" c="dimmed">
									<Trans>Audio hours</Trans>
								</Text>
								<Text size="sm" style={TABULAR}>
									<b>
										{audioHours.toFixed(1)}
										{audioHoursIncluded != null
											? ` / ${audioHoursIncluded} h`
											: " h"}
									</b>
								</Text>
							</Stack>
						)}
						{seatCount != null && (
							<Stack gap={0}>
								<Text size="xs" c="dimmed">
									<Trans>Seats</Trans>
								</Text>
								<Text size="sm" style={TABULAR}>
									<b>
										{seatCount}
										{seatsIncluded != null ? ` / ${seatsIncluded}` : ""}
									</b>
								</Text>
							</Stack>
						)}
					</Group>
				</Box>

				<Stack gap="xs">
					<Group justify="space-between" align="center">
						<Group gap="xs">
							<Users size={16} weight="light" aria-hidden="true" />
							<Text size="sm">
								<b>
									<Trans>Workspace members</Trans>
								</b>
							</Text>
						</Group>
						<Text size="xs" c="dimmed" style={TABULAR}>
							{members.length === 1
								? t`1 member`
								: t`${members.length} members`}
						</Text>
					</Group>

					{membersQuery.isLoading ? (
						<Group gap="xs" py="xs">
							<Loader size="xs" />
							<Text size="xs" c="dimmed">
								<Trans>Loading workspace members...</Trans>
							</Text>
						</Group>
					) : membersQuery.isError ? (
						<Alert color="red">
							<Text size="xs">
								<Trans>Could not load members for this workspace.</Trans>
							</Text>
						</Alert>
					) : members.length === 0 ? (
						<Text size="xs" c="dimmed" data-testid="workspace-members-empty">
							<Trans>No active members found in this workspace.</Trans>
						</Text>
					) : (
						<Box data-testid="workspace-members-table">
							<StaffDataView
								objectKey="workspace_members"
								urlNamespace="workspace_members"
								rows={members}
								columns={memberColumns}
								getRowId={(member) => member.membership_id}
								enableRemoteViews={false}
								enableCsvExport={false}
								searchPlaceholder={t`Search workspace members...`}
								emptyTitle={t`No active members`}
								emptyDescription={t`Members in this workspace will appear here.`}
							/>
						</Box>
					)}
				</Stack>

				{canManage && (
					<>
						<Box
							p="sm"
							data-testid="change-admin-panel"
							style={{ border: "1px solid var(--border-subtle)" }}
						>
							<Stack gap="sm">
								<Group gap="xs">
									<CrownSimple size={16} weight="light" aria-hidden="true" />
									<Text size="sm">
										<b>
											<Trans>Grant admin access</Trans>
										</b>
									</Text>
								</Group>
								<Text size="xs" c="dimmed">
									<Trans>
										Promote an active workspace member to admin. External guests
										and observers cannot be promoted.
									</Trans>
								</Text>
								{changeAdminError && (
									<Alert color="red">
										<Text size="xs">{changeAdminError}</Text>
									</Alert>
								)}
								{eligibleMembers.length === 0 ? (
									<Text size="xs" c="dimmed">
										<Trans>
											No eligible internal members available to promote.
										</Trans>
									</Text>
								) : (
									<Group align="flex-end" gap="sm" wrap="wrap">
										<Select
											aria-label={t`Select member to promote to admin`}
											label={t`Active member`}
											placeholder={t`Choose a workspace member`}
											data={selectData}
											value={selectedMembershipId}
											onChange={setSelectedMembershipId}
											searchable
											size="xs"
											style={{ flex: 1, minWidth: 220 }}
										/>
										<Button
											size="xs"
											variant="filled"
											leftSection={<CrownSimple size={16} weight="light" />}
											disabled={!selectedMembershipId || changeAdmin.isPending}
											loading={changeAdmin.isPending}
											onClick={() => void handleChangeAdmin()}
											data-testid="confirm-change-admin"
										>
											<Trans>Set as admin</Trans>
										</Button>
									</Group>
								)}
							</Stack>
						</Box>

						<Box
							p="sm"
							data-testid="reset-usage-panel"
							style={{ border: "1px solid var(--border-subtle)" }}
						>
							<Stack gap="sm">
								<Group
									justify="space-between"
									align="center"
									gap="sm"
									wrap="wrap"
								>
									<Group gap="xs">
										<ArrowCounterClockwise
											size={16}
											weight="light"
											aria-hidden="true"
										/>
										<Text size="sm">
											<b>
												<Trans>Reset usage</Trans>
											</b>
										</Text>
									</Group>
									{!confirmResetOpen && (
										<Button
											size="xs"
											variant="outline"
											color="red"
											leftSection={
												<ArrowCounterClockwise size={16} weight="light" />
											}
											onClick={() => setConfirmResetOpen(true)}
											data-testid="open-reset-usage-confirm"
										>
											<Trans>Reset usage</Trans>
										</Button>
									)}
								</Group>
								<Text size="xs" c="dimmed">
									<Trans>
										Starts a new usage baseline for this workspace from now
										within the current UTC billing cycle ({cycleWindow}). Every
										reset is recorded in the staff audit log.
									</Trans>
								</Text>

								{confirmResetOpen && (
									<Stack
										gap="sm"
										p="sm"
										data-testid="reset-usage-confirm-box"
										style={{
											backgroundColor: tagTints.amber,
											border: "1px solid var(--border-subtle)",
										}}
									>
										<Group gap="xs" wrap="nowrap" align="flex-start">
											<WarningCircle
												size={16}
												weight="light"
												color={roles.warning}
												aria-hidden="true"
											/>
											<Text size="xs" style={{ color: roles.text }}>
												<Trans>
													Confirm emergency usage reset for {workspaceName}.
													Audio hours and cycle counters before this timestamp
													will no longer count toward the current cap.
												</Trans>
											</Text>
										</Group>

										<Textarea
											aria-label={t`Audit reason for resetting usage`}
											label={t`Audit reason`}
											placeholder={t`e.g. Support compensation after duplicate test upload`}
											value={resetReason}
											onChange={(e) => setResetReason(e.currentTarget.value)}
											minRows={2}
											maxLength={500}
											required
											size="xs"
										/>

										{resetError && (
											<Alert color="red">
												<Text size="xs">{resetError}</Text>
											</Alert>
										)}

										<Group gap="xs">
											<Button
												size="xs"
												variant="filled"
												color="red"
												disabled={!resetReason.trim() || resetUsage.isPending}
												loading={resetUsage.isPending}
												onClick={() => void handleResetUsage()}
												data-testid="confirm-reset-usage"
											>
												<Trans>Confirm usage reset</Trans>
											</Button>
											<Button
												size="xs"
												variant="subtle"
												color="gray"
												onClick={() => {
													setConfirmResetOpen(false);
													setResetError(null);
												}}
											>
												<Trans>Cancel</Trans>
											</Button>
										</Group>
									</Stack>
								)}
							</Stack>
						</Box>
					</>
				)}
			</Stack>
		</Modal>
	);
}

export interface OrgWorkspacesAdminSectionProps {
	canManage: boolean;
	orgId: string;
}

function WorkspaceAdminsCell({ workspaceId }: { workspaceId: string }) {
	const membersQuery = useWorkspaceMembers(workspaceId, { enabled: true });
	const members = membersQuery.data ?? [];
	const admins = members.filter((m) => isAdminRole(m.role));

	if (membersQuery.isLoading) {
		return <Loader size="xs" />;
	}
	if (admins.length > 0) {
		return (
			<Text size="xs">
				{admins.map((a) => a.display_name || a.email || a.user_id).join(", ")}
			</Text>
		);
	}
	return (
		<Text size="xs" c="dimmed">
			<Trans>No admin assigned</Trans>
		</Text>
	);
}

function WorkspaceRosterCell({ workspaceId }: { workspaceId: string }) {
	const membersQuery = useWorkspaceMembers(workspaceId, { enabled: true });
	const members = membersQuery.data ?? [];

	if (membersQuery.isLoading) {
		return (
			<Text size="xs" c="dimmed">
				-
			</Text>
		);
	}
	return (
		<Text size="xs" c="dimmed" style={TABULAR}>
			{members.length === 1 ? t`1 member` : t`${members.length} members`}
		</Text>
	);
}

export function OrgWorkspacesAdminSection({
	canManage,
	orgId,
}: OrgWorkspacesAdminSectionProps) {
	const workspacesQuery = useOrgWorkspaces(orgId);
	const [activeWorkspace, setActiveWorkspace] =
		useState<OrgWorkspaceSummary | null>(null);
	const [initialAction, setInitialAction] = useState<
		"overview" | "change-admin" | "reset-usage"
	>("overview");

	const workspaces = workspacesQuery.data ?? [];

	const openModal = useCallback(
		(
			workspace: OrgWorkspaceSummary,
			action: "overview" | "change-admin" | "reset-usage",
		) => {
			setActiveWorkspace(workspace);
			setInitialAction(action);
		},
		[],
	);

	const workspaceColumns = useMemo<StaffColumnDef<OrgWorkspaceSummary>[]>(
		() => [
			{
				accessor: (ws) => ws.name,
				id: "workspace",
				isPrimary: true,
				kind: "text",
				label: t`Workspace`,
				render: (ws) => (
					<Text size="sm" data-testid={`org-workspace-row-${ws.id}`}>
						<b>{ws.name}</b>
					</Text>
				),
				width: 220,
			},
			{
				accessor: (ws) => ws.id,
				filterable: false,
				id: "current_admins",
				kind: "text",
				label: t`Current admins`,
				render: (ws) => <WorkspaceAdminsCell workspaceId={ws.id} />,
				sortable: false,
				width: 200,
			},
			{
				accessor: (ws) => ws.id,
				filterable: false,
				id: "roster",
				kind: "text",
				label: t`Roster`,
				render: (ws) => <WorkspaceRosterCell workspaceId={ws.id} />,
				sortable: false,
				width: 120,
			},
			{
				accessor: () => "",
				align: "right",
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 310,
				render: (ws) => (
					<Group gap="xs" wrap="nowrap">
						{canManage && (
							<>
								<Button
									size="compact-xs"
									variant="outline"
									leftSection={<CrownSimple size={16} weight="light" />}
									onClick={() => openModal(ws, "change-admin")}
								>
									<Trans>Grant admin access</Trans>
								</Button>
								<Button
									size="compact-xs"
									variant="outline"
									color="red"
									leftSection={
										<ArrowCounterClockwise size={16} weight="light" />
									}
									onClick={() => openModal(ws, "reset-usage")}
								>
									<Trans>Reset usage</Trans>
								</Button>
							</>
						)}
						<Button
							size="compact-xs"
							variant="subtle"
							color="gray"
							leftSection={<GearSix size={16} weight="light" />}
							onClick={() => openModal(ws, "overview")}
						>
							<Trans>Members</Trans>
						</Button>
					</Group>
				),
				sortable: false,
				width: 310,
			},
		],
		[canManage, openModal],
	);

	return (
		<Box
			p="md"
			data-testid="org-workspaces-admin-section"
			style={{ border: "1px solid var(--border-subtle)" }}
		>
			<Stack gap="md">
				<Group justify="space-between" align="flex-start" gap="sm">
					<Group gap="xs" align="center">
						<Users size={20} weight="light" aria-hidden="true" />
						<Stack gap={0}>
							<Title order={4}>
								{canManage ? (
									<Trans>Workspaces &amp; admin controls</Trans>
								) : (
									<Trans>Workspaces</Trans>
								)}
							</Title>
							{canManage && (
								<Text size="xs" c="dimmed">
									<Trans>
										View members, grant admin access or reset usage for the
										current cycle.
									</Trans>
								</Text>
							)}
						</Stack>
					</Group>
					<Badge color="gray" size="xs" variant="outline" style={TABULAR}>
						{workspaces.length === 1
							? t`1 workspace`
							: t`${workspaces.length} workspaces`}
					</Badge>
				</Group>

				{workspacesQuery.isLoading ? (
					<Group gap="xs" py="xs">
						<Loader size="xs" />
						<Text size="sm" c="dimmed">
							<Trans>Loading workspaces...</Trans>
						</Text>
					</Group>
				) : workspacesQuery.isError ? (
					<Alert color="red">
						<Text size="sm">
							<Trans>Could not load workspaces for this organisation.</Trans>
						</Text>
					</Alert>
				) : workspaces.length === 0 ? (
					<Text size="sm" c="dimmed" data-testid="org-workspaces-empty">
						<Trans>No workspaces created for this organisation yet.</Trans>
					</Text>
				) : (
					<StaffDataView
						objectKey="org_workspaces"
						urlNamespace="org_workspaces"
						rows={workspaces}
						columns={workspaceColumns}
						getRowId={(ws) => ws.id}
						enableRemoteViews={false}
						enableCsvExport={false}
						searchPlaceholder={t`Search workspaces...`}
						emptyTitle={t`No workspaces`}
						emptyDescription={t`Workspaces created for this organisation will appear here.`}
					/>
				)}
			</Stack>

			<WorkspaceAdminModal
				canManage={canManage}
				opened={Boolean(activeWorkspace)}
				onClose={() => setActiveWorkspace(null)}
				workspaceId={activeWorkspace?.id ?? null}
				workspaceName={activeWorkspace?.name ?? ""}
				initialAction={initialAction}
			/>
		</Box>
	);
}
