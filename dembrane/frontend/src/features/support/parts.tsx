import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Badge,
	Group,
	Image,
	Paper,
	Stack,
	Text,
	UnstyledButton,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import { I18nLink } from "@/components/common/i18nLink";
import { type Attachment, attachmentHref, type CustomerTicket } from "./api";
import { statusLabel, ticketFacts } from "./labels";

export const ResolvedCheck = () => (
	<CheckIcon size={12} weight="bold" data-testid="support-resolved-check" />
);

export const StatusBadge = ({ ticket }: { ticket: CustomerTicket }) => (
	<Badge
		size="sm"
		variant="light"
		color={ticket.status === "waiting_on_customer" ? "blue" : "gray"}
		leftSection={ticket.status === "resolved" ? <ResolvedCheck /> : undefined}
		style={{ flexShrink: 0 }}
	>
		{statusLabel(ticket.status)}
	</Badge>
);

/** Staff: marks an idea (kind feedback); requests show nothing. */
export const IdeaBadge = ({ kind }: { kind: CustomerTicket["kind"] }) =>
	kind === "feedback" ? (
		<Badge size="sm" variant="light" color="grape" style={{ flexShrink: 0 }}>
			<Trans>Idea</Trans>
		</Badge>
	) : null;

/** A message's images as thumbnails, each opening the full image in a new tab. */
export function MessageImages({ images }: { images: Attachment[] }) {
	if (images.length === 0) return null;
	return (
		<Group gap="xs" mt="xs">
			{images.map((a) => (
				<Anchor
					key={a.id}
					href={attachmentHref(a.url)}
					target="_blank"
					rel="noreferrer"
				>
					<Image
						src={attachmentHref(a.url)}
						w={96}
						h={96}
						fit="cover"
						radius="sm"
						alt={a.filename}
					/>
				</Anchor>
			))}
		</Group>
	);
}

/** Open tickets first, resolved ones folded away; each row opens /support/<id>. */
export function TicketList({
	tickets,
	empty,
}: {
	tickets: CustomerTicket[];
	/** Shown when there are no tickets at all. */
	empty?: ReactNode;
}) {
	const [showResolved, resolvedFold] = useDisclosure(false);
	if (!tickets.length)
		return empty ? (
			<Text size="sm" c="dimmed">
				{empty}
			</Text>
		) : null;
	const open = tickets.filter((x) => x.status !== "resolved");
	const resolved = tickets.filter((x) => x.status === "resolved");
	const count = resolved.length;
	return (
		<Stack gap="lg">
			{open.length ? (
				<Stack gap="xs">
					{open.map((ticket) => (
						<TicketRow key={ticket.id} ticket={ticket} />
					))}
				</Stack>
			) : (
				<Text size="sm" c="dimmed">
					<Trans>No open tickets. Ask us anything, we answer here.</Trans>
				</Text>
			)}
			{count > 0 && (
				<Stack gap="xs">
					<UnstyledButton
						onClick={resolvedFold.toggle}
						aria-expanded={showResolved}
						className="inline-flex items-center gap-2 self-start"
					>
						<CaretDownIcon
							size={14}
							style={{
								transform: showResolved ? "rotate(0deg)" : "rotate(-90deg)",
								transition: "transform 0.15s ease",
							}}
						/>
						<Text size="sm" fw={500} c="dimmed">
							<Trans>Resolved ({count})</Trans>
						</Text>
					</UnstyledButton>
					{showResolved &&
						resolved.map((ticket) => (
							<TicketRow key={ticket.id} ticket={ticket} />
						))}
				</Stack>
			)}
		</Stack>
	);
}

function TicketRow({ ticket }: { ticket: CustomerTicket }) {
	const { state } = useLocation();
	const formatDate = useFormatDate();
	const resolved = ticket.status === "resolved";
	return (
		<I18nLink
			to={`/support/${ticket.id}`}
			state={state}
			className="block no-underline"
			style={{ color: "inherit" }}
		>
			<Paper p="md" className="app-do">
				<Group justify="space-between" wrap="nowrap" gap="sm">
					<Stack gap={2} miw={0} style={{ flex: 1 }}>
						<Text
							size="sm"
							fw={500}
							c={resolved ? "dimmed" : undefined}
							truncate
						>
							<Text span c="dimmed" inherit>
								#{ticket.number}
							</Text>{" "}
							{ticket.subject}
						</Text>
						<Text size="xs" c="dimmed" truncate>
							{[...ticketFacts(ticket), formatDate(ticket.updated_at)].join(
								" · ",
							)}
						</Text>
					</Stack>
					<StatusBadge ticket={ticket} />
				</Group>
			</Paper>
		</I18nLink>
	);
}
