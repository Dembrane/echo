import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Group,
	Loader,
	Stack,
	Table,
	Tabs,
	Text,
	TextInput,
} from "@mantine/core";
import { useDebouncedCallback, useDisclosure } from "@mantine/hooks";
import { MagnifyingGlassIcon, PlusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { categoryLabel, sourceLabel } from "../labels";
import { ResolvedCheck } from "../parts";
import { type InboxRow, type Queue, useInbox } from "./api";
import { placeLabel, QUEUES, staffStatusLabel } from "./labels";
import { MetricsView } from "./MetricsView";
import { StaffNewTicketModal } from "./StaffNewTicketModal";

const asQueue = (v: string | null): Queue =>
	QUEUES.find((q) => q.value === v)?.value ?? "unassigned";

/** Staff: every support ticket across all organisations, by queue. */
export function InboxPanel() {
	const [params, setParams] = useSearchParams();
	const queue = asQueue(params.get("queue"));
	const q = params.get("q") ?? "";
	const metrics = !q && params.get("queue") === "metrics";
	const [search, setSearch] = useState(q);
	const write = (key: string, value: string) =>
		setParams(
			(p) => {
				if (value) p.set(key, value);
				else p.delete(key);
				return p;
			},
			{ replace: true },
		);
	const writeSearch = useDebouncedCallback(
		(v: string) => write("q", v.trim()),
		250,
	);
	// A search spans every queue, so picking a queue leaves it (and any pending keystroke).
	const pickQueue = (v: string) => {
		setSearch("");
		writeSearch("");
		setParams(
			(p) => {
				p.set("queue", v);
				p.delete("q");
				return p;
			},
			{ replace: true },
		);
	};
	const {
		data: tickets,
		isLoading,
		error,
		refetch,
	} = useInbox(queue, q, !metrics);
	const [opening, open] = useDisclosure(false);
	return (
		<Stack gap="sm">
			<Group justify="space-between" gap="sm">
				<TextInput
					aria-label={t`Search`}
					placeholder={t`Number, subject, organisation or email`}
					leftSection={<MagnifyingGlassIcon size={16} />}
					value={search}
					onChange={(e) => {
						setSearch(e.currentTarget.value);
						writeSearch(e.currentTarget.value);
					}}
					maxLength={255}
					w={340}
				/>
				<Button
					leftSection={<PlusIcon size={16} />}
					onClick={open.open}
					data-testid="support-staff-new-ticket"
				>
					<Trans>New ticket</Trans>
				</Button>
			</Group>
			<Tabs
				value={q ? null : metrics ? "metrics" : queue}
				onChange={(v) => v && pickQueue(v)}
			>
				<Tabs.List>
					{QUEUES.map((x) => (
						<Tabs.Tab key={x.value} value={x.value}>
							{x.label()}
						</Tabs.Tab>
					))}
					<Tabs.Tab value="metrics">
						<Trans>Metrics</Trans>
					</Tabs.Tab>
				</Tabs.List>
			</Tabs>
			{metrics && <MetricsView />}
			{q && (
				<Text size="sm" c="dimmed">
					<Trans>Results in all tickets, open and resolved.</Trans>
				</Text>
			)}
			{!metrics && isLoading && <Loader size="sm" />}
			{!metrics && error && (
				<ErrorNotice error={error} onRetry={() => refetch()} />
			)}
			{!metrics && tickets?.length === 0 && (
				<Text size="sm" c="dimmed">
					<Trans>No tickets here.</Trans>
				</Text>
			)}
			{!metrics && tickets && tickets.length > 0 && (
				<InboxTable tickets={tickets} />
			)}
			<StaffNewTicketModal opened={opening} onClose={open.close} />
		</Stack>
	);
}

function InboxTable({ tickets }: { tickets: InboxRow[] }) {
	const { data: me } = useV2Me();
	const { search } = useLocation();
	const navigate = useI18nNavigate();
	const formatDate = useFormatDate();
	const to = (id: string) => `/admin/support/${id}`;
	return (
		<Table.ScrollContainer minWidth={1000}>
			<Table highlightOnHover verticalSpacing="xs">
				<Table.Thead>
					<Table.Tr>
						<Table.Th>
							<Trans>Ticket</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Organisation</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Requester</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Source</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Status</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Category</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Assignee</Trans>
						</Table.Th>
						<Table.Th>
							<Trans>Updated</Trans>
						</Table.Th>
					</Table.Tr>
				</Table.Thead>
				<Table.Tbody>
					{tickets.map((row) => {
						const resolved = row.status === "resolved";
						const muted = resolved ? "dimmed" : undefined;
						return (
							<Table.Tr
								key={row.id}
								c={muted}
								style={{ cursor: "pointer" }}
								onClick={() => navigate(to(row.id), { state: { search } })}
								data-testid="support-inbox-row"
							>
								<Table.Td>
									<Anchor
										component={I18nLink}
										to={to(row.id)}
										state={{ search }}
										size="sm"
										c={muted}
										onClick={(e) => e.stopPropagation()}
									>
										<Text span c="dimmed" inherit>
											#{row.number}
										</Text>{" "}
										{row.subject}
									</Anchor>
								</Table.Td>
								<Table.Td>{placeLabel(row)}</Table.Td>
								<Table.Td>{row.requester_email}</Table.Td>
								<Table.Td>{sourceLabel(row.source)}</Table.Td>
								<Table.Td>
									<Group gap={4} wrap="nowrap">
										{resolved && <ResolvedCheck />}
										{staffStatusLabel(row)}
									</Group>
								</Table.Td>
								<Table.Td>
									{row.category && categoryLabel(row.category)}
								</Table.Td>
								<Table.Td>
									{me && row.assignee_user_id === me.directus_user_id ? (
										<Trans>You</Trans>
									) : (
										row.assignee_name
									)}
								</Table.Td>
								<Table.Td>{formatDate(row.updated_at)}</Table.Td>
							</Table.Tr>
						);
					})}
				</Table.Tbody>
			</Table>
		</Table.ScrollContainer>
	);
}
