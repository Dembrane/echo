import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Group,
	Loader,
	Pagination,
	Select,
	Stack,
	Table,
	Text,
	Title,
} from "@mantine/core";
import { type DateFormatter, DatePickerInput } from "@mantine/dates";
import { useMediaQuery } from "@mantine/hooks";
import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { addDays } from "date-fns";
import { useState } from "react";
import { ScrollTable } from "@/components/common/ScrollTable";
import { Section, sectionClasses } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { formatDay, formatTimestamp } from "@/lib/formatDate";
import {
	type DestructionRecord,
	deletionApi,
	type LogFilters,
	type ObjectType,
	type Scope,
} from "./api";
import { TypeName } from "./format";
import { useDeletionLog } from "./useDeletionLog";

/** Where the log's four columns no longer fit and each record is a block of its own. */
const PHONE = "(max-width: 47.99em)";

/** A filter's chosen day, written like every other date on the page. */
const chosenDay: DateFormatter = ({ date }) =>
	date instanceof Date ? formatDay(date) : "";

/** The date fields as tall as the select beside them. */
const FIELD_HEIGHT = { input: { minHeight: 40 } };

const STATEMENT_LANGUAGES = [
	["en", "English"],
	["nl", "Nederlands"],
] as const;

/** A record's statement in each language it is written in. */
const Statements = ({
	scope,
	record,
}: {
	scope: Scope;
	record: DestructionRecord;
}) =>
	record.status === "destroyed" &&
	STATEMENT_LANGUAGES.map(([language, name]) => (
		<Anchor
			key={language}
			href={deletionApi.statementUrl(scope, record.batch_id, language)}
			inherit
			underline="always"
		>
			{name}
		</Anchor>
	));

const What = ({ record }: { record: DestructionRecord }) => (
	<>
		<TypeName type={record.object_type} />
		{record.metadata?.title ? `: ${record.metadata.title}` : ""}
	</>
);

const When = ({ record }: { record: DestructionRecord }) =>
	record.executed_at ? (
		formatTimestamp(record.executed_at, "short")
	) : (
		<Trans>In progress</Trans>
	);

/** An organisation's records: a table, or on a phone one block each. */
const Records = ({
	scope,
	records,
}: {
	scope: Scope;
	records: DestructionRecord[];
}) => {
	const phone = useMediaQuery(PHONE) ?? false;
	if (phone)
		return (
			<div className={sectionClasses.rows}>
				{records.map((r) => (
					<div key={r.id}>
						<Text size="sm">
							<What record={r} />
						</Text>
						<Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
							{r.object_id}
						</Text>
						<Text size="xs" mt={4}>
							<When record={r} />
							{r.requested_by_name ? ` · ${r.requested_by_name}` : ""}
						</Text>
						{r.status === "destroyed" && (
							<Group gap="xs" mt={4} className="text-xs">
								<span>
									<Trans context="deletion statement">Statement</Trans>:
								</span>
								<Statements scope={scope} record={r} />
							</Group>
						)}
					</div>
				))}
			</div>
		);
	return (
		<Table.ScrollContainer minWidth={640}>
			<Table
				className={sectionClasses.flush}
				verticalSpacing={10}
				horizontalSpacing={12}
				highlightOnHover
				highlightOnHoverColor="var(--app-surface)"
			>
				<Table.Thead>
					<Table.Tr>
						<Table.Th>
							<Trans>Item</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Deleted permanently</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Requested by</Trans>
						</Table.Th>
						<Table.Th>
							{/* The document; the analysis screen has its own "Statement". */}
							<Trans context="deletion statement">Statement</Trans>
						</Table.Th>
					</Table.Tr>
				</Table.Thead>
				<Table.Tbody>
					{records.map((r) => (
						<Table.Tr key={r.id}>
							<Table.Td>
								<Text size="sm">
									<What record={r} />
								</Text>
								<Text size="xs" c="dimmed">
									{r.object_id}
								</Text>
							</Table.Td>
							<Table.Td>
								<When record={r} />
							</Table.Td>
							<Table.Td>{r.requested_by_name ?? ""}</Table.Td>
							<Table.Td>
								<Group gap="xs">
									<Statements scope={scope} record={r} />
								</Group>
							</Table.Td>
						</Table.Tr>
					))}
				</Table.Tbody>
			</Table>
		</Table.ScrollContainer>
	);
};

