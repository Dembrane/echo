import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Modal,
	Select,
	Stack,
	Switch,
	Text,
	Title,
	UnstyledButton,
} from "@mantine/core";
import { LockSimpleIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext, useState } from "react";
import { ChangeLog } from "@/components/ai-provider/ChangeLog";
import { logEntries } from "@/components/ai-provider/changeLog";
import { CostVariantContext } from "@/components/ai-provider/costVariant";
import {
	AI_JOBS,
	type AiHistoryLine,
	type AiJob,
	type AiModels,
	type AiProvider,
	aiRequest,
	type CostLines,
	euros,
	formatDay,
	jobDescription,
	jobName,
	providerName,
} from "@/components/ai-provider/hooks";
import { JobCost } from "@/components/ai-provider/JobCost";
import { AlsoEnabled, JobRow } from "@/components/ai-provider/JobRow";
import { ProviderIdentity } from "@/components/ai-provider/ProviderIdentity";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { Section } from "../ui";
import {
	isChanged,
	isLocked,
	makeDefault,
	type ProviderDraft,
	setEnabled,
} from "./aiProviderRules";

export interface StaffAiProviders {
	jobs: AiJob[];
	available: AiProvider[];
	serves: Record<AiProvider, AiJob[]>;
	environment_default?: AiProvider;
	enabled: Record<AiJob, AiProvider[]>;
	defaults: Record<AiJob, AiProvider>;
	models?: AiModels;
	cost: CostLines;
	month: { from: string; spent: Record<AiProvider, number> };
	history: AiHistoryLine[];
	tickets: { id: string; subject: string; created_at: string }[];
}

const key = (orgId: string) => ["v2", "ai-providers", "staff", orgId] as const;

const SHOWN = 3;

const isProvider = (p: unknown): p is AiProvider =>
	p === "scaleway" || p === "google";

const isJob = (j: unknown): j is AiJob =>
	j === "transcription" || j === "analysis";

/** What one change was, in the short form the history and the timeline share. */
export const changeText = (
	kind: AiHistoryLine["kind"],
	p: AiProvider,
	j: AiJob,
) => {
	const provider = providerName(p);
	const job = jobName(j);
	return kind === "enabled"
		? t`${provider} enabled for ${job}`
		: kind === "disabled"
			? t`${provider} removed from ${job}`
			: t`${provider} is now the default for ${job}`;
};

interface AiSetting {
	enabled?: Partial<Record<AiJob, unknown>>;
	defaults?: Partial<Record<AiJob, unknown>>;
}

const providersOf = (v: unknown): AiProvider[] =>
	Array.isArray(v) ? v.filter(isProvider) : [];

/**
 * What a timeline event of an AI provider change says, one line per change: an account's
 * change from the setting before and after, a project's move with the project's name and job.
 */
export const aiEventLines = (e: {
	type: string;
	detail: unknown;
}): string[] => {
	const d = (e.detail ?? {}) as {
		before?: AiSetting | string | null;
		after?: AiSetting | string | null;
		job?: unknown;
		project_name?: string;
	};
	if (e.type === "project.ai_provider.changed") {
		const name = d.project_name;
		const job = isJob(d.job) ? jobName(d.job) : null;
		const to =
			typeof d.after === "string" && isProvider(d.after) ? d.after : null;
		if (to) {
			const provider = providerName(to);
			if (job)
				return [
					name
						? t`Project ${name} moved to ${provider} for ${job}`
						: t`A project moved to ${provider} for ${job}`,
				];
			return [
				name
					? t`Project ${name} moved to ${provider}`
					: t`A project moved to ${provider}`,
			];
		}
		if (job)
			return [
				name
					? t`Project ${name} back on the account default for ${job}`
					: t`A project back on the account default for ${job}`,
			];
		return [
			name
				? t`Project ${name} back on the account default`
				: t`A project back on the account default`,
		];
	}
	const after = d.after && typeof d.after === "object" ? d.after : null;
	if (!after) return [];
	const before = d.before && typeof d.before === "object" ? d.before : null;
	return AI_JOBS.flatMap((job) => {
		const had = new Set(providersOf(before?.enabled?.[job]));
		const has = new Set(providersOf(after.enabled?.[job]));
		const next = after.defaults?.[job];
		return [
			...[...has]
				.filter((p) => !had.has(p))
				.map((p) => changeText("enabled", p, job)),
			...[...had]
				.filter((p) => !has.has(p))
				.map((p) => changeText("disabled", p, job)),
			...(before && isProvider(next) && before.defaults?.[job] !== next
				? [changeText("default", next, job)]
				: []),
		];
	});
};

