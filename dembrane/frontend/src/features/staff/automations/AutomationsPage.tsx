import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group, Stack, Tooltip } from "@mantine/core";
import { Plus } from "@phosphor-icons/react";
import { type ReactNode, useMemo, useState } from "react";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	type SavedViewPreset,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { AutomationDetailDrawer } from "./AutomationDetailDrawer";
import {
	type AutomationDefinitionDto,
	type AutomationRunStatus,
	type AutomationTriggerKind,
	domainLabel,
	formatCronTooltip,
	humanizeCron,
	statusColor,
	statusLabel,
	triggerLabel,
	useAutomations,
	WORKFLOW_DOMAINS,
} from "./api";
import { ProposeAutomationModal } from "./ProposeAutomationModal";

const LAST_STATUSES: readonly AutomationRunStatus[] = [
	"queued",
	"running",
	"waiting",
	"succeeded",
	"failed",
	"cancelled",
];
const TRIGGERS: readonly AutomationTriggerKind[] = [
	"schedule",
	"event",
	"manual",
];

/** One atomic value per column; `actions` renders the fixed-width last cell. */
export function useAutomationColumns(
	actions: (automation: AutomationDefinitionDto) => ReactNode,
): readonly StaffColumnDef<AutomationDefinitionDto>[] {
	return useMemo<readonly StaffColumnDef<AutomationDefinitionDto>[]>(
		() => [
			{
				accessor: (a) => a.name,
				aggregation: { kind: "count" },
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`Name`,
				minWidth: 160,
				sortable: true,
				width: 240,
			},
			{
				accessor: (a) => a.slug,
				id: "slug",
				kind: "text",
				label: t`Slug`,
				render: (a) => (
					<span style={{ fontFamily: "var(--mantine-font-family-monospace)" }}>
						{a.slug}
					</span>
				),
				width: 220,
			},
			{
				accessor: (a) => a.workflow_domain,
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
				accessor: (a) => a.trigger_kind,
				groupable: true,
				id: "trigger",
				kind: "select",
				label: t`Trigger`,
				options: TRIGGERS.map((k) => ({ label: triggerLabel(k), value: k })),
				width: 120,
			},
			{
				accessor: (a) =>
					a.effective_schedule
						? humanizeCron(a.effective_schedule, a.timezone)
						: (a.event_name ?? humanizeCron(null, a.timezone)),
				id: "schedule",
				kind: "text",
				label: t`Schedule`,
				render: (a) =>
					a.effective_schedule ? (
						<Tooltip
							label={formatCronTooltip(a.effective_schedule, a.timezone)}
							withArrow
						>
							<span>{humanizeCron(a.effective_schedule, a.timezone)}</span>
						</Tooltip>
					) : a.event_name ? (
						<span
							style={{ fontFamily: "var(--mantine-font-family-monospace)" }}
						>
							{a.event_name}
						</span>
					) : (
						<span>{humanizeCron(null, a.timezone)}</span>
					),
				width: 184,
			},
			{
				accessor: (a) => (a.enabled ? "active" : "paused"),
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "green", label: t`Active`, value: "active" },
					{ color: "gray", label: t`Paused`, value: "paused" },
				],
				width: 110,
			},
			{
				accessor: (a) => a.run_count,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				id: "runs",
				kind: "number",
				label: t`Runs`,
				width: 90,
			},
			{
				accessor: (a) => a.failed_count_30d,
				aggregation: { format: "number", kind: "sum" },
				align: "right",
				defaultHidden: true,
				id: "failed_30d",
				kind: "number",
				label: t`Failed runs 30d`,
				width: 130,
			},
			{
				accessor: (a) => a.last_status,
				groupable: true,
				id: "last_status",
				kind: "select",
				label: t`Last status`,
				options: LAST_STATUSES.map((s) => ({
					color: statusColor(s),
					label: statusLabel(s),
					value: s,
				})),
				width: 130,
			},
			{
				accessor: (a) => a.last_run_at,
				id: "last_run",
				kind: "date",
				label: t`Last run`,
				sortable: true,
				width: 150,
			},
			{
				accessor: () => "",
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 244,
				render: (a) => actions(a),
				resizable: false,
				sortable: false,
				width: 244,
			},
		],
		[actions],
	);
}

