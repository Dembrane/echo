import { t } from "@lingui/core/macro";
import { Box, Group, Stack, Text, UnstyledButton } from "@mantine/core";
import {
	Bell,
	Database,
	GitBranch,
	HandPalm,
	Hourglass,
	Lightning,
	Play,
	Repeat,
} from "@phosphor-icons/react";
import type { CSSProperties, ReactNode } from "react";
import {
	type AutomationStepDef,
	type AutomationStepKind,
	type AutomationStepRunDto,
	formatDuration,
	statusLabel,
	statusToken,
	stepKindLabel,
} from "./api";

export interface AutomationFlowGraphProps {
	readonly steps: readonly AutomationStepDef[];
	readonly stepRuns?: readonly AutomationStepRunDto[];
	readonly selectedKey?: string | null;
	readonly onSelect?: (key: string) => void;
	readonly sourceFile?: string;
}

export interface FlowLayout {
	/** Step keys per rank, top to bottom, in declared order within a rank. */
	readonly rows: string[][];
	readonly edges: Array<{ from: string; to: string }>;
	readonly rank: ReadonlyMap<string, number>;
}

/**
 * Ranks steps top to bottom from their `next` edges (a step without `next`
 * flows to the step declared after it). A step's rank is its longest path from
 * a root, so branches sit side by side and merge below them.
 */
export function layoutFlow(steps: readonly AutomationStepDef[]): FlowLayout {
	const keys = new Set(steps.map((s) => s.key));
	const edges: Array<{ from: string; to: string }> = [];
	steps.forEach((step, i) => {
		const targets =
			step.next ?? (i < steps.length - 1 ? [steps[i + 1].key] : []);
		for (const to of targets)
			if (keys.has(to)) edges.push({ from: step.key, to });
	});
	const rank = new Map<string, number>(steps.map((s) => [s.key, 0]));
	// Bellman-style relaxation; the bound stops a cyclic manifest from looping.
	for (let pass = 0; pass < steps.length; pass++) {
		let changed = false;
		for (const { from, to } of edges) {
			const next = (rank.get(from) ?? 0) + 1;
			if (next > (rank.get(to) ?? 0) && next < steps.length) {
				rank.set(to, next);
				changed = true;
			}
		}
		if (!changed) break;
	}
	const rows: string[][] = [];
	for (const step of steps) {
		const r = rank.get(step.key) ?? 0;
		rows[r] = [...(rows[r] ?? []), step.key];
	}
	return { edges, rank, rows: rows.filter(Boolean) };
}

const KIND_ICON: Record<AutomationStepKind, typeof Play> = {
	action: Play,
	approval: HandPalm,
	branch: GitBranch,
	delay: Hourglass,
	for_each: Repeat,
	notify: Bell,
	query: Database,
	trigger: Lightning,
};

export function StepKindIcon({ kind }: { kind: AutomationStepKind }) {
	const Icon = KIND_ICON[kind];
	return <Icon size={16} weight="light" aria-hidden="true" />;
}

const BAND_HEIGHT = 24;
const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

function columnX(index: number, count: number): number {
	return ((index + 0.5) / count) * 100;
}