/** Staff: the AI providers an account has enabled for each job and its defaults, changed after a written request. */
export function AiProviderSection({ orgId }: { orgId: string }) {
	const { i18n } = useLingui();
	const { data } = useQuery({
		queryFn: () =>
			aiRequest<StaffAiProviders>(`/v2/admin/orgs/${orgId}/ai-providers`),
		queryKey: key(orgId),
	});
	const [editing, setEditing] = useState(false);
	const [all, setAll] = useState(false);
	if (!data) return null;
	const entries = logEntries(data.history, data);
	const google = euros(data.month.spent.google, i18n.locale);
	return (
		<Section
			title={<Trans>AI provider</Trans>}
			testId="staff-ai-provider"
			action={
				<Button
					variant="default"
					size="xs"
					onClick={() => setEditing(true)}
					data-testid="ai-provider-edit"
				>
					<Trans>Edit</Trans>
				</Button>
			}
		>
			<Stack gap="lg">
				<Stack gap="sm" data-testid="ai-provider-summary">
					{data.jobs.map((job) => {
						const used = data.defaults[job];
						return (
							<JobRow
								key={job}
								job={job}
								provider={used}
								models={data.models?.[used]?.[job]}
								data-testid={`summary-${job}`}
							>
								<JobCost
									cost={data.cost}
									job={job}
									provider={used}
									whose="customer"
								/>
								<AlsoEnabled
									providers={data.enabled[job].filter((p) => p !== used)}
								/>
							</JobRow>
						);
					})}
					<Text size="sm" c="dimmed" data-testid="ai-provider-google-month">
						<Trans>Google this month: {google}</Trans>
					</Text>
				</Stack>
				{entries.length > 0 && (
					<ChangeLog
						entries={all ? entries : entries.slice(0, SHOWN)}
						who={(e) => e.by ?? t`Staff`}
					>
						{entries.length > SHOWN && !all && (
							<UnstyledButton
								onClick={() => setAll(true)}
								data-testid="ai-provider-show-all"
								style={{ alignSelf: "flex-start" }}
							>
								<Text size="xs" td="underline">
									<Trans>Show all</Trans>
								</Text>
							</UnstyledButton>
						)}
					</ChangeLog>
				)}
			</Stack>
			<EditModal
				orgId={orgId}
				data={data}
				opened={editing}
				onClose={() => setEditing(false)}
			/>
		</Section>
	);
}

function EditModal({
	orgId,
	data,
	opened,
	onClose,
}: {
	orgId: string;
	data: StaffAiProviders;
	opened: boolean;
	onClose: () => void;
}) {
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`AI provider`}
			size="lg"
			centered
		>
			<EditForm orgId={orgId} data={data} onClose={onClose} />
		</Modal>
	);
}

