import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	NumberInput,
	SegmentedControl,
	Select,
	Stack,
	Tabs,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import {
	Clock,
	FloppyDisk,
	Play,
	StopCircle,
	Users,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { SplitDrawer } from "@/features/staff/shell";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import {
	type EmailFlowDto,
	type EmailFlowEnrollmentDto,
	type EmailFlowEnrollmentStatus,
	type EmailFlowStepSpec,
	type FlowDryRunCandidate,
	type FlowDryRunResponse,
	useDryRunFlow,
	useFlow,
	useFlowEnrollments,
	useStopFlowEnrollment,
	useUpdateFlow,
} from "./api";
import {
	EnrollmentStatusBadge,
	exclusionReasonLabel,
	FlowTriggerBadge,
	formatDateTime,
	MessageClassBadge,
	NO_TRUNCATE_BADGE_STYLES,
	stopConditionLabel,
	TopicBadge,
} from "./labels";

const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;
const HAIRLINE_TOP = { borderTop: "1px solid var(--app-quiet)" } as const;
const TIMELINE_LEFT = { borderLeft: "2px solid var(--app-quiet)" } as const;

export type FlowDetailInitialTab = "steps" | "dry-run" | "enrollments";

export interface FlowDetailDrawerProps {
	readonly flowId: string | null;
	readonly initialTab?: FlowDetailInitialTab;
	readonly onClose: () => void;
}

function formatStepTiming(step: EmailFlowStepSpec, index: number): string {
	if (typeof step.offsetMinutesBeforeStart === "number") {
		const hours = Math.round(step.offsetMinutesBeforeStart / 60);
		if (hours >= 24 && hours % 24 === 0) {
			const days = hours / 24;
			return t`Step ${index + 1} · ${days}d before start`;
		}
		if (hours >= 1) {
			return t`Step ${index + 1} · ${hours}h before start`;
		}
		return t`Step ${index + 1} · ${step.offsetMinutesBeforeStart}m before start`;
	}
	const delay = step.delayHours ?? 0;
	if (delay === 0) return t`Step ${index + 1} · Immediate (within quiet hours)`;
	if (delay >= 24 && delay % 24 === 0) {
		const days = delay / 24;
		return t`Step ${index + 1} · +${days}d after trigger`;
	}
	return t`Step ${index + 1} · +${delay}h after trigger`;
}

export function FlowDetailDrawer({
	flowId,
	initialTab = "steps",
	onClose,
}: FlowDetailDrawerProps) {
	const flowQuery = useFlow(flowId);
	const flow = flowQuery.data?.flow ?? null;
	const [activeTab, setActiveTab] = useState<string>(initialTab);

	useEffect(() => {
		if (flowId !== null) {
			setActiveTab(initialTab);
		}
	}, [initialTab, flowId]);

	return (
		<SplitDrawer
			opened={flowId !== null}
			onClose={onClose}
			size="72%"
			title={flow ? flow.name : t`Automated flow`}
			subtitle={
				flow ? (
					<Group gap="xs" wrap="wrap">
						<FlowTriggerBadge kind={flow.triggerKind} />
						<MessageClassBadge messageClass={flow.messageClass} />
						<TopicBadge topic={flow.topic} />
						<Badge
							size="sm"
							variant="outline"
							color={flow.active ? "green" : "gray"}
							styles={NO_TRUNCATE_BADGE_STYLES}
						>
							{flow.active ? t`Active` : t`Inactive`}
						</Badge>
					</Group>
				) : undefined
			}
		>
			{flowQuery.isLoading ? (
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Loading flow details...</Trans>
					</Text>
				</Group>
			) : flowQuery.isError || !flow ? (
				<Alert color="red">
					<Trans>Could not load this automated flow.</Trans>
				</Alert>
			) : (
				<Tabs
					value={activeTab}
					onChange={(v) => setActiveTab(v ?? "steps")}
					keepMounted={false}
				>
					<Tabs.List>
						<Tabs.Tab value="steps">
							<Trans>Steps and settings</Trans>
						</Tabs.Tab>
						<Tabs.Tab value="dry-run">
							<Trans>Dry run</Trans>
						</Tabs.Tab>
						<Tabs.Tab value="enrollments">
							<Trans>Enrolments</Trans>
						</Tabs.Tab>
					</Tabs.List>

					<Tabs.Panel value="steps" pt="md">
						<FlowStepsPanel flow={flow} />
					</Tabs.Panel>

					<Tabs.Panel value="dry-run" pt="md">
						<FlowDryRunPanel flow={flow} />
					</Tabs.Panel>

					<Tabs.Panel value="enrollments" pt="md">
						<FlowEnrollmentsPanel flow={flow} />
					</Tabs.Panel>
				</Tabs>
			)}
		</SplitDrawer>
	);
}

function FlowStepsPanel({ flow }: { flow: EmailFlowDto }) {
	const [locale, setLocale] = useState<"en-US" | "nl-NL">("en-US");
	const [quietStartHour, setQuietStartHour] = useState<number>(
		flow.quietStartHour,
	);
	const [quietEndHour, setQuietEndHour] = useState<number>(flow.quietEndHour);
	const [maxMarketingPer7d, setMaxMarketingPer7d] = useState<number>(
		flow.maxMarketingPer7d,
	);
	const [steps, setSteps] = useState<EmailFlowStepSpec[]>([...flow.steps]);
	const [savedNote, setSavedNote] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	useEffect(() => {
		setQuietStartHour(flow.quietStartHour);
		setQuietEndHour(flow.quietEndHour);
		setMaxMarketingPer7d(flow.maxMarketingPer7d);
		setSteps([...flow.steps]);
		setSavedNote(null);
		setErrorMsg(null);
	}, [flow]);

	const updateMutation = useUpdateFlow();

	const updateStepField = (
		index: number,
		field: "subjectByLocale" | "bodyMarkdownByLocale",
		value: string,
	) => {
		setSteps((prev) =>
			prev.map((step, i) =>
				i === index
					? {
							...step,
							[field]: {
								...step[field],
								[locale]: value,
							},
						}
					: step,
			),
		);
	};

	const handleSave = async () => {
		setSavedNote(null);
		setErrorMsg(null);
		try {
			await updateMutation.mutateAsync({
				id: flow.id,
				payload: {
					maxMarketingPer7d,
					quietEndHour,
					quietStartHour,
					steps,
				},
			});
			setSavedNote(t`Flow settings and step copy saved.`);
		} catch (err) {
			setErrorMsg(
				err instanceof Error ? err.message : t`Could not save flow changes.`,
			);
		}
	};

	return (
		<Stack gap="lg">
			<Text size="sm" c="dimmed">
				{flow.description}
			</Text>

			<Group gap="md" grow align="flex-end">
				<NumberInput
					label={t`Quiet window start (${flow.quietHoursTz})`}
					min={0}
					max={23}
					value={quietStartHour}
					onChange={(v) => {
						if (typeof v === "number") setQuietStartHour(v);
					}}
				/>
				<NumberInput
					label={t`Quiet window end (${flow.quietHoursTz})`}
					min={1}
					max={24}
					value={quietEndHour}
					onChange={(v) => {
						if (typeof v === "number") setQuietEndHour(v);
					}}
				/>
				<NumberInput
					label={t`Max optional emails per 7 days`}
					min={1}
					max={14}
					value={maxMarketingPer7d}
					onChange={(v) => {
						if (typeof v === "number") setMaxMarketingPer7d(v);
					}}
				/>
			</Group>

			<Box pt="md" style={HAIRLINE_TOP}>
				<Stack gap="xs">
					<Title order={5}>
						<Trans>Stop conditions</Trans>
					</Title>
					<Text size="xs" c="dimmed">
						<Trans>
							Active enrolments stop automatically when any of these events
							occur or when the recipient unsubscribes.
						</Trans>
					</Text>
					<Group gap="xs" wrap="wrap">
						{flow.stopConditions.length === 0 ? (
							<Text size="xs" c="dimmed">
								<Trans>No automatic stop conditions configured.</Trans>
							</Text>
						) : (
							flow.stopConditions.map((cond) => (
								<Badge
									key={cond}
									size="sm"
									variant="outline"
									color="gray"
									styles={NO_TRUNCATE_BADGE_STYLES}
								>
									{stopConditionLabel(cond)}
								</Badge>
							))
						)}
					</Group>
				</Stack>
			</Box>

			<Box pt="md" style={HAIRLINE_TOP}>
				<Stack gap="md">
					<Group justify="space-between" align="center" wrap="wrap">
						<Title order={5}>
							<Trans>Step timeline</Trans>
						</Title>
						<SegmentedControl
							size="xs"
							value={locale}
							onChange={(v) => {
								if (v === "en-US" || v === "nl-NL") setLocale(v);
							}}
							data={[
								{ label: "English (en-US)", value: "en-US" },
								{ label: "Dutch (nl-NL)", value: "nl-NL" },
							]}
						/>
					</Group>

					<Stack gap="md" pl="md" style={TIMELINE_LEFT}>
						{steps.map((step, index) => (
							<Box
								key={`${flow.id}-step-${index}`}
								p="md"
								style={{
									background: "var(--app-surface)",
									borderBottom: "1px solid var(--app-quiet)",
								}}
							>
								<Stack gap="sm">
									<Group gap="xs" wrap="wrap" align="center">
										<Clock size={16} weight="light" />
										<Text size="sm" style={TABULAR}>
											<b>{formatStepTiming(step, index)}</b>
										</Text>
										{step.internalOwnerOnly && (
											<Badge size="sm" variant="outline" color="primary">
												<Trans>Internal owner alert</Trans>
											</Badge>
										)}
										{step.draftCampaignOnly && (
											<Badge size="sm" variant="outline" color="limeYellow">
												<Trans>Creates draft campaign only</Trans>
											</Badge>
										)}
									</Group>

									<TextInput
										label={t`Subject (${locale})`}
										value={step.subjectByLocale[locale] ?? ""}
										onChange={(e) =>
											updateStepField(
												index,
												"subjectByLocale",
												e.currentTarget.value,
											)
										}
									/>

									<Textarea
										label={t`Markdown body (${locale})`}
										minRows={3}
										autosize
										maxRows={8}
										value={step.bodyMarkdownByLocale[locale] ?? ""}
										onChange={(e) =>
											updateStepField(
												index,
												"bodyMarkdownByLocale",
												e.currentTarget.value,
											)
										}
									/>
								</Stack>
							</Box>
						))}
					</Stack>
				</Stack>
			</Box>

			{errorMsg && <Alert color="red">{errorMsg}</Alert>}
			{savedNote && <Alert color="green">{savedNote}</Alert>}

			<Group gap="sm">
				<Button
					variant="filled"
					leftSection={<FloppyDisk size={16} weight="light" />}
					loading={updateMutation.isPending}
					onClick={handleSave}
				>
					<Trans>Save flow changes</Trans>
				</Button>
			</Group>
		</Stack>
	);
}

function FlowDryRunPanel({ flow }: { flow: EmailFlowDto }) {
	const [lookbackDays, setLookbackDays] = useState<number>(14);
	const [result, setResult] = useState<FlowDryRunResponse | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const dryRunMutation = useDryRunFlow();

	const handleRun = async () => {
		setErrorMsg(null);
		try {
			const res = await dryRunMutation.mutateAsync({
				id: flow.id,
				lookbackDays,
			});
			setResult(res);
		} catch (err) {
			setErrorMsg(
				err instanceof Error ? err.message : t`Could not run flow dry run.`,
			);
		}
	};

	const dryRunColumns = useMemo<readonly StaffColumnDef<FlowDryRunCandidate>[]>(
		() => [
			{
				accessor: (cand) => cand.recipientEmail,
				id: "recipientEmail",
				isPrimary: true,
				kind: "email",
				label: t`Recipient`,
				minWidth: 180,
				render: (cand) => <Text size="sm">{cand.recipientEmail}</Text>,
				width: 220,
			},
			{
				accessor: (cand) => cand.orgName ?? "",
				id: "orgName",
				kind: "text",
				label: t`Organisation`,
				minWidth: 140,
				render: (cand) => (
					<Text size="sm" c="dimmed">
						{cand.orgName ?? ""}
					</Text>
				),
				width: 180,
			},
			{
				accessor: (cand) => cand.locale,
				id: "locale",
				kind: "text",
				label: t`Locale`,
				minWidth: 80,
				render: (cand) => (
					<Text size="xs" c="dimmed">
						{cand.locale}
					</Text>
				),
				width: 96,
			},
			{
				accessor: (cand) =>
					cand.eligible
						? t`Would enrol`
						: exclusionReasonLabel(cand.excludedReason),
				id: "status",
				kind: "text",
				label: t`Status`,
				minWidth: 160,
				render: (cand) =>
					cand.eligible ? (
						<Badge
							size="sm"
							variant="outline"
							color="green"
							styles={NO_TRUNCATE_BADGE_STYLES}
						>
							<Trans>Would enrol</Trans>
						</Badge>
					) : (
						<Badge
							size="sm"
							variant="outline"
							color="gray"
							styles={NO_TRUNCATE_BADGE_STYLES}
						>
							{exclusionReasonLabel(cand.excludedReason)}
						</Badge>
					),
				width: 200,
			},
		],
		[],
	);

	return (
		<Stack gap="md">
			<Text size="sm" c="dimmed">
				<Trans>
					Evaluates this flow trigger against live database records without
					creating enrolments or sending any email.
				</Trans>
			</Text>

			<Group gap="md" align="flex-end">
				<NumberInput
					label={t`Lookback window (days)`}
					min={1}
					max={90}
					value={lookbackDays}
					onChange={(v) => {
						if (typeof v === "number") setLookbackDays(v);
					}}
					w={200}
				/>
				<Button
					variant="filled"
					leftSection={<Play size={16} weight="light" />}
					loading={dryRunMutation.isPending}
					onClick={handleRun}
				>
					<Trans>Run dry run</Trans>
				</Button>
			</Group>

			{errorMsg && <Alert color="red">{errorMsg}</Alert>}

			{result && (
				<Stack gap="sm" pt="md" style={HAIRLINE_TOP}>
					<Group gap="sm" align="center">
						<Users size={16} weight="light" />
						<Text size="sm" style={TABULAR}>
							<b>
								{result.wouldEnrollCount === 1
									? t`1 recipient would enrol right now`
									: t`${result.wouldEnrollCount} recipients would enrol right now`}
							</b>
						</Text>
						<Text size="xs" c="dimmed" style={TABULAR}>
							{result.candidates.length === 1
								? t`(1 candidate evaluated)`
								: t`(${result.candidates.length} candidates evaluated)`}
						</Text>
					</Group>

					{result.candidates.length === 0 ? (
						<Text size="sm" c="dimmed">
							<Trans>
								No matching candidates found for this lookback window.
							</Trans>
						</Text>
					) : (
						<StaffDataView<FlowDryRunCandidate>
							objectKey="flow_dry_run_candidates"
							urlNamespace="flow_dry_run"
							enableRemoteViews={false}
							enableCsvExport={false}
							rows={result.candidates}
							columns={dryRunColumns}
							getRowId={(cand) =>
								`${cand.triggerEntityId}-${cand.recipientEmail}`
							}
							searchPlaceholder={t`Search recipients`}
							emptyTitle={t`No matching candidates`}
							emptyDescription={t`No matching candidates found for this lookback window.`}
						/>
					)}
				</Stack>
			)}
		</Stack>
	);
}

function FlowEnrollmentsPanel({ flow }: { flow: EmailFlowDto }) {
	const [statusFilter, setStatusFilter] = useState<
		EmailFlowEnrollmentStatus | ""
	>("");
	const enrollmentsQuery = useFlowEnrollments(flow.id, statusFilter);
	const stopMutation = useStopFlowEnrollment();

	const rows = enrollmentsQuery.data?.enrollments ?? [];
	const totalSteps = Math.max(flow.steps.length, 1);

	const enrollmentColumns = useMemo<
		readonly StaffColumnDef<EmailFlowEnrollmentDto>[]
	>(
		() => [
			{
				accessor: (row) => row.recipientEmail,
				id: "recipientEmail",
				isPrimary: true,
				kind: "email",
				label: t`Recipient`,
				minWidth: 180,
				render: (row) => <Text size="sm">{row.recipientEmail}</Text>,
				width: 220,
			},
			{
				accessor: (row) => row.status,
				id: "status",
				kind: "text",
				label: t`Status`,
				minWidth: 110,
				render: (row) => <EnrollmentStatusBadge status={row.status} />,
				width: 120,
			},
			{
				accessor: (row) =>
					row.status === "completed"
						? t`Completed (${totalSteps} / ${totalSteps})`
						: t`Step ${Math.min(row.currentStepIndex + 1, totalSteps)} / ${totalSteps}`,
				id: "step",
				kind: "text",
				label: t`Step`,
				minWidth: 140,
				render: (row) => {
					const stepDisplay =
						row.status === "completed"
							? t`Completed (${totalSteps} / ${totalSteps})`
							: t`Step ${Math.min(row.currentStepIndex + 1, totalSteps)} / ${totalSteps}`;
					return (
						<Text size="sm" style={TABULAR}>
							{stepDisplay}
						</Text>
					);
				},
				width: 160,
			},
			{
				accessor: (row) => row.nextRunAt ?? "",
				id: "nextRunAt",
				kind: "date",
				label: t`Next run`,
				minWidth: 130,
				render: (row) => (
					<Text size="xs" c="dimmed" style={TABULAR}>
						{formatDateTime(row.nextRunAt)}
					</Text>
				),
				width: 150,
			},
			{
				accessor: (row) =>
					row.stoppedReason ? stopConditionLabel(row.stoppedReason) : "",
				id: "reason",
				kind: "text",
				label: t`Reason`,
				minWidth: 130,
				render: (row) => (
					<Text size="xs" c="dimmed">
						{row.stoppedReason ? stopConditionLabel(row.stoppedReason) : ""}
					</Text>
				),
				width: 160,
			},
			{
				accessor: (row) => row.id,
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 120,
				render: (row) =>
					row.status === "active" ? (
						<Button
							size="xs"
							variant="subtle"
							color="red"
							leftSection={<StopCircle size={16} weight="light" />}
							loading={stopMutation.isPending}
							onClick={() =>
								stopMutation.mutate({
									enrollmentId: row.id,
									flowId: flow.id,
									reason: "account_manager_paused",
								})
							}
						>
							<Trans>Stop</Trans>
						</Button>
					) : null,
				sortable: false,
				width: 120,
			},
		],
		[flow.id, stopMutation, totalSteps],
	);

	return (
		<Stack gap="md">
			<Group gap="md" align="flex-end">
				<Select
					label={t`Filter by status`}
					w={200}
					value={statusFilter}
					onChange={(v) =>
						setStatusFilter((v ?? "") as EmailFlowEnrollmentStatus | "")
					}
					data={[
						{ label: t`All statuses`, value: "" },
						{ label: t`Active`, value: "active" },
						{ label: t`Completed`, value: "completed" },
						{ label: t`Stopped`, value: "stopped" },
						{ label: t`Paused`, value: "paused" },
					]}
				/>
			</Group>

			{enrollmentsQuery.isLoading ? (
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Loading enrolments...</Trans>
					</Text>
				</Group>
			) : rows.length === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>No enrolments recorded for this flow yet.</Trans>
				</Text>
			) : (
				<StaffDataView<EmailFlowEnrollmentDto>
					objectKey="flow_enrollments"
					urlNamespace="flow_enrollments"
					enableRemoteViews={false}
					enableCsvExport={false}
					rows={rows}
					columns={enrollmentColumns}
					getRowId={(row) => row.id}
					searchPlaceholder={t`Search enrolments`}
					emptyTitle={t`No enrolments`}
					emptyDescription={t`No enrolments recorded for this flow yet.`}
				/>
			)}
		</Stack>
	);
}