function automationPresets(): SavedViewPreset[] {
	return [
		{ id: "all", name: t`All` },
		{
			filters: [{ field: "status", operator: "eq", value: "active" }],
			id: "active",
			name: t`Active`,
		},
		{
			filters: [{ field: "status", operator: "eq", value: "paused" }],
			id: "paused",
			name: t`Paused`,
		},
		{
			filters: [{ field: "failed_30d", operator: "gt", value: 0 }],
			id: "failed_recently",
			name: t`Failed recently`,
		},
	];
}

const ACTION_BUTTON = { flexShrink: 0, whiteSpace: "nowrap" } as const;
const ACTION_GROUP = { flexShrink: 0, whiteSpace: "nowrap" } as const;

export function AutomationsPage() {
	const change = useStaffPermissions().write("staff:automations");
	const query = useAutomations();
	const rows = query.data ?? [];
	const [slug, setSlug] = useState<string | null>(null);
	const [proposal, setProposal] = useState<
		| { mode: "new" }
		| { mode: "change"; automation: AutomationDefinitionDto }
		| null
	>(null);

	const actions = useMemo(
		() => (a: AutomationDefinitionDto) => (
			<Group gap={4} wrap="nowrap" style={ACTION_GROUP}>
				<Button
					size="xs"
					variant="subtle"
					style={ACTION_BUTTON}
					onClick={() => setSlug(a.slug)}
				>
					<Trans>Inspect</Trans>
				</Button>
				<Button
					size="xs"
					variant="subtle"
					style={ACTION_BUTTON}
					disabled={!change}
					onClick={() => setProposal({ automation: a, mode: "change" })}
				>
					<Trans>Propose change</Trans>
				</Button>
			</Group>
		),
		[change],
	);
	const columns = useAutomationColumns(actions);
	const presets = useMemo(automationPresets, []);

	const stats: StatStripItem[] = [
		{ id: "total", label: t`Total automations`, value: rows.length },
		{
			id: "active",
			label: t`Active`,
			tone: "positive",
			value: rows.filter((a) => a.enabled).length,
		},
		{
			id: "scheduled",
			label: t`Scheduled`,
			value: rows.filter((a) => a.trigger_kind === "schedule").length,
		},
		{
			id: "failed",
			label: t`Failed runs 30d`,
			tone: rows.some((a) => a.failed_count_30d > 0) ? "danger" : "default",
			value: rows.reduce((sum, a) => sum + a.failed_count_30d, 0),
		},
	];

	const index = rows.findIndex((a) => a.slug === slug);

	return (
		<Stack gap="lg" style={{ maxWidth: "100%", minWidth: 0 }}>
			<StaffPageHeader
				title={t`Automations`}
				description={t`Automations live in code. Inspect them, run them dry or live, and propose changes.`}
				primaryAction={
					<Button
						variant="filled"
						size="xs"
						leftSection={<Plus size={16} weight="light" />}
						disabled={!change}
						onClick={() => setProposal({ mode: "new" })}
					>
						<Trans>Propose new automation</Trans>
					</Button>
				}
			/>

			<StatStrip items={stats} ariaLabel={t`Automations summary`} />

			{query.isError ? (
				<Alert color="red">
					<Trans>Could not load automations. Try again.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="automation"
				rows={rows}
				columns={columns}
				getRowId={(a) => a.slug}
				presets={presets}
				enableCsvExport
				csvFilename="automations"
				searchPlaceholder={t`Search automations`}
				isLoading={query.isLoading}
				emptyTitle={t`No automations yet`}
				emptyDescription={t`Automations appear here once they ship in code.`}
				onRowClick={(a) => setSlug(a.slug)}
				onOpenPeek={(a) => setSlug(a.slug)}
			/>

			<AutomationDetailDrawer
				slug={slug}
				onClose={() => setSlug(null)}
				hasPrevious={index > 0}
				hasNext={index >= 0 && index < rows.length - 1}
				onPrevious={index > 0 ? () => setSlug(rows[index - 1].slug) : undefined}
				onNext={
					index >= 0 && index < rows.length - 1
						? () => setSlug(rows[index + 1].slug)
						: undefined
				}
			/>

			{proposal?.mode === "change" ? (
				<ProposeAutomationModal
					opened
					mode="change"
					automation={proposal.automation}
					onClose={() => setProposal(null)}
				/>
			) : proposal?.mode === "new" ? (
				<ProposeAutomationModal
					opened
					mode="new"
					onClose={() => setProposal(null)}
				/>
			) : null}
		</Stack>
	);
}
