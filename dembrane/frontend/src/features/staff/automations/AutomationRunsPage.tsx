import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group, Stack } from "@mantine/core";
import { type ReactNode, useMemo, useState } from "react";
import { StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	type SavedViewPreset,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import {
	type AutomationRunDto,
	type AutomationRunStatus,
	type AutomationRunTriggerKind,
	domainLabel,
	formatDuration,
	isForbidden,
	statusColor,
	statusLabel,
	triggerLabel,
	useAutomationRuns,
	useRetryAutomationRun,
	WORKFLOW_DOMAINS,
} from "./api";
import { RunDetailDrawer } from "./RunDetailDrawer";

const RUN_STATUSES: readonly AutomationRunStatus[] = [
	"queued",
	"running",
	"waiting",
	"succeeded",
	"failed",
	"cancelled",
];
const RUN_TRIGGERS: readonly AutomationRunTriggerKind[] = [
	"schedule",
	"event",
	"manual",
	"dry_run",
	"retry",
];
const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;

/** One atomic value per column; `actions` renders the fixed-width last cell. */
export function useAutomationRunColumns(
	actions: (run: AutomationRunDto) => ReactNode,
): readonly StaffColumnDef<AutomationRunDto>[] {
	return useMemo<readonly StaffColumnDef<AutomationRunDto>[]>(
		() => [
			{
				accessor: (run) => run.automation_name,
				aggregation: { kind: "count" },
				id: "automation",
				isPrimary: true,
				kind: "text",
				label: t`Automation`,
				minWidth: 160,
				sortable: true,
				width: 220,
			},
			{
				accessor: (run) => run.workflow_domain,
				groupable: true,
				id: "workflow",
				kind: "select",
				label: t`Workflow`,
				options: WORKFLOW_DOMAINS.map((d) => ({
					label: domainLabel(d),
					value: d,
				})),
				width: 150,
			},
			{
				accessor: (run) => run.trigger_kind,
				groupable: true,
				id: "trigger",
				kind: "select",
				label: t`Trigger`,
				options: RUN_TRIGGERS.map((k) => ({
					label: triggerLabel(k),
					value: k,
				})),
				width: 130,
			},
			{
				accessor: (run) => (run.dry_run ? "dry_run" : "live"),
				groupable: true,
				id: "mode",
				kind: "select",
				label: t`Mode`,
				options: [
					{ color: "primary", label: t`Live`, value: "live" },
					{ color: "gray", label: t`Dry run`, value: "dry_run" },
				],
				width: 120,
			},
			{
				accessor: (run) => run.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: RUN_STATUSES.map((s) => ({
					color: statusColor(s),
					label: statusLabel(s),
					value: s,
				})),
				width: 130,
			},
			{
				accessor: (run) => run.actor_email ?? t`System`,
				id: "actor",
				kind: "text",
				label: t`Actor`,
				width: 200,
			},
			{
				accessor: (run) => run.duration_ms,
				aggregation: { format: "number", kind: "avg" },
				align: "right",
				csvValue: (run) => run.duration_ms,
				id: "duration",
				kind: "number",
				label: t`Duration`,
				render: (run) => (
					<span style={TABULAR}>{formatDuration(run.duration_ms)}</span>
				),
				width: 120,
			},
			{
				accessor: (run) => run.started_at ?? run.created_at,
				id: "started",
				kind: "date",
				label: t`Started`,
				sortable: true,
				width: 160,
			},
			{
				accessor: () => "",
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 244,
				render: (run) => actions(run),
				resizable: false,
				sortable: false,
				width: 244,
			},
		],
		[actions],
	);
}

function runPresets(): SavedViewPreset[] {
	return [
		{
			id: "all",
			name: t`All runs`,
			sorts: [{ direction: "desc", field: "started" }],
		},
		{
			filters: [{ field: "status", operator: "eq", value: "failed" }],
			id: "failed",
			name: t`Failed`,
		},
		{
			filters: [{ field: "mode", operator: "eq", value: "dry_run" }],
			id: "dry_runs",
			name: t`Dry runs`,
		},
		{
			filters: [{ field: "trigger", operator: "eq", value: "retry" }],
			id: "reruns",
			name: t`Reruns`,
		},
	];
}

const ACTION_BUTTON = { flexShrink: 0, whiteSpace: "nowrap" } as const;
const ACTION_GROUP = { flexShrink: 0, whiteSpace: "nowrap" } as const;

export function AutomationRunsPage() {
	const canRetry = useStaffPermissions().write("staff:automations_run");
	const runsQuery = useAutomationRuns();
	const retry = useRetryAutomationRun();
	const { mutate: retryRun, isPending: retrying } = retry;
	const retryingId = retry.variables?.runId;
	const [runId, setRunId] = useState<string | null>(null);
	const rows = runsQuery.data ?? [];

	const actions = useMemo(
		() => (run: AutomationRunDto) => (
			<Group gap={4} wrap="nowrap" style={ACTION_GROUP}>
				<Button
					size="xs"
					variant="subtle"
					style={ACTION_BUTTON}
					onClick={() => setRunId(run.id)}
				>
					<Trans>Inspect trace</Trans>
				</Button>
				{canRetry && run.status === "failed" ? (
					<Button
						size="xs"
						variant="subtle"
						style={ACTION_BUTTON}
						loading={retrying && retryingId === run.id}
						onClick={() =>
							retryRun(
								{ dry_run: run.dry_run, runId: run.id },
								{ onSuccess: (child) => setRunId(child.id) },
							)
						}
					>
						<Trans>Run again</Trans>
					</Button>
				) : null}
			</Group>
		),
		[canRetry, retryRun, retrying, retryingId],
	);
	const columns = useAutomationRunColumns(actions);
	const presets = useMemo(runPresets, []);

	return (
		<Stack gap="lg" style={{ maxWidth: "100%", minWidth: 0 }}>
			<StaffPageHeader
				title={t`Automation runs`}
				description={t`Every run of every automation, with its step trace.`}
			/>

			{runsQuery.isError ? (
				<Alert color="red">
					<Trans>Could not load automation runs. Try again.</Trans>
				</Alert>
			) : null}
			{retry.isError ? (
				<Alert color="red">
					{isForbidden(retry.error)
						? t`Running again needs the staff:automations_run policy.`
						: t`Could not start the new run. Try again.`}
				</Alert>
			) : null}

			<StaffDataView
				objectKey="automation_run"
				rows={rows}
				columns={columns}
				getRowId={(run) => run.id}
				presets={presets}
				enableCsvExport
				csvFilename="automation-runs"
				searchPlaceholder={t`Search runs`}
				isLoading={runsQuery.isLoading}
				emptyTitle={t`No automation runs yet`}
				emptyDescription={t`Runs appear here once an automation starts.`}
				onRowClick={(run) => setRunId(run.id)}
				onOpenPeek={(run) => setRunId(run.id)}
			/>

			<RunDetailDrawer
				runId={runId}
				onClose={() => setRunId(null)}
				onOpenRun={setRunId}
			/>
		</Stack>
	);
}
