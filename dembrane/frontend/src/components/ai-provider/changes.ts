import { t } from "@lingui/core/macro";
import {
	type AiChange,
	type AiChoice,
	formatDayTime,
	modelName,
	providerName,
	slotName,
} from "./hooks";

const choiceText = ({ provider, model }: AiChoice): string =>
	model
		? `${providerName(provider)}, ${modelName(model)}`
		: providerName(provider);

/** What a line of the log says changed. */
export const changeText = (
	change: Pick<AiChange, "kind"> & Partial<Record<string, unknown>>,
): string => {
	const c = change as AiChange;
	if (c.kind === "changed")
		return `${slotName(c.slot)}: ${choiceText(c.from)} → ${choiceText(c.to)}`;
	const provider = providerName(c.provider);
	return c.kind === "allowed"
		? t`${provider} allowed`
		: t`${provider} no longer allowed`;
};

export const byText = (c: AiChange): string =>
	c.staff ? "dembrane" : (c.by ?? "");

// A name or a reason that starts like a formula must stay text in a spreadsheet.
const cell = (value: string): string => {
	const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
	return `"${safe.replace(/"/g, '""')}"`;
};

export const changesCsv = (
	changes: readonly AiChange[],
	locale: string,
): string =>
	[
		[t`When`, t`Change`, t`By`, t`Why`],
		...changes.map((c) => [
			formatDayTime(c.at, locale),
			changeText(c),
			byText(c),
			c.why ?? "",
		]),
	]
		.map((row) => row.map(cell).join(","))
		.join("\r\n");
