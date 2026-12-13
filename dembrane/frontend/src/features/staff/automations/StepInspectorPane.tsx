import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Box,
	Button,
	Code,
	Group,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { SelectPill } from "@/features/staff/views";
import { StepKindIcon } from "./AutomationFlowGraph";
import {
	type AutomationRunDto,
	type AutomationStepDef,
	type AutomationStepRunDto,
	formatDuration,
	isForbidden,
	statusColor,
	statusLabel,
	stepKindLabel,
	useRetryAutomationRun,
} from "./api";

export interface StepInspectorPaneProps {
	readonly step: AutomationStepDef | null;
	readonly stepRun?: AutomationStepRunDto;
	readonly run?: AutomationRunDto;
	/** Called with the new child run after "Run again from this step". */
	readonly onRetried?: (run: AutomationRunDto) => void;
	readonly onProposeChange?: (stepKey: string) => void;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const HAIRLINE: CSSProperties = {
	borderTop: "var(--app-stroke) solid var(--app-quiet)",
};

function JsonBlock({ label, value }: { label: ReactNode; value: unknown }) {
	if (value === null || value === undefined) return null;
	return (
		<details>
			<summary style={{ cursor: "pointer" }}>
				<Text span size="sm">
					{label}
				</Text>
			</summary>
			<Code block mt="xs">
				{JSON.stringify(value, null, 2)}
			</Code>
		</details>
	);
}

export function StepInspectorPane({
	step,
	stepRun,
	run,
	onRetried,
	onProposeChange,
}: StepInspectorPaneProps) {
	const { write } = useStaffPermissions();
	const retry = useRetryAutomationRun();

	if (!step) {
		return (
			<Text size="sm" c="dimmed">
				<Trans>Select a step to inspect it.</Trans>
			</Text>
		);
	}

	const canRunAgain =
		write("staff:automations_run") &&
		run !== undefined &&
		stepRun !== undefined &&
		(run.status === "failed" || run.status === "succeeded");

	return (
		<Stack gap="md" data-testid="step-inspector">
			<Stack gap="xs">
				<Group gap="xs" wrap="nowrap">
					<StepKindIcon kind={step.kind} />
					<Title order={5}>{step.label}</Title>
				</Group>
				<Group gap="sm">
					<Text size="xs" c="dimmed" ff="monospace">
						{stepKindLabel(step.kind)} · {step.key}
					</Text>
					{stepRun ? (
						<SelectPill
							label={statusLabel(stepRun.status)}
							color={statusColor(stepRun.status)}
						/>
					) : null}
				</Group>
				{step.description ? <Text size="sm">{step.description}</Text> : null}
			</Stack>

			{stepRun ? (
				<Group gap="lg" style={TABULAR}>
					<Text size="xs" c="dimmed">
						<Trans>Duration</Trans>{" "}
						<b>{formatDuration(stepRun.duration_ms) || "0 ms"}</b>
					</Text>
					<Text size="xs" c="dimmed">
						<Trans>Attempt</Trans> <b>{stepRun.attempt}</b>
					</Text>
				</Group>
			) : null}

			{(canRunAgain || (write("staff:automations") && onProposeChange)) && (
				<Group gap="xs" justify="flex-start">
					{canRunAgain && run && stepRun ? (
						<Button
							variant="filled"
							size="xs"
							loading={retry.isPending}
							onClick={() =>
								retry.mutate(
									{
										dry_run: run.dry_run,
										from_step_index: stepRun.step_index,
										runId: run.id,
									},
									{ onSuccess: (child) => onRetried?.(child) },
								)
							}
						>
							<Trans>Run again from this step</Trans>
						</Button>
					) : null}
					{write("staff:automations") && onProposeChange ? (
						<Button
							variant="subtle"
							size="xs"
							onClick={() => onProposeChange(step.key)}
						>
							<Trans>Propose change to this step</Trans>
						</Button>
					) : null}
				</Group>
			)}

			{retry.isError ? (
				<Alert color="red">
					{isForbidden(retry.error)
						? t`Running again needs the staff:automations_run policy.`
						: t`Could not start the new run. Try again.`}
				</Alert>
			) : null}

			{stepRun?.error_message ? (
				<Alert color="red" title={t`Step failed`}>
					<Text size="sm" ff="monospace">
						{stepRun.error_message}
					</Text>
				</Alert>
			) : null}

			{stepRun ? (
				<Stack gap="sm" pt="sm" style={HAIRLINE}>
					<JsonBlock label={t`Input`} value={stepRun.input_json} />
					<JsonBlock label={t`Output`} value={stepRun.output_json} />
					<Box>
						<Text size="sm" mb="xs">
							<Trans>Logs</Trans>
						</Text>
						{stepRun.logs.length > 0 ? (
							<Code block>{stepRun.logs.join("\n")}</Code>
						) : (
							<Text size="xs" c="dimmed">
								<Trans>No log lines.</Trans>
							</Text>
						)}
					</Box>
				</Stack>
			) : (
				<Text size="xs" c="dimmed">
					<Trans>Open a run to see this step's input, output and logs.</Trans>
				</Text>
			)}
		</Stack>
	);
}
