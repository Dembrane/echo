import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Badge,
	Box,
	Button,
	Container,
	Grid,
	Group,
	Loader,
	Paper,
	Select,
	Stack,
	Text,
	Textarea,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { Fragment, useState } from "react";
import { useLocation, useParams } from "react-router";
import { roles } from "@/colors";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import {
	AddImagesButton,
	ImageDraftList,
	useImageDrafts,
} from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { StaffOnlyNotice } from "@/components/common/StaffOnlyNotice";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useLanguage } from "@/hooks/useLanguage";
import { useV2Me } from "@/hooks/useV2Me";
import { CATEGORY_ORDER, categoryLabel, workspaceOption } from "../labels";
import { IdeaBadge, MessageImages, ResolvedCheck } from "../parts";
import {
	type StaffTicket,
	usePersonWorkspaces,
	usePlaceTicket,
	useStaffMessage,
	useStaffResolve,
	useStaffTicket,
	useStaffUpdate,
} from "./api";
import {
	appPath,
	crumbLabel,
	placeLabel,
	staffAuthorLabel,
	staffSourceLabel,
	staffStatusLabel,
} from "./labels";

/** Staff: one ticket, internal notes included, with the triage controls. */
export const StaffTicketRoute = () => {
	const { data: me, isLoading } = useV2Me();
	if (isLoading) return null;
	return me?.is_staff ? <TicketPage /> : <StaffOnlyNotice />;
};

