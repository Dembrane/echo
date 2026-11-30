import { Trans } from "@lingui/react/macro";
import { Button, Group, Modal, Radio, Stack, Text } from "@mantine/core";
import { useContext, useState } from "react";
import { SelectableCardGrid } from "@/components/common/SelectableCardGrid/SelectableCardGrid";
import { CostVariantContext } from "./costVariant";
import {
	type AiJob,
	type AiProvider,
	jobQuestion,
	type ProjectAiProviders,
} from "./hooks";
import { ComparedFigure, ComparedUse, SingleCost } from "./ProviderCost";
import {
	InUse,
	modelNote,
	ProviderLogo,
	providerPlace,
} from "./ProviderIdentity";

/**
 * A project's choice for one job: the providers its account enabled, compared on the same
 * facts, one of them chosen. Mounted while open, so it always starts from what is saved.
 */
export const ChooseProviderModal = ({
	data,
	job,
	saving,
	onSave,
	onClose,
}: {
	data: ProjectAiProviders;
	job: AiJob;
	saving: boolean;
	onSave: (provider: AiProvider) => void;
	onClose: () => void;
}) => {
	const variant = useContext(CostVariantContext);
	const compare = variant === "compare";
	const { effective, options } = data.jobs[job];
	const [picked, setPicked] = useState<AiProvider>(effective);
	const labelId = `ai-provider-choice-${job}`;
	return (
		<Modal
			opened
			onClose={onClose}
			title={<span id={labelId}>{jobQuestion(job)}</span>}
			size={compare ? "xl" : "md"}
			data-testid="choose-provider"
		>
			<Stack gap="md">
				{compare && (
					<ComparedUse line={data.cost[job][effective]} whose="project" />
				)}
				<SelectableCardGrid
					name={labelId}
					labelId={labelId}
					value={picked}
					onChange={(v) => setPicked(v as AiProvider)}
					cols={compare ? { base: 1, sm: 2 } : { base: 1 }}
					options={options.map((p) => ({
						render: (checked) => {
							const line = data.cost[job][p];
							const note = modelNote(p, data.models?.[p]?.[job]);
							return (
								<Group gap="sm" wrap="nowrap" align="flex-start">
									<Radio.Indicator checked={checked} mt={8} aria-hidden />
									<ProviderLogo provider={p} />
									<Stack gap={8} style={{ flex: 1, minWidth: 0 }}>
										<Stack gap="xs">
											<Text size="sm">{providerPlace(p)}</Text>
											{note && (
												<Text size="sm" c="dimmed">
													{note}
												</Text>
											)}
										</Stack>
										{p === effective && <InUse />}
										{line &&
											(variant === "compare" ? (
												<Stack gap="xs">
													<ComparedFigure line={line} whose="project" />
													{line.billing === "on_top" && (
														<Text size="xs" c="dimmed">
															<Trans>Billed on top of your plan</Trans>
														</Text>
													)}
												</Stack>
											) : (
												<SingleCost
													line={line}
													variant={variant}
													whose="project"
												/>
											))}
									</Stack>
								</Group>
							);
						},
						testId: `choose-${job}-${p}`,
						value: p,
					}))}
				/>
				<Group gap="sm">
					<Button
						disabled={picked === effective}
						loading={saving}
						onClick={() => onSave(picked)}
						data-testid="choose-provider-save"
					>
						<Trans>Save</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
};
