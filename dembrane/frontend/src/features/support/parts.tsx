import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Anchor,
	Avatar,
	Badge,
	FileButton,
	Group,
	Image,
	Text,
	UnstyledButton,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { CaretDownIcon, CheckIcon, Paperclip } from "@phosphor-icons/react";
import { type ReactNode, useEffect } from "react";
import { useLocation } from "react-router";
import logomark from "@/assets/logomark-no-bg.svg";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import type { ImageDrafts } from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { PersonAvatar, UserAvatar } from "@/components/common/UserAvatar";
import {
	type Attachment,
	attachmentHref,
	type CustomerMessage,
	type CustomerTicket,
} from "./api";
import { statusLabel, ticketFacts } from "./labels";
import type { SupportState } from "./origin";
import classes from "./support.module.css";

export const ResolvedCheck = () => (
	<CheckIcon size={12} weight="bold" data-testid="support-resolved-check" />
);

// Blue is the viewer's move, cyan dembrane's, green done.
const STATUS_COLOR = {
	resolved: "green",
	waiting_on_customer: "blue",
	waiting_on_dembrane: "cyan",
} as const;

export const StatusBadge = ({ ticket }: { ticket: CustomerTicket }) => (
	<Badge
		size="sm"
		variant="light"
		color={STATUS_COLOR[ticket.status]}
		leftSection={ticket.status === "resolved" ? <ResolvedCheck /> : undefined}
		style={{ flexShrink: 0 }}
	>
		{statusLabel(ticket.status)}
	</Badge>
);

/** Staff: marks an idea (kind feedback); requests show nothing. */
export const IdeaBadge = ({ kind }: { kind: CustomerTicket["kind"] }) =>
	kind === "feedback" ? (
		<Badge
			size="sm"
			variant="light"
			color="limeYellow"
			style={{ flexShrink: 0 }}
		>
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

/** Whoever wrote the message: dembrane's mark, the viewer, or a teammate's initials. */
export function SpeakerAvatar({
	message,
	size = 28,
}: {
	message: CustomerMessage | undefined;
	size?: number;
}) {
	if (message?.from === "dembrane")
		return (
			<Avatar
				src={logomark}
				alt="dembrane"
				size={size}
				className={classes.us}
			/>
		);
	if (message?.mine || !message) return <UserAvatar size={size} />;
	return <PersonAvatar person={{ name: message.author_name }} size={size} />;
}

/** The last message as "Name: text". */
export function LastLine({ message }: { message: CustomerMessage }) {
	const text = message.body.replace(/\s+/g, " ").trim();
	if (message.from === "dembrane") return <Trans>dembrane: {text}</Trans>;
	if (message.mine) return <Trans>You: {text}</Trans>;
	const name = message.author_name ?? t`Someone from your team`;
	return <>{`${name}: ${text}`}</>;
}

/** An icon that adds images to a reply; the drafts check type, size and count. */
export function AddImagesIcon({ drafts }: { drafts: ImageDrafts }) {
	return (
		<FileButton
			onChange={drafts.add}
			resetRef={drafts.resetRef}
			accept="image/png,image/jpeg,image/webp,image/gif"
			multiple
		>
			{(props) => (
				<ActionIcon
					{...props}
					variant="subtle"
					color="gray"
					size="lg"
					aria-label={t`Add images`}
				>
					<Paperclip size={20} />
				</ActionIcon>
			)}
		</FileButton>
	);
}

/** Your turn, then We are on it, then Resolved folded away; each row opens /support/<id>. */
export function TicketList({
	tickets,
	empty,
	selected,
	page = false,
}: {
	tickets: CustomerTicket[];
	/** Shown when there are no tickets at all. */
	empty?: ReactNode;
	/** The open ticket, marked in the list. */
	selected?: string;
	/** The list is the whole page rather than a column. */
	page?: boolean;
}) {
	const [showResolved, resolvedFold] = useDisclosure(false);
	const openIsResolved = tickets.some(
		(x) => x.id === selected && x.status === "resolved",
	);
	// The open ticket's row is always in sight.
	useEffect(() => {
		if (openIsResolved) resolvedFold.open();
	}, [openIsResolved, resolvedFold.open]);
	if (!tickets.length)
		return empty ? (
			<Text size="sm" c="dimmed" p={page ? 0 : "md"}>
				{empty}
			</Text>
		) : null;
	const yours = tickets.filter((x) => x.status === "waiting_on_customer");
	const ours = tickets.filter((x) => x.status === "waiting_on_dembrane");
	const resolved = tickets.filter((x) => x.status === "resolved");
	const count = resolved.length;
	const rows = (ts: CustomerTicket[]) => (
		<ul className={classes.list}>
			{ts.map((ticket) => (
				<li key={ticket.id}>
					<TicketRow ticket={ticket} selected={ticket.id === selected} />
				</li>
			))}
		</ul>
	);
	return (
		<div className={page ? classes.page : undefined}>
			{yours.length > 0 && (
				<TicketGroup label={t`Your turn`} count={yours.length} hot>
					{rows(yours)}
				</TicketGroup>
			)}
			{ours.length > 0 && (
				<TicketGroup label={t`We are on it`} count={ours.length}>
					{rows(ours)}
				</TicketGroup>
			)}
			{!yours.length && !ours.length && (
				<Text size="sm" c="dimmed" p={page ? 0 : "md"}>
					<Trans>No open tickets. Ask us anything, we answer here.</Trans>
				</Text>
			)}
			{count > 0 && (
				<>
					<UnstyledButton
						onClick={resolvedFold.toggle}
						aria-expanded={showResolved}
						className={`${classes.fold} inline-flex items-center gap-2`}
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
					{showResolved && rows(resolved)}
				</>
			)}
		</div>
	);
}

function TicketGroup({
	label,
	count,
	hot = false,
	children,
}: {
	label: string;
	count: number;
	hot?: boolean;
	children: ReactNode;
}) {
	return (
		<section aria-label={label}>
			<div className={classes.group} data-hot={hot || undefined}>
				<span>{label}</span>
				<span>{count}</span>
			</div>
			{children}
		</section>
	);
}

function TicketRow({
	ticket,
	selected,
}: {
	ticket: CustomerTicket;
	selected: boolean;
}) {
	const { state } = useLocation();
	const from = (state as SupportState)?.from;
	const formatDate = useFormatDate();
	const resolved = ticket.status === "resolved";
	const last = ticket.messages.at(-1);
	return (
		<I18nLink
			to={`/support/${ticket.id}`}
			state={from ? ({ from } satisfies SupportState) : null}
			className={classes.row}
			aria-current={selected ? "true" : undefined}
			data-testid="support-ticket-row"
		>
			<SpeakerAvatar message={last} />
			<div className={classes.main}>
				<div className={classes.top}>
					<Text
						size="sm"
						truncate
						className={classes.subject}
						c={resolved ? "dimmed" : undefined}
					>
						<Text span c="dimmed" inherit>
							#{ticket.number}
						</Text>{" "}
						{ticket.subject}
					</Text>
					<Text size="xs" c="dimmed" className={classes.when}>
						{resolved && <ResolvedCheck />}
						{formatDate(ticket.updated_at)}
					</Text>
				</div>
				{last && (
					<Text size="xs" c="dimmed" truncate data-testid="support-last">
						<LastLine message={last} />
					</Text>
				)}
				<Text size="xs" c="dimmed" truncate data-testid="support-facts">
					{ticketFacts(ticket).join(" · ")}
				</Text>
			</div>
		</I18nLink>
	);
}
