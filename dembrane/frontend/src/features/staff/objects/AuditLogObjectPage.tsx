import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Badge, Box, Button, Stack, Text, Tooltip } from "@mantine/core";
import { DownloadSimple } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import {
	downloadAuditEventsCsv,
	type StaffAuditEventRecord,
	useStaffAuditEvents,
} from "@/features/staff/governance/api";
import { SplitDrawer, StaffPageHeader } from "@/features/staff/shell";
import {
	DateCell,
	EmailCell,
	EmptyCell,
	type SavedViewPreset,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { getPolicyDescription } from "./policyMeta";

export interface AuditLogObjectPageProps {
	readonly embedded?: boolean;
}

function formatAuditTimestamp(iso: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(parsed);
}

export function AuditLogObjectPage({
	embedded = false,
}: AuditLogObjectPageProps) {
	const [selectedEvent, setSelectedEvent] =
		useState<StaffAuditEventRecord | null>(null);
	const [exportingCsv, setExportingCsv] = useState(false);
	const [exportError, setExportError] = useState<string | null>(null);

	const auditQuery = useStaffAuditEvents({ limit: 200 });
	const events = auditQuery.data?.items ?? [];

	const permissionOptions = useMemo<SelectOption[]>(() => {
		const seen = new Set<string>();
		for (const item of auditQuery.data?.permissions_facet ?? []) {
			seen.add(item.permission);
		}
		for (const event of events) {
			if (event.permission) seen.add(event.permission);
		}
		return Array.from(seen)
			.sort()
			.map((permission) => ({
				color: "gray",
				label: permission,
				value: permission,
			}));
	}, [auditQuery.data?.permissions_facet, events]);

	const targetTypeOptions = useMemo<SelectOption[]>(() => {
		const seen = new Set<string>();
		for (const event of events) {
			if (event.target_type) seen.add(event.target_type);
		}
		return Array.from(seen)
			.sort()
			.map((targetType) => ({
				color: "gray",
				label: targetType,
				value: targetType,
			}));
	}, [events]);

	const handleDownloadServerCsv = async () => {
		setExportError(null);
		setExportingCsv(true);
		try {
			await downloadAuditEventsCsv({ limit: 1000 });
		} catch (err) {
			setExportError(
				err instanceof Error
					? err.message
					: t`Could not export staff audit CSV.`,
			);
		} finally {
			setExportingCsv(false);
		}
	};

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [
					{
						field: "permission",
						operator: "in",
						value: ["staff:grant", "staff:support_join"],
					},
				],
				id: "access_grants",
				name: t`Access & grants`,
			},
			{
				filters: [
					{ field: "permission", operator: "eq", value: "staff:privacy" },
				],
				id: "privacy",
				name: t`Privacy`,
			},
			{
				filters: [
					{
						field: "permission",
						operator: "in",
						value: ["staff:automations", "staff:automations_run"],
					},
				],
				id: "automations",
				name: t`Automations`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<StaffAuditEventRecord>[]>(
		() => [
			{
				accessor: (row) => row.created_at,
				id: "created_at",
				kind: "date",
				label: t`Timestamp`,
				render: (row) => (
					<Text
						size="xs"
						c="dimmed"
						style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
					>
						{formatAuditTimestamp(row.created_at)}
					</Text>
				),
				width: 160,
			},
			{
				accessor: (row) => row.staff_name,
				id: "actor",
				isPrimary: true,
				kind: "text",
				label: t`Actor`,
				minWidth: 150,
				render: (row) =>
					row.staff_name ? (
						<Text size="sm" truncate>
							{row.staff_name}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 170,
			},
			{
				accessor: (row) => row.staff_email ?? row.staff_user_id,
				id: "actor_email",
				kind: "email",
				label: t`Actor email`,
				minWidth: 180,
				render: (row) =>
					row.staff_email ? (
						<EmailCell value={row.staff_email} />
					) : (
						<Text size="xs" ff="monospace" c="dimmed" truncate>
							{row.staff_user_id}
						</Text>
					),
				width: 220,
			},
			{
				accessor: (row) => row.permission,
				groupable: true,
				id: "permission",
				kind: "select",
				label: t`Permission`,
				options: permissionOptions,
				render: (row) => (
					<Tooltip label={getPolicyDescription(row.permission)} withArrow>
						<Badge
							size="xs"
							color="gray"
							variant="outline"
							style={{
								flexShrink: 0,
								fontFamily: "var(--mantine-font-family-monospace)",
								whiteSpace: "nowrap",
							}}
						>
							{row.permission}
						</Badge>
					</Tooltip>
				),
				width: 190,
			},
			{
				accessor: (row) => row.action,
				groupable: true,
				id: "action",
				kind: "text",
				label: t`Action`,
				minWidth: 160,
				render: (row) => (
					<Text size="xs" ff="monospace" truncate>
						{row.action}
					</Text>
				),
				width: 210,
			},
			{
				accessor: (row) => row.target_type,
				groupable: true,
				id: "target_type",
				kind: "select",
				label: t`Target type`,
				options: targetTypeOptions,
				render: (row) =>
					row.target_type ? (
						<Badge
							size="xs"
							color="gray"
							variant="outline"
							style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						>
							{row.target_type}
						</Badge>
					) : (
						<EmptyCell />
					),
				width: 140,
			},
			{
				accessor: (row) => row.target_id,
				id: "target_id",
				kind: "text",
				label: t`Target ID`,
				minWidth: 150,
				render: (row) =>
					row.target_id ? (
						<Text size="xs" ff="monospace" c="dimmed" truncate>
							{row.target_id}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 190,
			},
		],
		[permissionOptions, targetTypeOptions],
	);

	const serverExportButton = (
		<Button
			size="sm"
			variant="default"
			leftSection={<DownloadSimple size={16} weight="light" />}
			loading={exportingCsv}
			onClick={handleDownloadServerCsv}
		>
			<Trans>Export full log CSV</Trans>
		</Button>
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Audit log`}
					description={t`Append-only record of every audited staff action with live actor identity and structured detail.`}
					actions={serverExportButton}
				/>
			) : null}

			{exportError ? (
				<Alert color="red" variant="outline">
					{exportError}
				</Alert>
			) : null}

			{auditQuery.isError ? (
				<Alert color="red" variant="outline">
					<Trans>Could not load staff audit events.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="audit_event"
				urlNamespace={embedded ? "audit_events" : undefined}
				rows={events}
				columns={columns}
				getRowId={(row) => row.id}
				presets={presets}
				enableRemoteViews
				enableCustomFields
				isLoading={auditQuery.isLoading}
				primaryAction={embedded ? serverExportButton : undefined}
				onRowClick={(row) => setSelectedEvent(row)}
				onOpenPeek={(row) => setSelectedEvent(row)}
				openLabel={t`Inspect`}
				searchPlaceholder={t`Search audit log by actor, email, permission, action, or target`}
				csvFilename="staff-audit-log.csv"
				emptyTitle={t`No audit events recorded`}
				emptyDescription={t`Audited staff actions will appear here automatically.`}
			/>

			<SplitDrawer
				opened={selectedEvent !== null}
				onClose={() => setSelectedEvent(null)}
				title={selectedEvent?.action ?? t`Audit event`}
				subtitle={
					selectedEvent ? (
						<DateCell value={selectedEvent.created_at} />
					) : undefined
				}
			>
				{selectedEvent ? (
					<Stack gap="md">
						<Stack gap="xs">
							<Text size="xs" c="dimmed">
								<b>
									<Trans>Actor</Trans>
								</b>
							</Text>
							<Text size="sm">
								{selectedEvent.staff_name ??
									selectedEvent.staff_email ??
									selectedEvent.staff_user_id}
							</Text>
							{selectedEvent.staff_email ? (
								<Text size="xs" c="dimmed">
									{selectedEvent.staff_email}
								</Text>
							) : null}
						</Stack>

						<Stack gap="xs">
							<Text size="xs" c="dimmed">
								<b>
									<Trans>Permission</Trans>
								</b>
							</Text>
							<Text size="sm" ff="monospace">
								{selectedEvent.permission}
							</Text>
							<Text size="xs" c="dimmed">
								{getPolicyDescription(selectedEvent.permission)}
							</Text>
						</Stack>

						<Stack gap="xs">
							<Text size="xs" c="dimmed">
								<b>
									<Trans>Target</Trans>
								</b>
							</Text>
							<Text size="xs" ff="monospace">
								{selectedEvent.target_type ?? t`none`}
								{selectedEvent.target_id ? ` / ${selectedEvent.target_id}` : ""}
							</Text>
						</Stack>

						{selectedEvent.request_id ? (
							<Stack gap="xs">
								<Text size="xs" c="dimmed">
									<b>
										<Trans>Request ID</Trans>
									</b>
								</Text>
								<Text size="xs" ff="monospace">
									{selectedEvent.request_id}
								</Text>
							</Stack>
						) : null}

						<Stack gap="xs">
							<Text size="xs" c="dimmed">
								<b>
									<Trans>Structured event detail (JSON)</Trans>
								</b>
							</Text>
							<Box
								p="sm"
								style={{
									background: "var(--app-surface)",
									border: "1px solid var(--mantine-color-default-border)",
									overflowX: "auto",
								}}
							>
								<pre className="m-0 font-mono text-xs">
									{JSON.stringify(selectedEvent.detail ?? {}, null, 2)}
								</pre>
							</Box>
						</Stack>
					</Stack>
				) : null}
			</SplitDrawer>
		</Stack>
	);
}