export function AutomationFlowGraph({
	steps,
	stepRuns,
	selectedKey,
	onSelect,
	sourceFile,
}: AutomationFlowGraphProps) {
	const { rows, edges } = layoutFlow(steps);
	const byKey = new Map(steps.map((s) => [s.key, s]));
	const runByKey = new Map((stepRuns ?? []).map((r) => [r.step_key, r]));
	const position = new Map<string, { row: number; col: number }>();
	rows.forEach((row, r) => {
		row.forEach((key, c) => {
			position.set(key, { col: c, row: r });
		});
	});

	const band = (r: number): ReactNode => {
		const lines: ReactNode[] = [];
		for (const { from, to } of edges) {
			const a = position.get(from);
			const b = position.get(to);
			if (!a || !b || a.row > r || b.row <= r) continue;
			const x2 = columnX(b.col, rows[b.row].length);
			if (a.row === r) {
				const x1 = columnX(a.col, rows[r].length);
				lines.push(
					<path
						vectorEffect="non-scaling-stroke"
						key={`${from}-${to}`}
						d={`M ${x1} 0 V ${BAND_HEIGHT / 2} H ${x2} V ${BAND_HEIGHT}`}
						data-edge={`${from}->${to}`}
						strokeDasharray={b.row > r + 1 ? "3 3" : undefined}
					/>,
				);
			} else {
				// ponytail: an edge that skips a rank runs dashed through the bands
				// between; add lane routing when manifests need it.
				lines.push(
					<path
						vectorEffect="non-scaling-stroke"
						key={`${from}-${to}`}
						d={`M ${x2} 0 V ${BAND_HEIGHT}`}
						strokeDasharray="3 3"
					/>,
				);
			}
		}
		if (lines.length === 0) return null;
		return (
			<svg
				aria-hidden="true"
				width="100%"
				height={BAND_HEIGHT}
				viewBox={`0 0 100 ${BAND_HEIGHT}`}
				preserveAspectRatio="none"
				style={{ display: "block" }}
			>
				<g
					fill="none"
					stroke="var(--app-control-rule)"
					strokeWidth={1}
					shapeRendering="crispEdges"
				>
					{lines}
				</g>
			</svg>
		);
	};

	return (
		<Stack
			gap="sm"
			data-testid="automation-flow-graph"
			style={{ minWidth: 0, overflow: "hidden" }}
		>
			<Box
				p="md"
				style={{
					background: "var(--mantine-color-body)",
					borderBottom: "var(--app-stroke) solid var(--app-quiet)",
					borderTop: "var(--app-stroke) solid var(--app-quiet)",
				}}
			>
				{rows.map((row, r) => (
					<Box key={row.join("|")}>
						<Box
							style={{
								display: "grid",
								gap: 16,
								gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))`,
							}}
						>
							{row.map((key) => {
								const step = byKey.get(key);
								if (!step) return null;
								const run = runByKey.get(key);
								const selected = selectedKey === key;
								const index = steps.indexOf(step) + 1;
								const duration = formatDuration(run?.duration_ms);
								return (
									<UnstyledButton
										key={key}
										type="button"
										onClick={() => onSelect?.(key)}
										aria-current={selected ? "step" : undefined}
										aria-label={
											run
												? t`Step ${index}: ${step.label}, ${statusLabel(run.status)}`
												: t`Step ${index}: ${step.label}`
										}
										data-step-key={key}
										data-status={run?.status}
										p="sm"
										style={{
											background: selected
												? "var(--app-action-tint)"
												: "var(--app-surface)",
											border: "var(--app-stroke) solid var(--app-quiet)",
											borderLeft: selected
												? "2px solid var(--app-action)"
												: run?.status === "failed"
													? "2px solid var(--app-danger)"
													: "var(--app-stroke) solid var(--app-quiet)",
											minWidth: 0,
										}}
									>
										<Group gap="sm" wrap="nowrap" align="flex-start">
											<Box pt={4}>
												<span
													aria-hidden="true"
													style={{
														background: run
															? statusToken(run.status)
															: "transparent",
														border: run
															? undefined
															: "1px solid var(--app-control-rule)",
														display: "block",
														height: 8,
														width: 8,
													}}
												/>
											</Box>
											<Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
												<Group gap="xs" wrap="nowrap">
													<StepKindIcon kind={step.kind} />
													<Text size="sm" truncate>
														{index}. {step.label}
													</Text>
												</Group>
												<Text size="xs" c="dimmed" ff="monospace" truncate>
													{stepKindLabel(step.kind)} · {step.key}
												</Text>
											</Stack>
											{duration ? (
												<Text size="xs" c="dimmed" style={TABULAR}>
													{duration}
												</Text>
											) : null}
										</Group>
									</UnstyledButton>
								);
							})}
						</Box>
						{r < rows.length - 1 ? band(r) : null}
					</Box>
				))}
				{rows.length === 0 ? (
					<Text size="sm" c="dimmed">
						{t`This automation declares no steps.`}
					</Text>
				) : null}
			</Box>
			{sourceFile ? (
				<Text
					size="xs"
					c="dimmed"
					ff="monospace"
					style={{
						minWidth: 0,
						overflowWrap: "anywhere",
						wordBreak: "break-word",
					}}
				>
					{sourceFile}
				</Text>
			) : null}
		</Stack>
	);
}
