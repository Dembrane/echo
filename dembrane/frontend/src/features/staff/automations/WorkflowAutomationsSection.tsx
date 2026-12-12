import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group, Stack, Title } from "@mantine/core";
import { Plus } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { StaffDataView } from "@/features/staff/views";
import { AutomationDetailDrawer } from "./AutomationDetailDrawer";
import { useAutomationColumns } from "./AutomationsPage";
import {
	type AutomationDefinitionDto,
	domainLabel,
	useAutomations,
	useUpdateAutomation,
	type WorkflowDomain,
} from "./api";
import { ProposeAutomationModal } from "./ProposeAutomationModal";

const ACTION_BUTTON = { flexShrink: 0, whiteSpace: "nowrap" } as const;
const ACTION_GROUP = { flexShrink: 0, whiteSpace: "nowrap" } as const;
const COMPACT_STATE = {
	density: "compact" as const,
	hiddenColumns: ["slug", "workflow", "failed_30d"],
};
const WORKFLOW_COLUMN_WIDTHS: Readonly<
	Record<string, { minWidth?: number; width: number }>
> = {
	actions: { minWidth: 212, width: 212 },
	last_run: { width: 144 },
	last_status: { width: 144 },
	name: { minWidth: 160, width: 200 },
	runs: { width: 96 },
	schedule: { width: 184 },
	status: { width: 104 },
	trigger: { width: 112 },
};

export function WorkflowAutomationsSection({
	domain,
}: {
	domain: WorkflowDomain;
}) {
	const { write } = useStaffPermissions();
	const change = write("staff:automations");
	const run = write("staff:automations_run");
	const query = useAutomations({ domain });
	const update = useUpdateAutomation();
	const { mutate: updateAutomation, isPending: updating } = update;
	const updatingSlug = update.variables?.slug;
	const rows = query.data ?? [];
	const [slug, setSlug] = useState<string | null>(null);
	const [proposeOpen, setProposeOpen] = useState(false);

	const actions = useMemo(
		() => (a: AutomationDefinitionDto) => (
			<Group gap={4} wrap="nowrap" style={ACTION_GROUP}>
				<Button
					size="xs"
					variant="subtle"
					style={ACTION_BUTTON}
					disabled={!change || (!a.enabled && !run)}
					loading={updating && updatingSlug === a.slug}
					onClick={() =>
						updateAutomation({ enabled: !a.enabled, slug: a.slug })
					}
				>
					{a.enabled ? t`Pause` : t`Resume`}
				</Button>
				<Button
					size="xs"
					variant="subtle"
					style={ACTION_BUTTON}
					onClick={() => setSlug(a.slug)}
				>
					<Trans>Inspect</Trans>
				</Button>
			</Group>
		),
		[updateAutomation, updating, updatingSlug, change, run],
	);
	const baseColumns = useAutomationColumns(actions);
	const columns = useMemo(
		() =>
			baseColumns.map((col) => {
				const sizing = WORKFLOW_COLUMN_WIDTHS[col.id];
				return sizing ? { ...col, ...sizing } : col;
			}),
		[baseColumns],
	);

	return (
		<Stack gap="sm" data-testid={`workflow-automations-${domain}`}>
			<Group justify="space-between" gap="sm">
				<Title order={5}>
					<Trans>Automations</Trans>
				</Title>
				<Button
					variant="default"
					size="xs"
					leftSection={<Plus size={16} weight="light" />}
					disabled={!change}
					onClick={() => setProposeOpen(true)}
				>
					<Trans>Propose new automation</Trans>
				</Button>
			</Group>

			{query.isError || update.isError ? (
				<Alert color="red">
					{query.isError
						? t`Could not load automations. Try again.`
						: t`Could not save the change. Try again.`}
				</Alert>
			) : null}

			<StaffDataView
				objectKey="automation"
				urlNamespace="auto"
				enableRemoteViews={false}
				enableCsvExport={false}
				availableLayouts={["table"]}
				defaultState={COMPACT_STATE}
				rows={rows}
				columns={columns}
				getRowId={(a) => a.slug}
				isLoading={query.isLoading}
				emptyTitle={t`No ${domainLabel(domain)} automations yet`}
				emptyDescription={t`Propose one and engineering builds it in code.`}
				onRowClick={(a) => setSlug(a.slug)}
				onOpenPeek={(a) => setSlug(a.slug)}
			/>

			<AutomationDetailDrawer slug={slug} onClose={() => setSlug(null)} />
			{change && proposeOpen ? (
				<ProposeAutomationModal
					opened
					mode="new"
					domain={domain}
					onClose={() => setProposeOpen(false)}
				/>
			) : null}
		</Stack>
	);
}
