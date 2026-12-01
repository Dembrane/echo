import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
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
import { DatePickerInput } from "@mantine/dates";
import { useQuery } from "@tanstack/react-query";
import { addDays } from "date-fns";
import { useState } from "react";
import { ScrollTable } from "@/components/common/ScrollTable";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import {
	deletionApi,
	deletionKey,
	type LogFilters,
	type ObjectType,
	type Scope,
} from "./api";
import { formatDate, TypeName } from "./format";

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
	const { data, error, isLoading } = useQuery({
		queryFn: () => deletionApi.log(scope, filters, page),
		queryKey: deletionKey(scope, "log", filters, page),
	});
	const pages = data ? Math.ceil(data.total / data.page_size) : 0;
	const first = () => setPage(1);

	return (
		<Stack gap="sm" data-testid="deletion-log">
			<Title order={5}>
				<Trans>Deletion log</Trans>
			</Title>
			<Group gap="sm" align="flex-end">
				<DatePickerInput
					label={<Trans>From</Trans>}
					value={from}
					onChange={(v) => {
						setFrom(v);
						first();
					}}
					clearable
					w={160}
				/>
				<DatePickerInput
					label={<Trans context="deletion log filter">To</Trans>}
					value={to}
					onChange={(v) => {
						setTo(v);
						first();
					}}
					clearable
					w={160}
				/>
				<Select
					label={<Trans context="deletion log filter">Type</Trans>}
					placeholder={t`All types`}
					data={[
						{ label: t`Conversation`, value: "conversation" },
						{ label: t`Project`, value: "project" },
						{ label: t`Workspace`, value: "workspace" },
					]}
					value={type}
					onChange={(v) => {
						setType(v as ObjectType | null);
						first();
					}}
					clearable
					w={180}
				/>
				<Button
					component="a"
					variant="outline"
					href={deletionApi.csvUrl(scope, filters)}
					disabled={!data?.total}
				>
					<Trans>Download CSV</Trans>
				</Button>
			</Group>
			{isLoading && <Loader size="sm" />}
			{error && (
				<ErrorNotice error={error} title={t`Could not load the deletion log`} />
			)}
			{data && data.total === 0 && (
				<Text size="sm">
					<Trans>Nothing has been permanently deleted.</Trans>
				</Text>
			)}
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
												formatDate(r.executed_at)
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
			{pages > 1 && (
				<Pagination total={pages} value={page} onChange={setPage} />
			)}
		</Stack>
	);
};
