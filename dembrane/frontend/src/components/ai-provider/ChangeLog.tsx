import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Box, Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";
import {
	formatDay,
	formatDayTime,
	jobName,
	joinList,
	providerName,
} from "./hooks";
import type { LogEntry } from "./logEntries";

/** "Analysis: Scaleway → Google Vertex AI" */
export const entryText = (e: LogEntry, locale: string): string => {
	const job = jobName(e.job);
	const list = (providers: LogEntry["to"]) =>
		providers.length ? joinList(providers.map(providerName), locale) : t`none`;
	const from = list(e.from);
	const to = list(e.to);
	return e.kind === "default"
		? t`${job}: ${from} → ${to}`
		: t`${job} enabled: ${from} → ${to}`;
};

/** The app's font draws the arrow as a badge; the device's own font draws a plain one. */
const Arrowed = ({ text }: { text: string }) => {
	const [from, to] = text.split("→");
	if (to === undefined) return text;
	return (
		<>
			{from}
			<span style={{ fontFamily: "system-ui, sans-serif" }}>→</span>
			{to}
		</>
	);
};

/** The changes of an account's AI provider, newest first: when, who, what, and the request. */
export const ChangeLog = ({
	entries,
	who,
	children,
}: {
	entries: readonly LogEntry[];
	/** The name an entry carries for whoever made the change. */
	who: (entry: LogEntry) => string;
	/** What follows the list (Show all). */
	children?: ReactNode;
}) => {
	const { i18n } = useLingui();
	return (
		<Stack gap="xs" data-testid="ai-provider-history">
			<Title order={5}>
				<Trans>Change log</Trans>
			</Title>
			<Box component="ol" m={0} p={0} style={{ listStyle: "none" }}>
				{entries.map((e) => {
					const asked = e.request_at
						? formatDay(e.request_at, i18n.locale)
						: null;
					return (
						<Box
							component="li"
							key={`${e.at}-${e.job}-${e.kind}`}
							py="sm"
							style={{
								borderTop: "var(--app-stroke) solid var(--app-quiet)",
								columnGap: "var(--mantine-spacing-md)",
								display: "flex",
								flexWrap: "wrap",
								rowGap: 4,
							}}
						>
							<Text
								component="time"
								dateTime={e.at}
								size="sm"
								c="dimmed"
								style={{
									flex: "0 0 148px",
									fontVariantNumeric: "tabular-nums",
								}}
							>
								{formatDayTime(e.at, i18n.locale)}
							</Text>
							<Stack gap="xs" style={{ flex: "1 1 240px", minWidth: 0 }}>
								<Text size="sm">
									<Arrowed text={entryText(e, i18n.locale)} />
								</Text>
								<Text size="xs" c="dimmed">
									{who(e)}
									{asked && ` · ${t`Request of ${asked}`}`}
								</Text>
							</Stack>
						</Box>
					);
				})}
			</Box>
			{children}
		</Stack>
	);
};
