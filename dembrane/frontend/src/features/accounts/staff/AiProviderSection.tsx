import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Button, Checkbox, Stack, Text, TextInput } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { changeText } from "@/components/ai-provider/changes";
import {
	AI_JOBS,
	AI_SLOTS,
	type AiChoices,
	type AiJob,
	type AiProvider,
	type AiSetting,
	type AiSlot,
	aiRequest,
	choiceOf,
	isPaidSeparately,
	jobName,
	jobOfSlot,
	providerName,
	savedChoices,
	slotName,
	withPick,
} from "@/components/ai-provider/hooks";
import { ProviderModelPicker } from "@/components/ai-provider/ProviderModelPicker";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { listOf } from "@/features/support/SentAlong";
import { Section } from "../ui";

export interface StaffAiProviders extends AiSetting {
	/** Why each allowed provider may be used, as last written. */
	basis: Partial<Record<AiProvider, string>>;
	/** This month's AI budget used; null where the account has none. */
	ai_budget_percent: number | null;
}

const key = (orgId: string) => ["v2", "ai-providers", "staff", orgId] as const;

const isProvider = (p: unknown): p is AiProvider =>
	p === "scaleway" || p === "google";

const isJob = (j: unknown): j is AiJob =>
	j === "transcription" || j === "analysis";

interface LoggedSetting {
	enabled?: Partial<Record<AiJob, unknown>>;
	defaults?: Partial<Record<AiJob, unknown>>;
}

const allowedIn = (s: LoggedSetting): AiProvider[] => [
	...new Set(
		AI_JOBS.flatMap((job) => {
			const list = s.enabled?.[job];
			return Array.isArray(list) ? list.filter(isProvider) : [];
		}),
	),
];

/** An account's change as the log's lines say it. */
const accountLines = (detail: unknown): string[] => {
	const d = (detail ?? {}) as {
		before?: LoggedSetting;
		after?: LoggedSetting;
		models?: Partial<Record<"before" | "after", Record<string, unknown>>>;
	};
	const { before, after } = d;
	if (!before || !after) return [];
	const choice = (side: "before" | "after", slot: AiSlot) => {
		const provider = (side === "before" ? before : after).defaults?.[
			jobOfSlot(slot)
		];
		const models = d.models?.[side];
		// A line from before the split names one analysis model, which led both tiers.
		const model =
			models?.[slot] ?? (slot === "transcription" ? null : models?.analysis);
		return isProvider(provider)
			? { model: typeof model === "string" ? model : null, provider }
			: null;
	};
	const had = allowedIn(before);
	const has = allowedIn(after);
	return [
		...AI_SLOTS.flatMap((slot) => {
			const from = choice("before", slot);
			const to = choice("after", slot);
			return from &&
				to &&
				(from.provider !== to.provider ||
					(from.model && to.model && from.model !== to.model))
				? [changeText({ from, kind: "changed", slot, to })]
				: [];
		}),
		...has
			.filter((p) => !had.includes(p))
			.map((provider) => changeText({ kind: "allowed", provider })),
		...had
			.filter((p) => !has.includes(p))
			.map((provider) => changeText({ kind: "disallowed", provider })),
	];
};

/**
 * What a timeline event of an AI change says, one line per change: an account's change as the
 * log says it, a project's move with the project's name and job.
 */