function TicketPage() {
	const { ticketId = "" } = useParams();
	const { state } = useLocation();
	const { data: ticket, isLoading, error, refetch } = useStaffTicket(ticketId);
	useDocumentTitle(
		ticket
			? `#${ticket.number} ${ticket.subject} | dembrane`
			: t`Support | dembrane`,
	);
	const back = (state as { search?: string } | null)?.search ?? "";
	return (
		<Container size="xl" px={{ base: "md", sm: "lg" }} py="xl">
			<Stack gap="lg">
				<Anchor
					component={I18nLink}
					to={`/admin/support${back}`}
					size="sm"
					c="dimmed"
				>
					<Group gap={4}>
						<ArrowLeftIcon size={16} />
						<Trans>Support</Trans>
					</Group>
				</Anchor>
				{isLoading && <Loader size="sm" />}
				{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
				{ticket && <Ticket ticket={ticket} />}
			</Stack>
		</Container>
	);
}

function Ticket({ ticket }: { ticket: StaffTicket }) {
	return (
		<Stack gap="lg">
			<Stack gap="xs">
				<Text size="sm" c="dimmed">
					#{ticket.number} · {placeLabel(ticket)}
					{ticket.workspace_name && ` · ${ticket.workspace_name}`}
					{ticket.requester_email && ` · ${ticket.requester_email}`}
					{` · ${staffSourceLabel(ticket.source)}`}
				</Text>
				<Title order={2}>{ticket.subject}</Title>
				<Group gap="xs">
					<Badge
						size="sm"
						variant="light"
						color={ticket.status === "waiting_on_dembrane" ? "primary" : "gray"}
						leftSection={
							ticket.status === "resolved" ? <ResolvedCheck /> : undefined
						}
					>
						{staffStatusLabel(ticket)}
					</Badge>
					<IdeaBadge kind={ticket.kind} />
					{ticket.org_id && (
						<Anchor
							component={I18nLink}
							to={`/admin/accounts/${ticket.org_id}`}
							size="sm"
						>
							<Trans>Open account</Trans>
						</Anchor>
					)}
				</Group>
				<CameFrom ticket={ticket} />
				<ClientLine client={ticket.client} />
				{ticket.page_context && (
					<Text size="sm" c="dimmed" style={{ whiteSpace: "pre-wrap" }}>
						{t`Assistant's note: ${ticket.page_context}`}
					</Text>
				)}
			</Stack>
			<Grid gutter="xl">
				<Grid.Col span={{ base: 12, md: 8 }}>
					<Stack gap="lg">
						<Thread ticket={ticket} />
						<Composer ticket={ticket} />
					</Stack>
				</Grid.Col>
				<Grid.Col span={{ base: 12, md: 4 }}>
					<Triage ticket={ticket} />
				</Grid.Col>
			</Grid>
		</Stack>
	);
}

function CameFrom({ ticket }: { ticket: StaffTicket }) {
	const named = ticket.came_from.flatMap((c) => {
		const to = appPath(c.path);
		return to ? [{ label: crumbLabel(c), to }] : [];
	});
	const page = appPath(ticket.page_url);
	const links = named.length ? named : page ? [{ label: page, to: page }] : [];
	const client = ticket.mcp_client;
	if (!links.length && !client) return null;
	return (
		<Text size="sm" c="dimmed">
			<Trans>Came from:</Trans> {client && t`MCP: ${client}`}
			{links.map((l, i) => (
				<Fragment key={`${i}-${l.to}`}>
					{(i > 0 || client) && " › "}
					<Anchor
						component={I18nLink}
						to={l.to}
						target="_blank"
						rel="noreferrer"
						size="sm"
					>
						{l.label}
					</Anchor>
				</Fragment>
			))}
		</Text>
	);
}

function ClientLine({ client }: { client: StaffTicket["client"] }) {
	const { language } = useLanguage();
	const err = client?.last_error;
	let lastError: string | undefined;
	if (err) {
		const code = err.code;
		const time = new Date(err.at).toLocaleTimeString(language, {
			timeStyle: "short",
		});
		lastError = t`Last error: ${code} at ${time}`;
	}
	const parts = [
		client?.browser,
		client?.release,
		client?.locale,
		client?.viewport,
		lastError,
	].filter(Boolean);
	// The API pins it to PostHog; checked again since it becomes a link.
	const replay = /^https?:\/\//i.test(client?.replay_url ?? "")
		? client?.replay_url
		: undefined;
	if (!parts.length && !replay) return null;
	return (
		<Group gap="xs">
			{parts.length > 0 && (
				<Text size="sm" c="dimmed">
					{parts.join(" · ")}
				</Text>
			)}
			{replay && (
				<Anchor href={replay} target="_blank" rel="noreferrer" size="sm">
					<Trans>Session replay</Trans>
				</Anchor>
			)}
		</Group>
	);
}

function Thread({ ticket }: { ticket: StaffTicket }) {
	const formatDate = useFormatDate();
	return (
		<Stack
			component="ul"
			aria-label={t`Messages`}
			gap="sm"
			className="m-0 list-none p-0"
		>
			{ticket.messages.map((m) => {
				const ours = m.from === "dembrane";
				const note = m.visibility === "internal_note";
				return (
					<Box
						component="li"
						key={m.id}
						maw="85%"
						style={{ alignSelf: ours ? "flex-end" : "flex-start" }}
					>
						<Group gap="xs" justify={ours ? "flex-end" : "flex-start"} mb={4}>
							{note && (
								<Badge size="xs" variant="light" color="yellow">
									<Trans>Internal note</Trans>
								</Badge>
							)}
							<Text size="xs" c="dimmed">
								<span data-testid="support-author">{staffAuthorLabel(m)}</span>
								{" · "}
								{formatDate(m.created_at)}
							</Text>
						</Group>
						<Paper
							p="sm"
							radius="md"
							bg={
								note
									? roles.warningTint
									: ours
										? "var(--app-action-tint)"
										: "var(--app-quiet)"
							}
						>
							<Text
								size="sm"
								style={{ whiteSpace: "pre-wrap" }}
								data-testid="support-body"
							>
								{m.body}
							</Text>
							<MessageImages images={m.attachments} />
						</Paper>
					</Box>
				);
			})}
		</Stack>
	);
}

function Composer({ ticket }: { ticket: StaffTicket }) {
	const [body, setBody] = useState("");
	const images = useImageDrafts();
	const send = useStaffMessage(ticket.id);
	const post = (note: boolean, resolve: boolean) =>
		send.mutate(
			{ body, files: images.files, note, resolve },
			{
				onSuccess: () => {
					setBody("");
					images.clear();
				},
			},
		);
	const busy = (note: boolean, resolve: boolean) =>
		send.isPending &&
		send.variables?.note === note &&
		send.variables?.resolve === resolve;
	const disabled = !body.trim() || send.isPending;
	return (
		<Stack gap="xs">
			<Textarea
				aria-label={t`Message`}
				placeholder={t`Write a reply or an internal note`}
				autosize
				minRows={3}
				maxRows={12}
				maxLength={8000}
				value={body}
				onChange={(e) => setBody(e.currentTarget.value)}
				onPaste={images.onPaste}
			/>
			<ImageDraftList drafts={images} />
			<Group justify="space-between">
				<Group gap="sm">
					<Button
						variant="default"
						disabled={disabled}
						loading={busy(true, false)}
						onClick={() => post(true, false)}
					>
						<Trans>Add internal note</Trans>
					</Button>
					<AddImagesButton drafts={images} variant="subtle" />
				</Group>
				<Group gap="xs">
					<Button
						variant="default"
						disabled={disabled}
						loading={busy(false, true)}
						onClick={() => post(false, true)}
					>
						<Trans>Reply and resolve</Trans>
					</Button>
					<Button
						disabled={disabled}
						loading={busy(false, false)}
						onClick={() => post(false, false)}
					>
						<Trans>Reply</Trans>
					</Button>
				</Group>
			</Group>
			<ErrorNotice error={send.error} />
		</Stack>
	);
}

function Triage({ ticket }: { ticket: StaffTicket }) {
	const { data: me } = useV2Me();
	const assign = useStaffUpdate(ticket.id);
	const categorise = useStaffUpdate(ticket.id);
	const resolve = useStaffResolve(ticket.id);
	const mine = !!me && ticket.assignee_user_id === me.directus_user_id;
	const holder = mine ? null : ticket.assignee_name;
	const suggested =
		ticket.suggested_category !== null &&
		ticket.suggested_category !== ticket.category
			? categoryLabel(ticket.suggested_category)
			: null;
	return (
		<Stack gap="md">
			<Group gap="xs">
				<Button
					variant="default"
					loading={assign.isPending}
					onClick={() => assign.mutate({ assignee: mine ? null : "me" })}
				>
					{mine ? <Trans>Unassign</Trans> : <Trans>Assign to me</Trans>}
				</Button>
				{ticket.status !== "resolved" && (
					<Button
						variant="default"
						loading={resolve.isPending}
						onClick={() => resolve.mutate()}
					>
						<Trans>Resolve</Trans>
					</Button>
				)}
			</Group>
			{holder && (
				<Text size="sm" c="dimmed">
					<Trans>Assigned to {holder}</Trans>
				</Text>
			)}
			<Select
				label={t`Category`}
				placeholder={t`Not set`}
				description={suggested && t`Suggested: ${suggested}`}
				data={CATEGORY_ORDER.map((c) => ({
					label: categoryLabel(c),
					value: c,
				}))}
				value={ticket.category}
				onChange={(c) =>
					categorise.mutate({ category: c as StaffTicket["category"] })
				}
				clearable
			/>
			{ticket.scope === "unplaced" && <Place ticket={ticket} />}
			<ErrorNotice error={assign.error ?? categorise.error ?? resolve.error} />
		</Stack>
	);
}

function Place({ ticket }: { ticket: StaffTicket }) {
	const { data: workspaces } = usePersonWorkspaces(ticket.requester_user_id);
	const place = usePlaceTicket(ticket.id);
	const [picked, setPicked] = useState<string | null>(null);
	if (ticket.requester_user_id === null || workspaces?.length === 0)
		return (
			<Text size="sm" c="dimmed">
				<Trans>The requester is not in any workspace</Trans>
			</Text>
		);
	return (
		<Stack gap="xs">
			<Select
				label={t`Place in workspace`}
				data={(workspaces ?? []).map(workspaceOption)}
				value={picked}
				onChange={setPicked}
			/>
			<Group>
				<Button
					variant="default"
					disabled={!picked}
					loading={place.isPending}
					onClick={() => picked && place.mutate(picked)}
				>
					<Trans>Place</Trans>
				</Button>
			</Group>
			<ErrorNotice error={place.error} />
		</Stack>
	);
}
