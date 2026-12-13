import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Box, Button, Group, Loader, Stack, Text } from "@mantine/core";
import { type CSSProperties, useState } from "react";
import { SplitDrawer } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { SelectPill } from "@/features/staff/views";
import { AutomationFlowGraph } from "./AutomationFlowGraph";
import {
	type AutomationRunDto,
	type AutomationStepDef,
	type AutomationStepRunDto,
	formatDateTime,
	formatDuration,
	isForbidden,
	statusColor,
	statusLabel,
	triggerLabel,
	useAutomation,
	useAutomationRun,
	useRetryAutomationRun,
} from "./api";
import { ProposeAutomationModal } from "./ProposeAutomationModal";
import { StepInspectorPane } from "./StepInspectorPane";

export interface RunDetailDrawerProps {
	readonly runId: string | null;
	readonly onClose: () => void;
	/** Opens another run, for example the child run a rerun created. */
	readonly onOpenRun: (runId: string) => void;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

/**
 * The graph comes from the automation's code manifest. When that manifest no
 * longer matches the run (the code changed since), the run's own step records
 * draw a linear graph instead.
 */
export function stepsForRun(
	defs: readonly AutomationStepDef[] | undefined,
	stepRuns: readonly AutomationStepRunDto[],
): AutomationStepDef[] {
	const keys = new Set(defs?.map((d) => d.key));
	if (defs && defs.length > 0 && stepRuns.every((r) => keys.has(r.step_key))) {
		return [...defs];
	}
	return [...stepRuns]
		.sort((a, b) => a.step_index - b.step_index)
		.map((r) => ({ key: r.step_key, kind: r.step_kind, label: r.step_label }));
}

export function RunDetailDrawer({
	runId,
	onClose,
	onOpenRun,
}: RunDetailDrawerProps) {
	const runQuery = useAutomationRun(runId);
	const run = runQuery.data;
	const automationQuery = useAutomation(run?.automation_slug ?? null);
	const automation = automationQuery.data?.automation;
	const { write } = useStaffPermissions();
	const retry = useRetryAutomationRun();
	// Keyed by run so opening another run drops the old selection.
	const [selection, setSelection] = useState<{
		runId: string | null;
		key: string;
	} | null>(null);
	const selectedKey = selection?.runId === runId ? selection.key : null;
	const setSelectedKey = (key: string) => setSelection({ key, runId });
	const [proposeOpen, setProposeOpen] = useState(false);
	const [proposeStepKey, setProposeStepKey] = useState<string | undefined>();

	const stepRuns = run?.steps ?? [];
	const steps = stepsForRun(automation?.steps, stepRuns);
	const failedStep = stepRuns.find((s) => s.status === "failed");
	const activeKey = steps.some((s) => s.key === selectedKey)
		? selectedKey
		: (failedStep?.step_key ?? steps[0]?.key ?? null);
	const activeStep = steps.find((s) => s.key === activeKey) ?? null;
	const activeStepRun = stepRuns.find((s) => s.step_key === activeKey);

	const openRun = (child: AutomationRunDto) => onOpenRun(child.id);

	const proposeAutomation = automation ?? {
		name: run?.automation_name ?? "",
		slug: run?.automation_slug ?? "",
		source_file: "",
		steps,
		workflow_domain: run?.workflow_domain ?? "support",
	};

	return (
		<SplitDrawer
			enableKeyboardShortcuts={!proposeOpen}
			opened={runId !== null}
			onClose={onClose}
			size="72%"
			title={run ? run.automation_name : t`Automation run`}
			subtitle={
				run
					? `${triggerLabel(run.trigger_kind)} · ${run.dry_run ? t`Dry run` : t`Live`} · ${formatDateTime(run.started_at ?? run.created_at)}`
					: undefined
			}
			actions={
				run ? (
					<Group gap="xs" wrap="nowrap">
						{write("staff:automations_run") && run.status === "failed" ? (
							<Button
								variant="filled"
								size="xs"
								loading={retry.isPending}
								onClick={() =>
									retry.mutate(
										{
											dry_run: run.dry_run,
											from_step_index: failedStep?.step_index,
											runId: run.id,
										},
										{ onSuccess: openRun },
									)
								}
							>
								<Trans>Run again from failed step</Trans>
							</Button>
						) : null}
						<Button
							variant="default"
							size="xs"
							disabled={!write("staff:automations")}
							onClick={() => {
								setProposeStepKey(failedStep?.step_key);
								setProposeOpen(true);
							}}
						>
							<Trans>Propose fix ticket</Trans>
						</Button>
					</Group>
				) : null
			}
		>
			{runQuery.isLoading ? (
				<Group gap="sm">
					<Loader size="sm" />
					<Text size="sm" c="dimmed">
						<Trans>Loading run...</Trans>
					</Text>
				</Group>
			) : runQuery.isError || !run ? (
				<Alert color="red">
					<Trans>Could not load this run. Try again.</Trans>
				</Alert>
			) : (
				<Stack gap="md" data-testid="run-detail">
					<Group gap="lg" style={TABULAR}>
						<SelectPill
							label={statusLabel(run.status)}
							color={statusColor(run.status)}
						/>
						<Text size="xs" c="dimmed">
							<Trans>Duration</Trans>{" "}
							<b>{formatDuration(run.duration_ms) || "0 ms"}</b>
						</Text>
						<Text size="xs" c="dimmed">
							<Trans>Actor</Trans> <b>{run.actor_email ?? t`System`}</b>
						</Text>
						{run.parent_run_id ? (
							<Button
								variant="subtle"
								size="xs"
								onClick={() =>
									run.parent_run_id && onOpenRun(run.parent_run_id)
								}
							>
								<Trans>Open original run</Trans>
							</Button>
						) : null}
					</Group>

					{retry.isError ? (
						<Alert color="red">
							{isForbidden(retry.error)
								? t`Running again needs the staff:automations_run policy.`
								: t`Could not start the new run. Try again.`}
						</Alert>
					) : null}
					{run.error_message ? (
						<Alert color="red" title={t`Run failed`}>
							<Text size="sm" ff="monospace">
								{run.error_message}
							</Text>
						</Alert>
					) : null}

					<Box
						style={{
							display: "grid",
							gap: 24,
							gridTemplateColumns: "minmax(0, 46fr) minmax(0, 54fr)",
						}}
					>
						<Box style={{ minWidth: 0, overflow: "hidden" }}>
							<AutomationFlowGraph
								steps={steps}
								stepRuns={stepRuns}
								selectedKey={activeKey}
								onSelect={setSelectedKey}
								sourceFile={automation?.source_file}
							/>
						</Box>
						<Box style={{ minWidth: 0, overflow: "hidden" }}>
							<StepInspectorPane
								step={activeStep}
								stepRun={activeStepRun}
								run={run}
								onRetried={openRun}
								onProposeChange={(key) => {
									setProposeStepKey(key);
									setProposeOpen(true);
								}}
							/>
						</Box>
					</Box>
				</Stack>
			)}

			{write("staff:automations") && proposeOpen && run ? (
				<ProposeAutomationModal
					opened
					mode="change"
					automation={proposeAutomation}
					runId={run.id}
					stepKey={proposeStepKey}
					onClose={() => setProposeOpen(false)}
				/>
			) : null}
		</SplitDrawer>
	);
}
