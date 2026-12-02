import { useLanguage } from "@/hooks/useLanguage";

// One date style for Support, customer and staff alike.

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** A list's date: the time today, else "Nov 24", with the year when it is not this one. */
export function shortDate(iso: string, locale: string, now = new Date()) {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const options: Intl.DateTimeFormatOptions = sameDay(d, now)
		? { hour: "numeric", minute: "2-digit" }
		: d.getFullYear() === now.getFullYear()
			? { day: "numeric", month: "short" }
			: { day: "numeric", month: "short", year: "numeric" };
	return new Intl.DateTimeFormat(locale, options).format(d);
}

/** A moment: "Nov 24, 5:16 PM", with the year when it is not this one. */
export function fullDate(iso: string, locale: string, now = new Date()) {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return new Intl.DateTimeFormat(locale, {
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
		month: "short",
		...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
	}).format(d);
}

/** Both, in the person's language. */
export function useSupportDates() {
	const { i18n } = useLanguage();
	return {
		full: (iso: string) => fullDate(iso, i18n.locale),
		short: (iso: string) => shortDate(iso, i18n.locale),
	};
}
