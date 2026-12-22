import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Popover, Text, UnstyledButton } from "@mantine/core";
import { InfoIcon } from "@phosphor-icons/react";
import { useLanguage } from "@/hooks/useLanguage";
import classes from "./support.module.css";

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

export type SentAlongParts = {
	/** What it is about, as labelled; null when nothing. */
	about: string | null;
	/** The page it was sent from, as labelled; null when none goes. */
	page: string | null;
	pages: boolean;
	lastError: boolean;
	/** Named unless the form leaves it out; the browser goes along either way. */
	browser?: boolean;
};

/** Everything that goes with a ticket besides what was typed, each named. */
export const sentAlongItems = ({
	about,
	page,
	pages,
	lastError,
	browser = true,
}: SentAlongParts): string[] =>
	[
		about,
		page,
		pages ? t`the pages you visited in the last 30 minutes` : null,
		browser ? t`your browser` : null,
		lastError ? t`the last error you saw` : null,
	].filter((x): x is string => !!x);

/** The same list spelled out, for a page with room to show it. */
export function SentAlongList(props: SentAlongParts) {
	return (
		<ul className={classes.sideList} data-testid="support-sent-along">
			{sentAlongItems(props).map((x) => (
				<li key={x}>{x}</li>
			))}
		</ul>
	);
}

/** What goes with a ticket besides what was typed, behind a quiet info control. */
export function SentAlong(props: SentAlongParts) {
	const { language } = useLanguage();
	const list = listOf(sentAlongItems(props), language);
	return (
		<Popover position="top-end" width={280} keepMounted withArrow>
			<Popover.Target>
				<UnstyledButton
					data-testid="sent-along-what-we-send-button"
					fz="xs"
					c="dimmed"
					style={{ alignItems: "center", display: "inline-flex", gap: 4 }}
				>
					<InfoIcon size={16} aria-hidden />
					<Trans>What we send</Trans>
				</UnstyledButton>
			</Popover.Target>
			<Popover.Dropdown>
				<Text size="xs" data-testid="support-sent-along">
					{t`Sent along: ${list}`}
				</Text>
			</Popover.Dropdown>
		</Popover>
	);
}