/** The destruction records, with filters, a CSV of what they show and a PDF per batch. */
export const DeletionLog = ({ scope }: { scope: Scope }) => {
	const [from, setFrom] = useState<Date | null>(null);
	const [to, setTo] = useState<Date | null>(null);
	const [type, setType] = useState<ObjectType | null>(null);
	const [page, setPage] = useState(1);
	const filters: LogFilters = {
		from: from?.toISOString() ?? null,
		// The chosen last day is included.
		to: to ? addDays(to, 1).toISOString() : null,
		type,
	};
	const { data, error, isLoading } = useDeletionLog(scope, filters, page);
	// An organisation's is in its Security and privacy area, a section of that page.
	const organisation = "orgId" in scope;
	const pages = data ? Math.ceil(data.total / data.page_size) : 0;
	const first = () => setPage(1);
	const width = (own: number) => (organisation ? undefined : own);

	const fields = (
		<>
			<DatePickerInput
				label={<Trans>From</Trans>}
				value={from}
				onChange={(v) => {
					setFrom(v);
					first();
				}}
				clearable
				valueFormatter={chosenDay}
				w={width(160)}
				styles={FIELD_HEIGHT}
			/>
			<DatePickerInput
				label={<Trans context="deletion log filter">To</Trans>}
				value={to}
				onChange={(v) => {
					setTo(v);
					first();
				}}
				clearable
				valueFormatter={chosenDay}
				w={width(160)}
				styles={FIELD_HEIGHT}
			/>
			<Select
				label={<Trans context="deletion log filter">Type</Trans>}
				placeholder={t`All types`}
				data={[
					{ label: t`Conversation`, value: "conversation" },
					{ label: t`Project`, value: "project" },
					{ label: t`Workspace`, value: "workspace" },
					{ label: t`Audio of a conversation`, value: "audio" },
				]}
				value={type}
				onChange={(v) => {
					setType(v as ObjectType | null);
					first();
				}}
				clearable
				w={width(180)}
			/>
		</>
	);
	const csv = (
		<Button
			component="a"
			variant="outline"
			leftSection={organisation ? <DownloadSimpleIcon size={16} /> : undefined}
			href={deletionApi.csvUrl(scope, filters)}
			disabled={!data?.total}
		>
			<Trans>Download CSV</Trans>
		</Button>
	);
	const state = (
		<>
			{isLoading && <Loader size="sm" />}
			{error && (
				<ErrorNotice error={error} title={t`Could not load the deletion log`} />
			)}
			{data && data.total === 0 && (
				<Text size="sm">
					<Trans>Nothing has been permanently deleted.</Trans>
				</Text>
			)}
		</>
	);
	const pager = pages > 1 && (
		<Pagination total={pages} value={page} onChange={setPage} />
	);

	if (organisation)
		return (
			<Section
				wide
				title={<Trans>Deletion log</Trans>}
				data-testid="deletion-log"
			>
				<div className="flex flex-wrap items-end justify-between gap-4">
					<div
						className={`${sectionClasses.joined} max-w-[720px] flex-1 basis-80`}
					>
						{fields}
					</div>
					{csv}
				</div>
				{state}
				{data && data.records.length > 0 && (
					<Records scope={scope} records={data.records} />
				)}
				{pager}
			</Section>
		);

	return (
		<Stack gap="sm" data-testid="deletion-log">
			<Title order={5}>
				<Trans>Deletion log</Trans>
			</Title>
			<Group gap="sm" align="flex-end">
				{fields}
				{csv}
			</Group>
			{state}
			{data && data.records.length > 0 && (
				<ScrollTable minWidth={720}>
					<Table verticalSpacing="xs">
						<Table.Thead>
							<Table.Tr>
								<Table.Th>
									<Trans>Item</Trans>
								</Table.Th>
								<Table.Th>
									<Trans>Deleted permanently</Trans>
								</Table.Th>
								<Table.Th>
									<Trans>Requested by</Trans>
								</Table.Th>
								<Table.Th>
									{/* The document; the analysis screen has its own "Statement". */}
									<Trans context="deletion statement">Statement</Trans>
								</Table.Th>
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{data.records.map((r) => (
								<Table.Tr key={r.id}>
									<Table.Td>
										<Text size="sm">
											<TypeName type={r.object_type} />
											{r.metadata?.title ? `: ${r.metadata.title}` : ""}
										</Text>
										<Text size="xs">{r.object_id}</Text>
									</Table.Td>
									<Table.Td>
										<Text size="sm">
											{r.executed_at ? (
												formatTimestamp(r.executed_at, "short")
											) : (
												<Trans>In progress</Trans>
											)}
										</Text>
									</Table.Td>
									<Table.Td>
										<Text size="sm">{r.requested_by_name ?? ""}</Text>
									</Table.Td>
									<Table.Td>
										{/* One under the other: both fit beside the fixed column on a phone. */}
										{r.status === "destroyed" && (
											<Stack gap={2} align="flex-start">
												<Button
													component="a"
													size="compact-xs"
													variant="subtle"
													href={deletionApi.statementUrl(
														scope,
														r.batch_id,
														"en",
													)}
												>
													English
												</Button>
												<Button
													component="a"
													size="compact-xs"
													variant="subtle"
													href={deletionApi.statementUrl(
														scope,
														r.batch_id,
														"nl",
													)}
												>
													Nederlands
												</Button>
											</Stack>
										)}
									</Table.Td>
								</Table.Tr>
							))}
						</Table.Tbody>
					</Table>
				</ScrollTable>
			)}
			{pager}
		</Stack>
	);
};
