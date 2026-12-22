import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Box, Radio, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";
import {
	type AiChoice,
	type AiModelCosts,
	type AiModels,
	type AiProvider,
	type AiSlot,
	choiceOf,
	isPaidSeparately,
	modelCostLines,
	modelName,
	modelsFor,
	providerFacts,
	providerName,
} from "./hooks";
import classes from "./ProviderModelPicker.module.css";
import { Mark } from "./parts";

const Price = ({ provider }: { provider: AiProvider }) => (
	<Text size="sm" component="span" className={classes.price}>
		{isPaidSeparately(provider) ? (
			<Trans>Paid separately</Trans>
		) : (
			<Trans>Included in your plan</Trans>
		)}
	</Text>
);

/**
 * One slot's provider and model as two lists of cards, the chosen one filled in blue, so what
 * is selected shows at a glance. The model list holds only the chosen provider's models for the
 * slot; a Google model shows what it would have cost last month, a Scaleway model "Included".
 * Either list can be shown alone (`only`), for a page that gives each its own heading.
 */
export const ProviderModelPicker = ({
	slot,
	value,
	providers,
	all = providers,
	models,
	costs,
	readOnly = false,
	compact = false,
	only,
	labelled = true,
	notOn,
	onChange,
}: {
	slot: AiSlot;
	value: AiChoice;
	/** The providers the account may use for the slot's job. */
	providers: readonly AiProvider[];
	/** Every provider to show; those not in `providers` show as turned off. */
	all?: readonly AiProvider[];
	models: AiModels | undefined;
	/** What each Google model would cost the account; shown on Google's model cards only. */
	costs?: AiModelCosts;
	readOnly?: boolean;
	/** Names only, for a form that already has the facts around it. */
	compact?: boolean;
	/** Only the providers, or only the models, where the other is a section of its own. */
	only?: "provider" | "model";
	/** Show the "Provider" and "Model" labels; off where a heading above says it. */
	labelled?: boolean;
	/** What goes in a card that is turned off, beside its line. */
	notOn?: (provider: AiProvider) => ReactNode;
	onChange?: (next: AiChoice) => void;
}) => {
	const offered = modelsFor(models, value.provider, slot);
	const { i18n } = useLingui();
	return (
		<Stack gap="xl" maw={640} data-testid={`ai-slot-${slot}`}>
			{only !== "model" && (
				<Radio.Group
					{...(labelled
						? { label: t`Provider` }
						: { "aria-label": t`Provider` })}
					value={value.provider}
					onChange={(p) => onChange?.(choiceOf(models, p as AiProvider, slot))}
				>
					<Stack gap="xs" mt="xs">
						{all.map((p) => {
							const name = providerName(p);
							const body = (
								<Box
									className={classes.body}
									data-compact={compact || undefined}
								>
									<Mark provider={p} />
									<Box className={classes.text}>
										<Text size="sm" component="span" className={classes.title}>
											{name}
										</Text>
										{!compact && (
											<Text size="sm" component="span" className={classes.line}>
												{providerFacts(p)}
											</Text>
										)}
										{!providers.includes(p) && (
											<Text size="sm" component="span" className={classes.line}>
												<Trans>Not turned on for your organisation.</Trans>
											</Text>
										)}
										{!providers.includes(p) && notOn?.(p)}
									</Box>
									{!compact && <Price provider={p} />}
								</Box>
							);
							if (!providers.includes(p))
								return (
									<div
										key={p}
										className={classes.card}
										data-off
										data-testid={`provider-${slot}-${p}`}
									>
										<Radio.Indicator disabled />
										{body}
									</div>
								);
							return (
								<Radio.Card
									key={p}
									value={p}
									className={classes.card}
									disabled={readOnly}
									data-testid={`provider-${slot}-${p}`}
								>
									<Radio.Indicator />
									{body}
								</Radio.Card>
							);
						})}
					</Stack>
				</Radio.Group>
			)}
			{only !== "provider" && (
				<Radio.Group
					{...(labelled ? { label: t`Model` } : { "aria-label": t`Model` })}
					value={value.model ?? ""}
					onChange={(model) => onChange?.({ ...value, model })}
				>
					<Stack gap="xs" mt="xs">
						{offered.map((id) => {
							const google = value.provider === "google";
							const lines = google
								? modelCostLines(costs?.[slot]?.[id], slot, i18n.locale || "en")
								: {};
							return (
								<Radio.Card
									key={id}
									value={id}
									className={classes.card}
									disabled={readOnly}
									data-testid={`model-${slot}-${id}`}
								>
									<Radio.Indicator />
									<Box
										className={classes.body}
										data-compact={compact || undefined}
									>
										<Box className={classes.text}>
											<Text
												size="sm"
												component="span"
												className={classes.title}
											>
												{modelName(id)}
											</Text>
										</Box>
										{!google && !isPaidSeparately(value.provider) && (
											<Box
												className={classes.cost}
												data-testid={`cost-${slot}-${id}`}
											>
												<Text
													size="sm"
													component="span"
													className={classes.price}
												>
													<Trans>Included</Trans>
												</Text>
											</Box>
										)}
										{(lines.rate || lines.month) && (
											<Box
												className={classes.cost}
												data-testid={`cost-${slot}-${id}`}
											>
												{lines.rate && (
													<Text
														size="sm"
														component="span"
														className={classes.price}
													>
														{lines.rate}
													</Text>
												)}
												{lines.month && (
													<Text
														size="sm"
														component="span"
														className={classes.priceDim}
													>
														{lines.month}
													</Text>
												)}
											</Box>
										)}
									</Box>
								</Radio.Card>
							);
						})}
					</Stack>
				</Radio.Group>
			)}
		</Stack>
	);
};