// Mounted with the dialog, so every opening starts from what is saved.
function EditForm({
	orgId,
	data,
	onClose,
}: {
	orgId: string;
	data: StaffAiProviders;
	onClose: () => void;
}) {
	const { i18n } = useLingui();
	const compare = useContext(CostVariantContext) === "compare";
	const queryClient = useQueryClient();
	const saved: ProviderDraft = {
		defaults: data.defaults,
		enabled: data.enabled,
	};
	const [draft, setDraft] = useState<ProviderDraft>(saved);
	const [ticket, setTicket] = useState<string | null>(null);
	const save = useMutation({
		mutationFn: () =>
			aiRequest<unknown>(`/v2/admin/orgs/${orgId}/ai-providers`, {
				body: JSON.stringify({
					analysis_default: draft.defaults.analysis,
					analysis_enabled: draft.enabled.analysis,
					request_ticket_id: ticket,
					transcription_default: draft.defaults.transcription,
					transcription_enabled: draft.enabled.transcription,
				}),
				method: "PUT",
			}),
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: key(orgId) });
			void queryClient.invalidateQueries({ queryKey: ["accounts"] });
			toast.success(t`AI provider saved`);
			onClose();
		},
	});
	return (
		<Stack gap="lg">
			{data.jobs.map((job) => (
				<Stack key={job} gap="sm" data-testid={`edit-job-${job}`}>
					<Stack gap={2}>
						<Title order={5}>{jobName(job)}</Title>
						<Text size="sm" c="dimmed">
							{jobDescription(job)}
						</Text>
					</Stack>
					{compare && (
						<JobCost
							cost={data.cost}
							job={job}
							provider={data.defaults[job]}
							whose="customer"
						/>
					)}
					{data.available
						.filter((p) => data.serves[p].includes(job))
						.map((p) => {
							const on = draft.enabled[job].includes(p);
							const locked = isLocked(draft, job, p);
							return (
								<Group
									key={p}
									justify="space-between"
									align="flex-start"
									gap="md"
									wrap="wrap"
									p="sm"
									style={{
										border: "var(--app-stroke) solid var(--app-quiet)",
									}}
									data-testid={`edit-provider-${job}-${p}`}
								>
									<Stack gap="xs" style={{ flex: "1 1 260px", minWidth: 0 }}>
										<ProviderIdentity
											provider={p}
											models={data.models?.[p]?.[job]}
											inUse={p === data.defaults[job]}
										/>
										{!compare && (
											<JobCost
												cost={data.cost}
												job={job}
												provider={p}
												whose="customer"
											/>
										)}
									</Stack>
									{/* The default stays on: it reads as on and does not move, never greyed like off. */}
									<Switch
										label={t`Enabled`}
										checked={on}
										readOnly={locked}
										aria-readonly={locked || undefined}
										thumbIcon={
											locked ? (
												<LockSimpleIcon size={10} weight="bold" />
											) : undefined
										}
										styles={locked ? { track: { cursor: "default" } } : {}}
										onChange={(e) => {
											const checked = e.currentTarget.checked;
											setDraft((d) =>
												setEnabled(
													d,
													job,
													p,
													checked,
													data.available,
													data.serves,
												),
											);
										}}
										data-testid={`enabled-${job}-${p}`}
										data-locked={locked ? "" : undefined}
									/>
								</Group>
							);
						})}
					<Select
						label={t`Default`}
						allowDeselect={false}
						data={draft.enabled[job].map((p) => ({
							label: providerName(p),
							value: p,
						}))}
						value={draft.defaults[job]}
						onChange={(v) =>
							v &&
							setDraft((d) =>
								makeDefault(d, job, v === "google" ? "google" : "scaleway"),
							)
						}
						maw={320}
						data-testid={`default-${job}`}
					/>
				</Stack>
			))}
			<Select
				label={t`Request`}
				placeholder={t`Choose the ticket`}
				required
				data={data.tickets.map((x) => ({
					label: `${x.subject} · ${formatDay(x.created_at, i18n.locale)}`,
					value: x.id,
				}))}
				value={ticket}
				onChange={setTicket}
				data-testid="ai-provider-ticket"
			/>
			<Group gap="sm">
				<Button
					disabled={!isChanged(draft, saved) || !ticket}
					loading={save.isPending}
					onClick={() => save.mutate()}
					data-testid="ai-provider-save"
				>
					<Trans>Save</Trans>
				</Button>
				<Button variant="subtle" color="gray" onClick={onClose}>
					<Trans>Cancel</Trans>
				</Button>
			</Group>
		</Stack>
	);
}
