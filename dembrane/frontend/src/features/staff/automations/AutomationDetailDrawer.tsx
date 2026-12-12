import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Box,
	Button,
	Group,
	Loader,
	Stack,
	Switch,
	Tabs,
	Text,
	TextInput,
	Title,
	Tooltip,
} from "@mantine/core";
import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import { SplitDrawer } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { StaffDataView } from "@/features/staff/views";
import { AutomationFlowGraph } from "./AutomationFlowGraph";
import { AutomationRunForm } from "./AutomationRunForm";
import { useAutomationRunColumns } from "./AutomationRunsPage";
import {
	type AutomationDefinitionDto,
	type AutomationRunDto,
	domainLabel,
	formatCronTooltip,
	formatDateTime,
	humanizeCron,
	triggerLabel,
	useAutomation,
	useUpdateAutomation,
} from "./api";
import { ProposeAutomationModal } from "./ProposeAutomationModal";
import { RunDetailDrawer } from "./RunDetailDrawer";
import { StepInspectorPane } from "./StepInspectorPane";

export interface AutomationDetailDrawerProps {
	readonly slug: string | null;
	readonly onClose: () => void;
	readonly hasNext?: boolean;
	readonly hasPrevious?: boolean;
	readonly onNext?: () => void;
	readonly onPrevious?: () => void;
}

const RECENT_RUNS_STATE = {
	density: "compact" as const,
	hiddenColumns: ["workflow"],
};

const HAIRLINE_BOX: CSSProperties = {
	borderBottom: "var(--app-stroke) solid var(--app-quiet)",
	borderTop: "var(--app-stroke) solid var(--app-quiet)",
};

function MetaRow({
	label,
	mono = true,
	value,
}: {
	label: string;
	mono?: boolean;
	value: ReactNode;
}) {
	return (
		<Group gap="md" wrap="nowrap" align="flex-start">
			<Text size="xs" c="dimmed" w={140} style={{ flexShrink: 0 }}>
				{label}
			</Text>
			<Text
				size="sm"
				ff={mono ? "monospace" : undefined}
				style={mono ? { wordBreak: "break-all" } : undefined}
			>
				{value || "·"}
			</Text>
		</Group>
	);
}

function ScheduleValue({
	cron,
	timezone,
}: {
	cron: string | null;
	timezone: string;
}) {
	if (!cron) return null;
	return (
		<Tooltip label={formatCronTooltip(cron, timezone)} withArrow>
			<span>{humanizeCron(cron, timezone)}</span>
		</Tooltip>
	);
}

/** Pause and resume, plus the schedule override, for one automation. */
export function ScheduleControls({
	automation,
}: {
	automation: AutomationDefinitionDto;
}) {
	const { write } = useStaffPermissions();
	const change = write("staff:automations");
	const run = write("staff:automations_run");
	const update = useUpdateAutomation();
	const [override, setOverride] = useState(automation.schedule_override ?? "");
	const dirty = override.trim() !== (automation.schedule_override ?? "");
	const previewCron = override.trim() || automation.default_schedule;
	const defaultLabel = automation.default_schedule
		? humanizeCron(automation.default_schedule, automation.timezone)
		: t`the code default`;
	return (
		<Stack gap="sm" py="sm" style={HAIRLINE_BOX}>
			<Switch
				label={automation.enabled ? t`Active` : t`Paused`}
				description={t`Paused automations skip their schedule and events.`}
				disabled={!change || (!automation.enabled && !run)}
				checked={automation.enabled}
				onChange={(e) =>
					update.mutate({
						enabled: e.currentTarget.checked,
						slug: automation.slug,
					})
				}
			/>
			{automation.trigger_kind === "schedule" ? (
				<Group gap="xs" align="flex-end" wrap="nowrap">
					<TextInput
						disabled={!change || !run}
						label={t`Schedule override`}
						description={
							previewCron
								? t`Runs ${humanizeCron(previewCron, automation.timezone)} (${automation.timezone}). Empty uses ${defaultLabel}.`
								: t`Cron in ${automation.timezone}. Empty uses ${defaultLabel}.`
						}
						placeholder={automation.default_schedule ?? undefined}
						ff="monospace"
						value={override}
						onChange={(e) => setOverride(e.currentTarget.value)}
						style={{ flex: 1 }}
					/>
					{change && run && dirty ? (
						<Button
							size="xs"
							variant="default"
							loading={update.isPending}
							onClick={() =>
								update.mutate({
									schedule_override: override.trim() || null,
									slug: automation.slug,
								})
							}
						>
							<Trans>Save schedule</Trans>
						</Button>
					) : null}
				</Group>
			) : null}
			{update.isError ? (
				<Alert color="red">
					<Trans>Could not save the change. Try again.</Trans>
				</Alert>
			) : null}
		</Stack>
	);
}