export const aiEventLines = (e: {
	type: string;
	detail: unknown;
}): string[] => {
	if (e.type !== "project.ai_provider.changed") return accountLines(e.detail);
	const d = (e.detail ?? {}) as {
		after?: unknown;
		job?: unknown;
		project_name?: string;
	};
	const name = d.project_name;
	const job = isJob(d.job) ? jobName(d.job) : null;
	if (isProvider(d.after)) {
		const provider = providerName(d.after);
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
};

/** Staff: which providers an account may use and on what basis, and what each job runs on. */
export function AiProviderSection({
	canManage,
	orgId,
	organisation,
}: {
	orgId: string;
	organisation: string;
	canManage: boolean;
}) {
	const { data, dataUpdatedAt } = useQuery({
		queryFn: () =>
			aiRequest<StaffAiProviders>(`/v2/admin/orgs/${orgId}/ai-providers`),
		queryKey: key(orgId),
	});
	if (!data) return null;
	return (
		<Section title={<Trans>AI models</Trans>} testId="staff-ai-provider">
			{/* Mounted again for every read, so the form starts from what is saved. */}
			<Form
				key={dataUpdatedAt}
				canManage={canManage}
				orgId={orgId}
				organisation={organisation}
				data={data}
			/>
		</Section>
	);
}

function Form({
	canManage,
	orgId,
	organisation,
	data,
}: {
	orgId: string;
	organisation: string;
	data: StaffAiProviders;
	canManage: boolean;
}) {
	const { i18n } = useLingui();
	const queryClient = useQueryClient();
	const saved = {
		allowed: data.available.filter((p) =>
			AI_JOBS.some((job) => data.enabled[job].includes(p)),
		),
		basis: data.basis,
		defaults: savedChoices(data),
	};
	const [allowed, setAllowed] = useState(saved.allowed);
	const [basis, setBasis] = useState(saved.basis);
	const [defaults, setDefaults] = useState<AiChoices>(saved.defaults);
	const [why, setWhy] = useState("");
	// Which of the moves is being asked about; null while nothing is.
	const [asking, setAsking] = useState<number | null>(null);

	// A job left on a provider that was unticked moves to one that is still allowed.
	const first = allowed[0];
	const left = (slot: AiSlot) =>
		!allowed.includes(defaults[slot].provider) && first !== undefined;
	const value = (slot: AiSlot) =>
		left(slot) && first ? choiceOf(data.models, first, slot) : defaults[slot];
	const next = {
		allowed,
		basis,
		defaults: {
			fast: value("fast"),
			smart: value("smart"),
			transcription: value("transcription"),
		},
	};
	const changed =
		JSON.stringify(sorted(next)) !== JSON.stringify(sorted(saved));
	const unfounded = allowed.some(
		(p) => isPaidSeparately(p) && !basis[p]?.trim(),
	);
	// Saving these moves the customer's data, so each provider moved to is asked about once.
	// Both tiers of analysis move together, so the job is what is asked about.
	const moved = AI_JOBS.filter(
		(job) =>
			value(job === "analysis" ? "fast" : "transcription").provider !==
			saved.defaults[job === "analysis" ? "fast" : "transcription"].provider,
	);
	const providerOf = (job: AiJob) =>
		value(job === "analysis" ? "fast" : "transcription").provider;
	const targets = [...new Set(moved.map(providerOf))];

	const save = useMutation({
		mutationFn: () =>
			aiRequest<unknown>(`/v2/admin/orgs/${orgId}/ai-providers`, {
				body: JSON.stringify({
					analysis_fast_model: next.defaults.fast.model,
					analysis_provider: next.defaults.fast.provider,
					analysis_smart_model: next.defaults.smart.model,
					basis,
					providers: allowed,
					transcription_model: next.defaults.transcription.model,
					transcription_provider: next.defaults.transcription.provider,
					why,
				}),
				method: "PUT",
			}),
		onError: (e: Error) => void notifyError(e),
		onSettled: () => setAsking(null),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: key(orgId) });
			void queryClient.invalidateQueries({ queryKey: ["accounts"] });
			toast.success(t`Saved`);
		},
	});

	const percent = data.ai_budget_percent;
	const picker = (slot: AiSlot, only?: "provider" | "model") => (
		<ProviderModelPicker
			readOnly={!canManage}
			compact
			slot={slot}
			only={only}
			labelled={only === undefined}
			value={value(slot)}
			providers={allowed}
			models={data.models}
			costs={data.model_costs}
			onChange={(choice) =>
				setDefaults(
					withPick(
						data.models,
						{
							fast: value("fast"),
							smart: value("smart"),
							transcription: value("transcription"),
						},
						slot,
						choice,
					),
				)
			}
		/>
	);
	const target = targets[asking ?? 0];
	const to = target ? providerName(target) : "";
	const moving = moved.filter((job) => providerOf(job) === target);
	const jobs = listOf(moving.map(jobName), i18n.locale || "en");
	return (
		<Stack gap="lg">
			{percent !== null && (
				<Text size="sm" data-testid="ai-budget">
					<Trans>AI budget this month: {percent}% used</Trans>
				</Text>
			)}
			<Stack gap="sm">
				<Text size="sm" c="dimmed">
					<Trans>Providers this account may use</Trans>
				</Text>
				{data.available.map((p) => (
					<Stack key={p} gap="xs">
						<Checkbox
							label={providerName(p)}
							checked={allowed.includes(p)}
							// One provider always stays.
							disabled={
								!canManage || (allowed.length === 1 && allowed[0] === p)
							}
							onChange={(e) => {
								const on = e.currentTarget.checked;
								setAllowed((list) =>
									data.available.filter((x) =>
										x === p ? on : list.includes(x),
									),
								);
							}}
							data-testid={`allow-${p}`}
						/>
						{allowed.includes(p) && (
							<TextInput
								label={t`Basis`}
								placeholder={t`e.g. DPA annex signed 13 Dec`}
								readOnly={!canManage}
								required={isPaidSeparately(p)}
								value={basis[p] ?? ""}
								maxLength={1000}
								onChange={(e) => {
									const text = e.currentTarget.value;
									setBasis((b) => ({ ...b, [p]: text }));
								}}
								data-testid={`basis-${p}`}
							/>
						)}
					</Stack>
				))}
			</Stack>
			<Stack gap="xl">
				<Text size="sm" c="dimmed">
					<Trans>In use now</Trans>
				</Text>
				<Stack gap="xs">
					<Text size="sm">{jobName("transcription")}</Text>
					{picker("transcription")}
				</Stack>
				<Stack gap="xl">
					<Stack gap="xs">
						<Text size="sm">{jobName("analysis")}</Text>
						{/* Both tiers run on the provider chosen here. */}
						{picker("fast", "provider")}
					</Stack>
					{(["fast", "smart"] as const).map((slot) => (
						<Stack key={slot} gap="xs">
							<Text size="sm">{slotName(slot)}</Text>
							{picker(slot, "model")}
						</Stack>
					))}
				</Stack>
			</Stack>
			{canManage && (
				<>
					<TextInput
						label={t`Why (the customer sees this)`}
						required
						value={why}
						maxLength={1000}
						onChange={(e) => setWhy(e.currentTarget.value)}
						data-testid="ai-why"
					/>
					<Button
						variant="filled"
						w="fit-content"
						disabled={!changed || !why.trim() || unfounded}
						loading={save.isPending && asking === null}
						onClick={() => (targets.length ? setAsking(0) : save.mutate())}
						data-testid="ai-staff-save"
					>
						<Trans>Save</Trans>
					</Button>
					<ConfirmModal
						opened={asking !== null}
						onClose={() => setAsking(null)}
						title={t`Move ${jobs} to ${to}?`}
						message={moving.map((job) => {
							const current = providerName(
								saved.defaults[job === "analysis" ? "fast" : "transcription"]
									.provider,
							);
							const what = jobName(job);
							return (
								<span key={job}>
									<Trans>
										{organisation} uses {current} for {what}. Saving moves it to{" "}
										{to}.
									</Trans>{" "}
								</span>
							);
						})}
						confirmLabel={<Trans>Move to {to}</Trans>}
						loading={save.isPending}
						onConfirm={() => {
							const step = asking ?? 0;
							if (step + 1 < targets.length) setAsking(step + 1);
							else save.mutate();
						}}
						data-testid="ai-move"
					/>
				</>
			)}
		</Stack>
	);
}

/** The form's state with its keys in one order, so two equal states read the same. */
const sorted = (s: {
	allowed: AiProvider[];
	basis: Partial<Record<AiProvider, string>>;
	defaults: AiChoices;
}) => [
	s.allowed,
	s.allowed.map((p) => (s.basis[p] ?? "").trim()),
	AI_SLOTS.map((slot) => [s.defaults[slot].provider, s.defaults[slot].model]),
];
