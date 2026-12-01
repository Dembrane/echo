/** A day in the person's language. A bare date is read as that day wherever they are. */
export function formatDay(value: string, locale: string): string {
	const bare = value.length === 10;
	const date = new Date(bare ? `${value}T00:00:00Z` : value);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleDateString(locale, {
		day: "numeric",
		month: "long",
		year: "numeric",
		...(bare && { timeZone: "UTC" }),
	});
}
