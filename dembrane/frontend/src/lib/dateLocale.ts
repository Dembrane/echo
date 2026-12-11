import type { Locale } from "date-fns";
import { cs, de, enUS, es, fr, it, nl, uk } from "date-fns/locale";

// UI languages mapped to their date-fns locales.
const localeMap: Record<string, Locale> = {
	cs: cs,
	"cs-CZ": cs,
	de: de,
	"de-DE": de,
	en: enUS,
	"en-US": enUS,
	es: es,
	"es-ES": es,
	fr: fr,
	"fr-FR": fr,
	it: it,
	"it-IT": it,
	nl: nl,
	"nl-NL": nl,
	uk: uk,
	"uk-UA": uk,
};

export const dateFnsLocale = (language: string): Locale =>
	localeMap[language] ??
	localeMap[(language ?? "").split("-")[0]?.toLowerCase()] ??
	enUS;
