import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Anchor, Stack, Table, Text } from "@mantine/core";
import classes from "./ChangesTable.module.css";
import { byText, changesCsv, changeText } from "./changes";
import { type AiChange, formatDayTime } from "./hooks";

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

const download = (name: string, csv: string) => {
	// The byte order mark makes spreadsheets read the arrow and accents right.
	const url = URL.createObjectURL(
		new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	URL.revokeObjectURL(url);
};

/** Whether everyone who reads the log may download it; false leaves it to those who can change. */
const CSV_FOR_EVERY_READER = true;

/** The account's changes, newest first, to read and to take along. */
export const ChangesTable = ({
	changes,
	canChange,
}: {
	changes: readonly AiChange[];
	canChange: boolean;
}) => {
	const { i18n } = useLingui();
	return (
		<Stack gap="xs" align="flex-start" data-testid="ai-changes">
			{changes.length === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>No changes yet.</Trans>
				</Text>
			) : (
				<>
					<Table className={classes.table} verticalSpacing="xs">
						<Table.Thead>
							<Table.Tr>
								<Table.Th>
									<Trans>When</Trans>
								</Table.Th>
								<Table.Th>
									<Trans>Change</Trans>
								</Table.Th>
								<Table.Th>
									<Trans>By</Trans>
								</Table.Th>
								<Table.Th>
									<Trans>Why</Trans>
								</Table.Th>
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{changes.map((c) => {
								const who = byText(c);
								const { why } = c;
								return (
									<Table.Tr key={`${c.at}-${changeText(c)}`}>
										<Table.Td className={classes.when}>
											<Text size="sm" component="time" dateTime={c.at}>
												{formatDayTime(c.at, i18n.locale)}
											</Text>
										</Table.Td>
										<Table.Td className={classes.what}>
											<Text size="sm">
												<Arrowed text={changeText(c)} />
											</Text>
										</Table.Td>
										{/* A phone has no column headings, so these two lines say what they are. */}
										<Table.Td className={classes.by}>
											{who && (
												<Text size="sm">
													<span className={classes.wide}>{who}</span>
													<span className={classes.narrow}>
														<Trans>By {who}</Trans>
													</span>
												</Text>
											)}
										</Table.Td>
										<Table.Td className={classes.why}>
											{why && (
												<Text size="sm">
													<span className={classes.wide}>{why}</span>
													<span className={classes.narrow}>
														<Trans>Why: {why}</Trans>
													</span>
												</Text>
											)}
										</Table.Td>
									</Table.Tr>
								);
							})}
						</Table.Tbody>
					</Table>
					{(CSV_FOR_EVERY_READER || canChange) && (
						<Anchor
							component="button"
							type="button"
							size="sm"
							onClick={() =>
								download("ai-models.csv", changesCsv(changes, i18n.locale))
							}
							data-testid="ai-changes-csv"
						>
							<Trans>Download CSV</Trans>
						</Anchor>
					)}
				</>
			)}
		</Stack>
	);
};
