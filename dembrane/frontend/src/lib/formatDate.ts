import { i18n } from "@lingui/core";

/** Dates follow the interface language. English keeps the browser's own regional order
 * only when the browser is English too, so month names never switch language mid-page. */
const dateLocale = () => {
	if (!i18n.locale) return undefined;
	if (!i18n.locale.startsWith("en")) return i18n.locale;
	const browser = typeof navigator === "undefined" ? "" : navigator.language;
	return browser.startsWith("en") ? undefined : i18n.locale;
};

const format = (
	value: string | Date,
	date: Date,
	options: Intl.DateTimeFormatOptions,
) =>
	Number.isNaN(date.getTime())
		? String(value)
		: new Intl.DateTimeFormat(dateLocale(), options).format(date);

/** A day. A bare YYYY-MM-DD is that calendar day wherever the reader is. */
export const formatDay = (value: string | Date) =>
	format(
		value,
		new Date(
			typeof value === "string" && value.length === 10
				? `${value}T00:00:00`
				: value,
		),
		{ dateStyle: "medium" },
	);

/** A day and a time, to the second unless a shorter time is asked for. */
export const formatTimestamp = (
	value: string,
	timeStyle: "medium" | "short" = "medium",
) => format(value, new Date(value), { dateStyle: "medium", timeStyle });

/** The time of day alone. */
export const formatTime = (value: string) =>
	format(value, new Date(value), { timeStyle: "short" });
