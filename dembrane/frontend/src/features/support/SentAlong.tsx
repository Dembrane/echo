import { t } from "@lingui/core/macro";
import { Text } from "@mantine/core";
import { useLanguage } from "@/hooks/useLanguage";

type ListFormatter = { format: (items: string[]) => string };
// Intl.ListFormat is ES2021; the app's lib types stop at ES2020.
const ListFormat = (
	Intl as unknown as {
		ListFormat?: new (
			locale: string,
			options: { style: "long"; type: "conjunction" },
		) => ListFormatter;
	}
).ListFormat;

/** "a, b and c" in the person's language. */
export function listOf(items: string[], locale: string): string {
	try {
		if (ListFormat)
			return new ListFormat(locale, {
				style: "long",
				type: "conjunction",
			}).format(items);
	} catch {}
	return items.join(", ");
}

/** Names what goes with a ticket besides what was typed. */
export function SentAlong({
	about,
	pages,
	lastError,
}: {
	/** What it is about, as labelled; null when nothing. */
	about: string | null;
	pages: boolean;
	lastError: boolean;
}) {
	const { language } = useLanguage();
	const parts = [
		about,
		pages ? t`the pages you visited in the last 30 minutes` : null,
		t`your browser`,
		lastError ? t`the last error you saw` : null,
	].filter((x): x is string => !!x);
	const list = listOf(parts, language);
	return (
		<Text size="xs" c="dimmed" data-testid="support-sent-along">
			{t`Sent along: ${list}`}
		</Text>
	);
}
