import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Skeleton, Stack, Text, TextInput, Title } from "@mantine/core";
import { useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { FetchErrorPanel } from "@/components/common/FetchErrorPanel";
import { toast } from "@/components/common/Toaster";
import { ChangesTable } from "./ChangesTable";
import {
	type AiChoice,
	type AiChoices,
	type AiJob,
	type AiPart,
	type AiSlot,
	aiPartTitle,
	isPaidSeparately,
	type OrgAiProviders,
	providerName,
	savedChoices,
	slotFeatures,
	slotName,
	transcriptionUse,
	useChooseAiModelsMutation,
	useOrgAiProvidersQuery,
	withPick,
} from "./hooks";
import { Overview } from "./Overview";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { AskLink, useAskAbout } from "./parts";

/** Organisation settings, AI models: one page per part. Everyone reads; owners and admins change. */
export const OrgAiProviderPanel = ({
	orgId,
	part = "overview",
}: {
	orgId: string;
	part?: AiPart;
}) => {
	const { data, isLoading, error, refetch } = useOrgAiProvidersQuery(orgId);
	if (isLoading) return <Skeleton height={160} maw={880} />;
	if (error || !data)
		return (
			<FetchErrorPanel
				message={<Trans>Something went wrong</Trans>}
				onRetry={() => void refetch()}
			/>
		);
	if (part === "overview") return <Overview orgId={orgId} data={data} />;
	if (part === "changes")
		return (
			<Stack gap="lg" maw={880} data-testid="org-ai-provider">
				<Title order={4}>
					<Trans>Change log</Trans>
				</Title>
				<ChangesTable changes={data.history} canChange={data.can_change} />
			</Stack>
		);
	return <ChoicePage key={part} orgId={orgId} data={data} part={part} />;
};

/**
 * Transcription or analysis, picked from cards and saved with one button. Both tiers of
 * analysis run on one provider, so choosing another provider moves both, each on that
 * provider's first model. Saving sends all three saved choices with this page's picks.
 */
const ChoicePage = ({
	orgId,
	data,
	part,
}: {
	orgId: string;
	data: OrgAiProviders;
	part: "transcription" | "analysis";
}) => {
	const save = useChooseAiModelsMutation(orgId);
	const [picked, setPicked] = useState<AiChoices | null>(null);
	const [confirming, setConfirming] = useState(false);
	const [why, setWhy] = useState("");
	const { onAsk, modal } = useAskAbout(orgId);

	const job: AiJob = part;
	// The provider of the page: transcription's own, or the one both tiers of analysis share.
	const lead: AiSlot = job === "transcription" ? "transcription" : "fast";
	const saved = savedChoices(data);
	// A pick staff have since taken away falls back to what is saved.
	const now: AiChoices =
		picked && data.enabled[job].includes(picked[lead].provider)
			? picked
			: saved;
	const changed = (["transcription", "fast", "smart"] as const).some(
		(x) =>
			now[x].provider !== saved[x].provider || now[x].model !== saved[x].model,
	);
	const paid =
		now[lead].provider !== saved[lead].provider &&
		isPaidSeparately(now[lead].provider);
	const provider = providerName(now[lead].provider);

	const store = () =>
		save.mutate(
			{ ...now, ...(why.trim() && { why: why.trim() }) },
			{
				onSettled: () => setConfirming(false),
				onSuccess: () => {
					setPicked(null);
					setWhy("");
					toast.success(t`Saved`);
				},
			},
		);
	const close = () => {
		setConfirming(false);
		setWhy("");
	};
	const pick = (slot: AiSlot) => (choice: AiChoice) =>
		setPicked(withPick(data.models, now, slot, choice));
	const common = {
		all: data.available,
		costs: data.model_costs,
		models: data.models,
		providers: data.enabled[job],
		readOnly: !data.can_change,
	};

	return (
		<Stack gap="xl" maw={880} data-testid="org-ai-provider">
			{job === "transcription" ? (
				<>
					<Stack gap="xs">
						<Title order={4}>{slotName("transcription")}</Title>
						<Text size="sm">{transcriptionUse()}</Text>
					</Stack>
					<ProviderModelPicker
						{...common}
						slot="transcription"
						value={now.transcription}
						notOn={
							data.can_change
								? (p) => <AskLink provider={p} data={data} onAsk={onAsk} />
								: undefined
						}
						onChange={pick("transcription")}
					/>
				</>
			) : (
				<>
					<Title order={4}>{aiPartTitle("analysis")}</Title>
					<Stack gap="sm">
						<Stack gap="xs" maw={640}>
							<Title order={5}>
								<Trans>Provider</Trans>
							</Title>
							<Text size="sm">
								<Trans>
									The fast and smart models run on the same provider.
								</Trans>
							</Text>
						</Stack>
						<ProviderModelPicker
							{...common}
							slot="fast"
							only="provider"
							labelled={false}
							value={now.fast}
							notOn={
								data.can_change
									? (p) => <AskLink provider={p} data={data} onAsk={onAsk} />
									: undefined
							}
							onChange={pick("fast")}
						/>
					</Stack>
					{(["fast", "smart"] as const).map((slot) => {
						const features = slotFeatures(slot).join(", ");
						return (
							<Stack key={slot} gap="sm" data-testid={`ai-tier-${slot}`}>
								<Stack gap="xs" maw={640}>
									<Title order={5}>{slotName(slot)}</Title>
									<Text size="sm" data-testid={`ai-features-${slot}`}>
										<Trans>Used for {features}</Trans>
									</Text>
								</Stack>
								<ProviderModelPicker
									{...common}
									slot={slot}
									only="model"
									labelled={false}
									value={now[slot]}
									onChange={pick(slot)}
								/>
							</Stack>
						);
					})}
				</>
			)}
			{data.can_change && (
				<Button
					variant="filled"
					w="fit-content"
					disabled={!changed}
					loading={save.isPending && !confirming}
					onClick={() => (paid ? setConfirming(true) : store())}
					data-testid="ai-save"
				>
					<Trans>Save changes</Trans>
				</Button>
			)}
			<ConfirmModal
				opened={confirming && paid}
				onClose={close}
				title={
					job === "transcription"
						? t`Use ${provider} for transcription?`
						: t`Use ${provider} for analysis?`
				}
				message={
					<>
						{job === "transcription" ? (
							<Trans>
								Your recordings will be processed by {provider} in the EU.
							</Trans>
						) : (
							<Trans>
								Your transcripts will be processed by {provider} in the EU.
							</Trans>
						)}{" "}
						<Trans>This is paid separately.</Trans>
					</>
				}
				detail={
					<TextInput
						label={t`Why (optional)`}
						value={why}
						maxLength={1000}
						onChange={(e) => setWhy(e.currentTarget.value)}
						data-testid="ai-confirm-why"
					/>
				}
				confirmLabel={<Trans>Use {provider}</Trans>}
				loading={save.isPending}
				onConfirm={store}
				data-testid="ai-confirm"
			/>
			{modal}
		</Stack>
	);
};
