import { plural, t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Box, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import {
	type AiJob,
	type AiProvider,
	type CostLine,
	euros,
	providerShortName,
} from "./hooks";

/** Whose use the figures are: the account's, one project's, or a customer's as staff read it. */
export type Whose = "account" | "project" | "customer";

const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;

/** "41 h of audio" or "480 questions": the use a monthly figure is worked out from. */
export const volumeText = (
	job: AiJob,
	volume: number,
	locale: string,
): string => {
	if (job === "analysis")
		return plural(volume, { one: "# question", other: "# questions" });
	const h = volume / 3600;
	const hours = new Intl.NumberFormat(locale, {
		maximumFractionDigits: h >= 10 ? 0 : h >= 1 ? 1 : 2,
	}).format(h);
	return t`${hours} h of audio`;
};

/** A price of one hour or one question: cents, and finer where cents would read as nothing. */
export const unitEuros = (n: number, locale: string): string =>
	new Intl.NumberFormat(locale, {
		currency: "EUR",
		maximumFractionDigits: n < 0.01 ? 4 : n < 0.1 ? 3 : 2,
		minimumFractionDigits: 2,
		style: "currency",
	}).format(n);

interface Used {
	volume: string;
	/** Euros an hour of audio, or a question on this reader's own average. */
	unit: string;
	monthly: string;
}

/** The figures of a line with use behind it; null when there is none to work from. */
const usedFigures = (line: CostLine, locale: string): Used | null => {
	if (!line.monthly_eur || !line.volume) return null;
	const unit =
		line.job === "transcription"
			? (line.per_hour_eur ?? (line.monthly_eur / line.volume) * 3600)
			: line.monthly_eur / line.volume;
	return {
		monthly: euros(line.monthly_eur, locale, "estimate"),
		unit: unitEuros(unit, locale),
		volume: volumeText(line.job, line.volume, locale),
	};
};

/** With no use yet: the price of an hour of audio or of 100 questions. */
const listPrice = (line: CostLine, locale: string): string | null => {
	if (line.job === "transcription" && line.per_hour_eur !== null) {
		const price = euros(line.per_hour_eur, locale);
		return t`${price} per hour of audio`;
	}
	if (line.per_100_calls_eur !== null) {
		const price = euros(line.per_100_calls_eur, locale);
		return t`${price} per 100 questions`;
	}
	return null;
};

export const includedText = (whose: Whose): string =>
	whose === "customer" ? t`Included in their plan` : t`Included in your plan`;

const billedText = (whose: Whose): string =>
	whose === "customer"
		? t`Billed on top of their plan`
		: t`Billed on top of your plan`;

const Billed = ({ whose }: { whose: Whose }) => (
	<Text size="xs" c="dimmed">
		{billedText(whose)}
	</Text>
);

const receiptText = (whose: Whose, { volume, unit, monthly }: Used) => {
	if (whose === "project")
		return t`This project's last 30 days: ${volume} × ${unit} = ${monthly} a month`;
	if (whose === "customer")
		return t`Their last 30 days: ${volume} × ${unit} = ${monthly} a month`;
	return t`Your last 30 days: ${volume} × ${unit} = ${monthly} a month`;
};

const forVolumeText = (whose: Whose, volume: string) => {
	if (whose === "project")
		return t`for this project's ${volume} in the last 30 days`;
	if (whose === "customer") return t`for their ${volume} in the last 30 days`;
	return t`for your ${volume} in the last 30 days`;
};

const unitText = (job: AiJob, whose: Whose, unit: string) => {
	if (job === "transcription")
		return whose === "customer"
			? t`${unit} per hour of audio, billed on top of their plan`
			: t`${unit} per hour of audio, billed on top of your plan`;
	return whose === "customer"
		? t`${unit} per question, billed on top of their plan`
		: t`${unit} per question, billed on top of your plan`;
};

/** One provider's cost: the calculation line, or the large amount. */
export const SingleCost = ({
	line,
	variant,
	whose,
}: {
	line: CostLine | undefined;
	variant: "receipt" | "big";
	whose: Whose;
}) => {
	const { i18n } = useLingui();
	if (!line) return null;
	if (line.billing === "included")
		return (
			<Text size="sm" data-testid={`cost-${line.provider}`}>
				{includedText(whose)}
			</Text>
		);
	const used = usedFigures(line, i18n.locale);
	const monthly = used?.monthly;
	const price = listPrice(line, i18n.locale);
	return (
		<Stack gap="xs" data-testid={`cost-${line.provider}`} style={TABULAR}>
			{used && variant === "big" ? (
				<>
					<Title order={2} component="p">
						<Trans>{monthly} a month</Trans>
					</Title>
					<Text size="sm">{forVolumeText(whose, used.volume)}</Text>
					<Text size="xs" c="dimmed">
						{unitText(line.job, whose, used.unit)}
					</Text>
				</>
			) : used ? (
				<>
					<Text size="sm">{receiptText(whose, used)}</Text>
					<Billed whose={whose} />
				</>
			) : (
				<>
					{price && <Text size="sm">{price}</Text>}
					<Billed whose={whose} />
				</>
			)}
		</Stack>
	);
};

/** The use both providers are compared on, as the comparison's first line. */
export const ComparedUse = ({
	line,
	whose,
}: {
	line: CostLine | undefined;
	whose: Whose;
}) => {
	const { i18n } = useLingui();
	if (!line?.volume) return null;
	const volume = volumeText(line.job, line.volume, i18n.locale);
	return (
		<Text size="xs" c="dimmed" style={TABULAR}>
			{whose === "project" ? (
				<Trans>This project's use in the last 30 days: {volume}</Trans>
			) : whose === "customer" ? (
				<Trans>Their use in the last 30 days: {volume}</Trans>
			) : (
				<Trans>Your use in the last 30 days: {volume}</Trans>
			)}
		</Text>
	);
};

/** One side of the comparison: "Included", or what that use would cost there. */
export const ComparedFigure = ({
	line,
	whose,
}: {
	line: CostLine;
	whose: Whose;
}) => {
	const { i18n } = useLingui();
	if (line.billing === "included")
		return (
			<Text fz="lg" lh={1.3} data-testid={`cost-${line.provider}`}>
				<Trans>Included</Trans>
			</Text>
		);
	const used = usedFigures(line, i18n.locale);
	const monthly = used?.monthly;
	return (
		<Text
			fz={used ? "lg" : "sm"}
			lh={1.3}
			style={TABULAR}
			data-testid={`cost-${line.provider}`}
		>
			{used ? (
				<Trans>{monthly} a month</Trans>
			) : (
				(listPrice(line, i18n.locale) ?? billedText(whose))
			)}
		</Text>
	);
};

/** Every provider of a job side by side, on the same use. */
export const ComparedCost = ({
	lines,
	whose,
}: {
	lines: readonly CostLine[];
	whose: Whose;
}) => {
	// What the plan includes reads first, whatever order the providers came in.
	const sides = [...lines].sort(
		(a, b) => Number(a.billing === "on_top") - Number(b.billing === "on_top"),
	);
	const onTop = sides.find((l) => l.billing === "on_top");
	const name = onTop ? providerShortName(onTop.provider as AiProvider) : "";
	return (
		<Stack gap="xs" data-testid="cost-compare">
			<ComparedUse line={sides[0]} whose={whose} />
			<SimpleGrid cols={2} spacing={0}>
				{sides.map((line, i) => (
					<Box
						key={line.provider}
						py={4}
						pl={i ? "md" : 0}
						pr="sm"
						style={
							i
								? {
										borderLeft: "var(--app-stroke) solid var(--app-quiet)",
									}
								: undefined
						}
					>
						<Text size="xs" c="dimmed">
							{providerShortName(line.provider)}
						</Text>
						<ComparedFigure line={line} whose={whose} />
					</Box>
				))}
			</SimpleGrid>
			{onTop && (
				<Text size="xs" c="dimmed">
					{whose === "customer" ? (
						<Trans>{name} is billed on top of their plan</Trans>
					) : (
						<Trans>{name} is billed on top of your plan</Trans>
					)}
				</Text>
			)}
		</Stack>
	);
};
