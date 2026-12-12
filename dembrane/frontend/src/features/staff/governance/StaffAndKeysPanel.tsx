import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Button,
	Group,
	Loader,
	Stack,
	Text,
	Title,
	Tooltip,
} from "@mantine/core";
import { Prohibit, ShieldCheck } from "@phosphor-icons/react";
import { useCallback, useMemo, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import {
	AuditLogObjectPage,
	getPolicyDescription,
	PoliciesObjectPage,
	StaffApiKeysObjectPage,
} from "@/features/staff/objects";
import { StaffPageHeader } from "@/features/staff/shell";
import {
	DateCell,
	EmailCell,
	EmptyCell,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import {
	type ActiveSupportSession,
	type StaffPrincipalItem,
	useRevokeSupportSession,
	useStaffAuditEvents,
	useStaffRoster,
} from "./api";

type StaffTab = "matrix" | "sessions" | "keys" | "audit";

export interface StaffAndKeysPanelProps {
	readonly embedded?: boolean;
}

const SESSION_MODE_OPTIONS: SelectOption[] = [
	{ color: "red", label: "Read / write", value: "read_write" },
	{ color: "gray", label: "Read only", value: "read_only" },
];

export function StaffAndKeysPanel({
	embedded = false,
}: StaffAndKeysPanelProps) {
	const [activeTab, setActiveTab] = useState<StaffTab>("matrix");
	const [revokingSessionId, setRevokingSessionId] = useState<string | null>(
		null,
	);
	const [revokeError, setRevokeError] = useState<string | null>(null);

	const rosterQuery = useStaffRoster();
	const auditSummaryQuery = useStaffAuditEvents({ limit: 50 });
	const revokeSessionMutation = useRevokeSupportSession();

	const principals = rosterQuery.data?.staff_principals ?? [];
	const keys = rosterQuery.data?.staff_keys ?? [];
	const sessions = rosterQuery.data?.active_support_sessions ?? [];
	const availablePolicies = rosterQuery.data?.available_policies ?? [];

	const activeKeyCount = useMemo(
		() =>
			keys.filter(
				(k) =>
					!k.revoked_at &&
					k.policies.length > 0 &&
					(!k.expires_at || new Date(k.expires_at).getTime() > Date.now()),
			).length,
		[keys],
	);

	const handleRevokeSession = useCallback(
		async (session: ActiveSupportSession) => {
			setRevokeError(null);
			setRevokingSessionId(session.id);
			try {
				await revokeSessionMutation.mutateAsync(session.id);
			} catch (err) {
				setRevokeError(
					err instanceof Error
						? err.message
						: t`Could not revoke support session.`,
				);
			} finally {
				setRevokingSessionId(null);
			}
		},
		[revokeSessionMutation],
	);

	const principalColumns = useMemo<StaffColumnDef<StaffPrincipalItem>[]>(
		() => [
			{
				accessor: (row) => row.name ?? row.email ?? row.id,
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`Name`,
				minWidth: 160,
				render: (row) => (
					<Text size="sm" truncate>
						{row.name ?? row.email ?? row.id}
					</Text>
				),
				width: 190,
			},
			{
				accessor: (row) => row.email,
				id: "email",
				kind: "email",
				label: t`Email`,
				minWidth: 180,
				render: (row) =>
					row.email ? <EmailCell value={row.email} /> : <EmptyCell />,
				width: 220,
			},
			{
				accessor: (row) => row.role,
				groupable: true,
				id: "role",
				kind: "text",
				label: t`Role`,
				render: (row) =>
					row.role ? (
						<Text size="sm" c="dimmed" truncate>
							{row.role}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 150,
			},
			{
				accessor: (row) => row.policies,
				id: "policies",
				kind: "multiselect",
				label: t`Policies`,
				render: (row) =>
					row.policies.length === 0 ? (
						<EmptyCell />
					) : (
						<Group gap={4} wrap="nowrap">
							<Badge
								size="xs"
								color={
									availablePolicies.length > 0 &&
									row.policies.length >= availablePolicies.length
										? "primary"
										: "gray"
								}
								variant="outline"
								style={{ flexShrink: 0, whiteSpace: "nowrap" }}
							>
								{availablePolicies.length > 0 &&
								row.policies.length >= availablePolicies.length
									? t`All ${row.policies.length} policies`
									: t`${row.policies.length} of ${Math.max(availablePolicies.length, row.policies.length)}`}
							</Badge>
							{row.policies.slice(0, 2).map((policy) => (
								<Tooltip
									key={policy}
									label={getPolicyDescription(policy)}
									withArrow
								>
									<Badge
										size="xs"
										color="gray"
										variant="outline"
										style={{ flexShrink: 0, whiteSpace: "nowrap" }}
									>
										{policy}
									</Badge>
								</Tooltip>
							))}
						</Group>
					),
				width: 300,
			},
			{
				accessor: (row) => row.last_audit_at,
				id: "last_audit_at",
				kind: "date",
				label: t`Last audit`,
				render: (row) => <DateCell value={row.last_audit_at} />,
				width: 130,
			},
			{
				accessor: (row) => row.audit_count_30d,
				align: "right",
				id: "audit_count_30d",
				kind: "number",
				label: t`Audit events (30d)`,
				render: (row) => (
					<Text size="sm" style={{ fontVariantNumeric: "tabular-nums" }}>
						{row.audit_count_30d}
					</Text>
				),
				width: 140,
			},
		],
		[availablePolicies.length],
	);

	const sessionColumns = useMemo<StaffColumnDef<ActiveSupportSession>[]>(
		() => [
			{
				accessor: (row) =>
					row.staff_name ?? row.staff_email ?? row.staff_user_id,
				id: "staff",
				isPrimary: true,
				kind: "text",
				label: t`Staff`,
				minWidth: 160,
				render: (row) => (
					<Text size="sm" truncate>
						{row.staff_name ?? row.staff_email ?? row.staff_user_id}
					</Text>
				),
				width: 180,
			},
			{
				accessor: (row) => row.workspace_name,
				id: "workspace",
				kind: "text",
				label: t`Workspace`,
				minWidth: 180,
				render: (row) => (
					<Text size="sm" truncate>
						{row.workspace_name}
					</Text>
				),
				width: 220,
			},
			{
				accessor: (row) => row.org_name,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (row) =>
					row.org_id && row.org_name ? (
						<Anchor
							component={I18nLink}
							to={`/staff/organisations/${row.org_id}`}
							size="sm"
						>
							{row.org_name}
						</Anchor>
					) : row.org_name ? (
						<Text size="sm" truncate>
							{row.org_name}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 200,
			},
			{
				accessor: (row) => row.mode,
				groupable: true,
				id: "mode",
				kind: "select",
				label: t`Mode`,
				options: SESSION_MODE_OPTIONS,
				render: (row) => (
					<Badge
						size="xs"
						color={row.mode === "read_write" ? "red" : "gray"}
						variant="outline"
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
					>
						{row.mode === "read_write" ? t`Read / write` : t`Read only`}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (row) => row.expires_at,
				deadline: true,
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
				render: (row) => <DateCell value={row.expires_at} deadline />,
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
						color="red"
						leftSection={<Prohibit size={16} weight="light" />}
						loading={revokingSessionId === row.id}
						onClick={(event) => {
							event.stopPropagation();
							void handleRevokeSession(row);
						}}
					>
						<Trans>Revoke session</Trans>
					</Button>
				),
				sortable: false,
				width: 150,
			},
		],
		[revokingSessionId, handleRevokeSession],
	);

	const statItems = useMemo<StatStripItem[]>(
		() => [
			{
				hint: t`Named staff accounts`,
				id: "principals",
				label: t`Staff principals`,
				value: principals.length,
			},
			{
				hint: t`Keys with at least one active permission`,
				id: "keys",
				label: t`Staff API keys`,
				value: activeKeyCount,
			},
			{
				hint: t`Live customer workspace access`,
				id: "sessions",
				label: t`Active support sessions`,
				tone: sessions.length > 0 ? "primary" : "default",
				value: sessions.length,
			},
			{
				hint: t`Append-only staff actions`,
				id: "audit-30d",
				label: t`Audit events (30d)`,
				value: auditSummaryQuery.data?.count_30d ?? 0,
			},
		],
		[
			principals.length,
			activeKeyCount,
			sessions.length,
			auditSummaryQuery.data?.count_30d,
		],
	);

	const tabs: Array<{ id: StaffTab; label: string; count?: number }> = [
		{ count: principals.length, id: "matrix", label: t`Staff & policies` },
		{
			count: sessions.length,
			id: "sessions",
			label: t`Active support sessions`,
		},
		{ count: activeKeyCount, id: "keys", label: t`Staff API keys` },
		{ id: "audit", label: t`Audit log` },
	];

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Access & staff`}
					description={t`Staff principals, named policy tokens, scoped API keys, active support sessions, and audit events.`}
				/>
			) : null}

			<StatStrip items={statItems} ariaLabel={t`Staff governance metrics`} />

			{rosterQuery.isError ? (
				<Alert color="red" variant="outline">
					<Trans>
						Could not load staff roster. Verify you hold staff:audit or
						staff:grant.
					</Trans>
				</Alert>
			) : null}

			<Group
				gap="xs"
				role="tablist"
				aria-label={t`Staff and keys sections`}
				style={{
					borderBottom: "1px solid var(--mantine-color-default-border)",
					paddingBottom: 8,
				}}
			>
				{tabs.map((tab) => {
					const active = activeTab === tab.id;
					return (
						<Button
							key={tab.id}
							role="tab"
							aria-selected={active}
							size="xs"
							variant={active ? "filled" : "subtle"}
							color={active ? "primary" : "gray"}
							onClick={() => setActiveTab(tab.id)}
						>
							{tab.label}
							{tab.count !== undefined ? ` (${tab.count})` : ""}
						</Button>
					);
				})}
			</Group>

			{activeTab === "matrix" ? (
				rosterQuery.isLoading ? (
					<Group gap="sm">
						<Loader size="xs" />
						<Text size="sm" c="dimmed">
							<Trans>Loading staff policies and roster...</Trans>
						</Text>
					</Group>
				) : (
					<Stack gap="lg">
						<Alert
							color="primary"
							variant="outline"
							icon={<ShieldCheck size={16} weight="light" />}
						>
							<Text size="xs">
								<Trans>
									Every staff endpoint enforces a named policy token rather than
									a blanket admin flag. Policies and staff API keys are audited
									on every grant, mint, and revocation.
								</Trans>
							</Text>
						</Alert>

						<Stack gap="sm">
							<Title order={4}>
								<Trans>Named policy catalogue</Trans>
							</Title>
							<PoliciesObjectPage embedded />
						</Stack>

						<Stack gap="sm">
							<Title order={4}>
								<Trans>Staff principals</Trans>
							</Title>
							<StaffDataView
								objectKey="staff_principal"
								urlNamespace="staff_principals"
								rows={principals}
								columns={principalColumns}
								getRowId={(row) => row.id}
								enableRemoteViews={false}
								isLoading={rosterQuery.isLoading}
								searchPlaceholder={t`Search staff principals by name, email, or role`}
								csvFilename="staff-principals.csv"
								emptyTitle={t`No staff principals found`}
								emptyDescription={t`Named staff accounts will appear here once granted policies.`}
							/>
						</Stack>
					</Stack>
				)
			) : null}

			{activeTab === "sessions" ? (
				<Stack gap="md">
					{revokeError ? (
						<Alert color="red" variant="outline">
							{revokeError}
						</Alert>
					) : null}

					<StaffDataView
						objectKey="support_session"
						urlNamespace="support_sessions"
						rows={sessions}
						columns={sessionColumns}
						getRowId={(row) => row.id}
						enableRemoteViews={false}
						isLoading={rosterQuery.isLoading}
						searchPlaceholder={t`Search active support sessions by staff, workspace, or organisation`}
						csvFilename="active-support-sessions.csv"
						emptyTitle={t`No active support sessions`}
						emptyDescription={t`Temporary customer workspace sessions appear here while active.`}
					/>
				</Stack>
			) : null}

			{activeTab === "keys" ? <StaffApiKeysObjectPage embedded /> : null}

			{activeTab === "audit" ? <AuditLogObjectPage embedded /> : null}
		</Stack>
	);
}
