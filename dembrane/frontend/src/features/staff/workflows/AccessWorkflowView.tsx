import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Button,
	Group,
	Stack,
	Tabs,
	Text,
	Title,
} from "@mantine/core";
import { ArrowSquareOut, Warning } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import {
	StaffPolicyMatrixTab,
	SystemAccessObjectPage,
	SystemsObjectPage,
	useAccessMatrix,
} from "@/features/staff/access-matrix";
import { WorkflowAutomationsSection } from "@/features/staff/automations";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import {
	type ActiveSupportSession,
	useRevokeSupportSession,
	useStaffRoster,
} from "@/features/staff/governance/api";
import {
	AuditLogObjectPage,
	StaffApiKeysObjectPage,
	useStaffApiKeys,
} from "@/features/staff/objects";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";

/** Authorisation matrix, company stack access, API keys, support sessions, and audit log. */
export function AccessWorkflowView() {
	const [activeTab, setActiveTab] = useState<string>("matrix");
	const matrix = useAccessMatrix();
	const roster = useStaffRoster();
	const keys = useStaffApiKeys();

	const principals = useMemo(
		() => (roster.data?.staff_principals ?? []).filter((p) => p.is_staff),
		[roster.data],
	);
	const sessions = roster.data?.active_support_sessions ?? [];
	const activeKeys = (keys.data ?? []).filter((k) => k.status === "active");

	const summary = matrix.data?.summary;
	const totalStaff = summary?.total_staff ?? principals.length;
	const totalPolicies =
		summary?.total_policies ?? roster.data?.available_policies.length ?? 0;
	const totalSystems = summary?.total_systems ?? 0;
	const unownedSystems = summary?.unowned_systems ?? 0;
	const offboardingAlerts = summary?.offboarding_alerts ?? 0;
	const openQuestions = summary?.open_questions ?? 0;

	const stats: StatStripItem[] = [
		{
			id: "staff",
			label: t`Staff members`,
			onClick: () => setActiveTab("matrix"),
			value: totalStaff,
		},
		{
			id: "policies",
			label: t`Named policies`,
			onClick: () => setActiveTab("matrix"),
			value: totalPolicies,
		},
		{
			hint: unownedSystems > 0 ? t`${unownedSystems} unowned` : undefined,
			id: "systems",
			label: t`Company systems`,
			onClick: () => setActiveTab("stack"),
			tone: unownedSystems > 0 ? "danger" : "default",
			value: totalSystems,
		},
		{
			id: "offboarding",
			label: t`Offboarding alerts`,
			onClick: () => setActiveTab("stack"),
			tone: offboardingAlerts > 0 ? "danger" : "default",
			value: offboardingAlerts,
		},
		{
			id: "sessions",
			label: t`Active support sessions`,
			onClick: () => setActiveTab("sessions"),
			tone: sessions.length > 0 ? "primary" : "default",
			value: sessions.length,
		},
		{
			id: "keys",
			label: t`Active API keys`,
			onClick: () => setActiveTab("keys"),
			value: activeKeys.length,
		},
	];

	return (
		<Stack gap="md" data-testid="access-workflow-view">
			<StatStrip items={stats} ariaLabel={t`Access at a glance`} />
			{roster.isError ? (
				<Alert color="red" variant="outline">
					<Trans>Could not load the staff roster. Try again.</Trans>
				</Alert>
			) : null}
			<Tabs
				value={activeTab}
				onChange={(val) => setActiveTab(val ?? "matrix")}
				keepMounted={false}
			>
				<Tabs.List style={{ flexWrap: "wrap", rowGap: 4 }}>
					<Tabs.Tab value="matrix" style={{ whiteSpace: "nowrap" }}>
						<Trans>Authorisation matrix</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="stack" style={{ whiteSpace: "nowrap" }}>
						<Trans>Company stack</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="keys" style={{ whiteSpace: "nowrap" }}>
						<Trans>Staff API keys</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="sessions" style={{ whiteSpace: "nowrap" }}>
						<Trans>Active support sessions</Trans> ({sessions.length})
					</Tabs.Tab>
					<Tabs.Tab value="audit" style={{ whiteSpace: "nowrap" }}>
						<Trans>Audit log</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="automations" style={{ whiteSpace: "nowrap" }}>
						<Trans>Automations</Trans>
					</Tabs.Tab>
				</Tabs.List>

				<Tabs.Panel value="matrix" pt="md">
					<Stack gap="sm">
						<Group gap="md">
							<Anchor component={I18nLink} to="/staff/staff-members" size="sm">
								<Group gap={4} wrap="nowrap">
									<Trans>Open the staff directory</Trans>
									<ArrowSquareOut size={16} weight="light" />
								</Group>
							</Anchor>
							<Anchor
								component={I18nLink}
								to="/staff/objects/policies"
								size="sm"
							>
								<Group gap={4} wrap="nowrap">
									<Trans>Open policies</Trans>
									<ArrowSquareOut size={16} weight="light" />
								</Group>
							</Anchor>
						</Group>
						<StaffPolicyMatrixTab />
					</Stack>
				</Tabs.Panel>
				<Tabs.Panel value="stack" pt="md">
					<CompanyStackTab
						unownedSystems={unownedSystems}
						offboardingAlerts={offboardingAlerts}
						openQuestions={openQuestions}
					/>
				</Tabs.Panel>
				<Tabs.Panel value="keys" pt="md">
					<StaffApiKeysObjectPage embedded />
				</Tabs.Panel>
				<Tabs.Panel value="sessions" pt="md">
					<SupportSessionsTable rows={sessions} isLoading={roster.isLoading} />
				</Tabs.Panel>
				<Tabs.Panel value="audit" pt="md">
					<AuditLogObjectPage embedded />
				</Tabs.Panel>
				<Tabs.Panel value="automations" pt="md">
					<WorkflowAutomationsSection domain="access" />
				</Tabs.Panel>
			</Tabs>
		</Stack>
	);
}

