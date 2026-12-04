import { DOCS_BASE_URL } from "@/config";

export const microsoftSignInDocsUrl = (locale: string) =>
	`${DOCS_BASE_URL}/users/host/sign-in-with-microsoft${locale === "nl-NL" ? ".nl-NL" : ""}.html`;

/** A day in the person's language. A bare date is read as that day wherever they are. */
export function formatDay(value: string, locale: string): string {
	const bare = value.length === 10;
	const date = new Date(bare ? `${value}T00:00:00Z` : value);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleDateString(locale, {
		day: "numeric",
		month: "short",
		year: "numeric",
		...(bare && { timeZone: "UTC" }),
	});
}