export function AutomationDetailDrawer({
	slug,
	onClose,
	hasNext,
	hasPrevious,
	onNext,
	onPrevious,
}: AutomationDetailDrawerProps) {
	const change = useStaffPermissions().write("staff:automations");
	const query = useAutomation(slug);
	const automation = query.data?.automation;
	const recentRuns = query.data?.recent_runs ?? [];
	const [tab, setTab] = useState<string | null>("flow");
	// Keyed by slug so paging to another automation drops the old selection.
	const [selection, setSelection] = useState<{
		slug: string | null;
		key: string;
	} | null>(null);
	const selectedKey = selection?.slug === slug ? selection.key : null;
	const setSelectedKey = (key: string) => setSelection({ key, slug });
	const [runId, setRunId] = useState<string | null>(null);
	const [proposeOpen, setProposeOpen] = useState(false);
	const [proposeStepKey, setProposeStepKey] = useState<string | undefined>();

	const openRun = (run: AutomationRunDto) => setRunId(run.id);
	const actions = useMemo(
		() => (run: AutomationRunDto) => (
			<Button
				size="xs"
				variant="subtle"
				style={{ flexShrink: 0, whiteSpace: "nowrap" }}
				onClick={() => setRunId(run.id)}
			>
				<Trans>Inspect trace</Trans>
			</Button>
		),
		[],
	);
	const runColumns = useAutomationRunColumns(actions);

	const steps = automation?.steps ?? [];
	const activeKey = steps.some((s) => s.key === selectedKey)
		? selectedKey
		: (steps[0]?.key ?? null);
	const activeStep = steps.find((s) => s.key === activeKey) ?? null;

	return (
		<SplitDrawer
			enableKeyboardShortcuts={runId === null && !proposeOpen}
			opened={slug !== null}
			onClose={onClose}
			size="72%"
			title={automation?.name ?? t`Automation`}
			subtitle={
				automation ? (
					<>
						{domainLabel(automation.workflow_domain)} ·{" "}
						{triggerLabel(automation.trigger_kind)}
						{automation.effective_schedule ? (
							<>
								{" · "}
								<ScheduleValue
									cron={automation.effective_schedule}
									timezone={automation.timezone}
								/>
							</>
						) : null}
					</>
				) : undefined
			}
			hasNext={hasNext}
			hasPrevious={hasPrevious}
			onNext={onNext}
			onPrevious={onPrevious}
			actions={
				change && automation ? (
					<Button
						variant="default"
						size="xs"
						onClick={() => {
							setProposeStepKey(undefined);
							setProposeOpen(true);
						}}
					>
						<Trans>Propose change</Trans>
					</Button>
				) : null
			}
		>
			{query.isLoading ? (
				<Group gap="sm">
					<Loader size="sm" />
					<Text size="sm" c="dimmed">
						<Trans>Loading automation...</Trans>
					</Text>
				</Group>
			) : query.isError || !automation ? (
				<Alert color="red">
					<Trans>Could not load this automation. Try again.</Trans>
				</Alert>
			) : (
				<Tabs value={tab} onChange={setTab} keepMounted={false}>
					<Tabs.List>
						<Tabs.Tab value="flow">
							<Trans>Flow and run</Trans>
						</Tabs.Tab>
						<Tabs.Tab value="runs">
							<Trans>Recent runs</Trans>
						</Tabs.Tab>
						<Tabs.Tab value="code">
							<Trans>Code and audit</Trans>
						</Tabs.Tab>
					</Tabs.List>

					<Tabs.Panel value="flow" pt="md">
						<Stack gap="lg">
							{automation.description ? (
								<Text size="sm">{automation.description}</Text>
							) : null}
							<ScheduleControls
								key={automation.updated_at}
								automation={automation}
							/>
							<Box
								style={{
									display: "grid",
									gap: 24,
									gridTemplateColumns: "minmax(0, 46fr) minmax(0, 54fr)",
								}}
							>
								<AutomationFlowGraph
									steps={steps}
									selectedKey={activeKey}
									onSelect={setSelectedKey}
									sourceFile={automation.source_file}
								/>
								<StepInspectorPane
									step={activeStep}
									onProposeChange={(key) => {
										setProposeStepKey(key);
										setProposeOpen(true);
									}}
								/>
							</Box>
							<Stack gap="sm">
								<Title order={5}>
									<Trans>Run this automation</Trans>
								</Title>
								<AutomationRunForm
									key={automation.slug}
									automation={automation}
									onRunCreated={openRun}
								/>
							</Stack>
						</Stack>
					</Tabs.Panel>

					<Tabs.Panel value="runs" pt="md">
						<StaffDataView
							objectKey="automation_run"
							urlNamespace="autoruns"
							enableRemoteViews={false}
							enableCsvExport={false}
							availableLayouts={["table"]}
							defaultState={RECENT_RUNS_STATE}
							rows={recentRuns}
							columns={runColumns}
							getRowId={(run) => run.id}
							emptyTitle={t`No runs yet`}
							emptyDescription={t`Runs of this automation appear here.`}
							onRowClick={openRun}
							onOpenPeek={openRun}
						/>
					</Tabs.Panel>

					<Tabs.Panel value="code" pt="md">
						<Stack gap="md">
							<Stack gap="xs" py="sm" style={HAIRLINE_BOX}>
								<MetaRow label={t`Slug`} value={automation.slug} />
								<MetaRow
									label={t`Source file`}
									value={automation.source_file}
								/>
								<MetaRow
									label={t`Default schedule`}
									mono={false}
									value={
										automation.default_schedule ? (
											<ScheduleValue
												cron={automation.default_schedule}
												timezone={automation.timezone}
											/>
										) : null
									}
								/>
								<MetaRow
									label={t`Schedule override`}
									mono={false}
									value={
										automation.schedule_override ? (
											<ScheduleValue
												cron={automation.schedule_override}
												timezone={automation.timezone}
											/>
										) : null
									}
								/>
								<MetaRow label={t`Timezone`} value={automation.timezone} />
								<MetaRow label={t`Event`} value={automation.event_name ?? ""} />
								<MetaRow
									label={t`Next run`}
									value={formatDateTime(automation.next_run_at)}
								/>
								<MetaRow
									label={t`Updated`}
									value={formatDateTime(automation.updated_at)}
								/>
							</Stack>
							<details>
								<summary style={{ cursor: "pointer" }}>
									<Text span size="sm" c="dimmed">
										<Trans>Technical details</Trans>
									</Text>
								</summary>
								<Box pt="xs">
									<MetaRow label={t`Code hash`} value={automation.code_hash} />
								</Box>
							</details>
							<Text size="sm" c="dimmed">
								<Trans>
									The logic lives in code. Changes go through a ticket and a
									reviewed pull request.
								</Trans>
							</Text>
							<Group gap="xs" justify="flex-start">
								<Button
									disabled={!change}
									variant="filled"
									size="xs"
									onClick={() => {
										setProposeStepKey(undefined);
										setProposeOpen(true);
									}}
								>
									<Trans>Propose change</Trans>
								</Button>
							</Group>
						</Stack>
					</Tabs.Panel>
				</Tabs>
			)}

			{change && proposeOpen && automation ? (
				<ProposeAutomationModal
					opened
					mode="change"
					automation={automation}
					stepKey={proposeStepKey}
					onClose={() => setProposeOpen(false)}
				/>
			) : null}
			<RunDetailDrawer
				runId={runId}
				onClose={() => setRunId(null)}
				onOpenRun={setRunId}
			/>
		</SplitDrawer>
	);
}