function CompanyStackTab({
	unownedSystems,
	offboardingAlerts,
	openQuestions,
}: {
	readonly unownedSystems: number;
	readonly offboardingAlerts: number;
	readonly openQuestions: number;
}) {
	const summaryParts: string[] = [];
	if (offboardingAlerts > 0) {
		summaryParts.push(
			offboardingAlerts === 1
				? t`1 offboarding alert requires revocation`
				: t`${offboardingAlerts} offboarding alerts require revocation`,
		);
	}
	if (unownedSystems > 0) {
		summaryParts.push(
			unownedSystems === 1
				? t`1 system has no designated owner`
				: t`${unownedSystems} systems have no designated owner`,
		);
	}
	if (openQuestions > 0) {
		summaryParts.push(
			openQuestions === 1
				? t`1 open access question`
				: t`${openQuestions} open access questions`,
		);
	}

	return (
		<Stack gap="xl" data-testid="company-stack-tab">
			{summaryParts.length > 0 ? (
				<Alert
					color={offboardingAlerts > 0 ? "red" : "limeYellow"}
					variant="outline"
					icon={<Warning size={16} weight="light" />}
					data-testid="company-stack-summary-strip"
				>
					<Text size="sm">
						<Trans>Stack attention needed:</Trans> {summaryParts.join(", ")}.
					</Text>
				</Alert>
			) : null}

			<Stack gap="sm">
				<Group justify="space-between" align="center" wrap="wrap" gap="sm">
					<Title order={4}>
						<Trans>Systems</Trans>
					</Title>
					<Anchor component={I18nLink} to="/staff/objects/systems" size="sm">
						<Group gap={4} wrap="nowrap">
							<Trans>Open systems</Trans>
							<ArrowSquareOut size={16} weight="light" />
						</Group>
					</Anchor>
				</Group>
				<SystemsObjectPage embedded />
			</Stack>

			<Stack gap="sm">
				<Group justify="space-between" align="center" wrap="wrap" gap="sm">
					<Title order={4}>
						<Trans>System access</Trans>
					</Title>
					<Anchor
						component={I18nLink}
						to="/staff/objects/system-access"
						size="sm"
					>
						<Group gap={4} wrap="nowrap">
							<Trans>Open system access</Trans>
							<ArrowSquareOut size={16} weight="light" />
						</Group>
					</Anchor>
				</Group>
				<SystemAccessObjectPage embedded />
			</Stack>
		</Stack>
	);
}

function formatDateTime(iso: string | null): string {
	if (!iso) return "";
	const ts = Date.parse(iso);
	return Number.isNaN(ts) ? "" : new Date(ts).toLocaleString("en-GB");
}

function SupportSessionsTable({
	rows,
	isLoading,
}: {
	rows: readonly ActiveSupportSession[];
	isLoading: boolean;
}) {
	const revoke = useRevokeSupportSession();

	const columns = useMemo<readonly StaffColumnDef<ActiveSupportSession>[]>(
		() => [
			{
				accessor: (s) => s.workspace_name,
				aggregation: { kind: "count" },
				id: "workspace",
				isPrimary: true,
				kind: "text",
				label: t`Workspace`,
				minWidth: 160,
				sortable: true,
				width: 200,
			},
			{
				accessor: (s) => s.org_name ?? "",
				groupable: true,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				minWidth: 140,
				sortable: true,
				width: 180,
			},
			{
				accessor: (s) => s.staff_name ?? s.staff_email ?? "",
				groupable: true,
				id: "staff",
				kind: "text",
				label: t`Staff member`,
				minWidth: 140,
				sortable: true,
				width: 180,
			},
			{
				accessor: (s) => s.mode,
				groupable: true,
				id: "mode",
				kind: "select",
				label: t`Mode`,
				options: [
					{ color: "gray", label: t`Read only`, value: "read_only" },
					{ color: "red", label: t`Read and write`, value: "read_write" },
				],
				width: 140,
			},
			{
				accessor: (s) => s.created_at,
				id: "created_at",
				kind: "date",
				label: t`Started`,
				render: (s) => formatDateTime(s.created_at),
				sortable: true,
				width: 170,
			},
			{
				accessor: (s) => s.expires_at,
				deadline: true,
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
				render: (s) => formatDateTime(s.expires_at),
				sortable: true,
				width: 170,
			},
			{
				accessor: () => null,
				csvValue: () => null,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				render: (s) => (
					<Button
						variant="subtle"
						color="red"
						size="compact-sm"
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						loading={revoke.isPending && revoke.variables === s.id}
						onClick={(event) => {
							event.stopPropagation();
							revoke.mutate(s.id, {
								onError: (error) => notifyError(error),
								onSuccess: () =>
									toast.success(
										t`Revoked support access to ${s.workspace_name}.`,
									),
							});
						}}
					>
						<Trans>Revoke</Trans>
					</Button>
				),
				resizable: false,
				width: 110,
			},
		],
		[revoke],
	);

	return (
		<StaffDataView
			objectKey="support_session"
			urlNamespace="access-sessions"
			rows={rows}
			columns={columns}
			getRowId={(s) => s.id}
			enableRemoteViews={false}
			enableCsvExport
			csvFilename="active-support-sessions"
			searchPlaceholder={t`Search by workspace, organisation, or staff member`}
			isLoading={isLoading}
			emptyTitle={t`No active support sessions`}
			emptyDescription={t`Staff joins to customer workspaces appear here while they last.`}
		/>
	);
}
