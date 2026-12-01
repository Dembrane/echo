import { plural } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Avatar,
	Badge,
	Group,
	Image,
	Text,
	VisuallyHidden,
} from "@mantine/core";
import { CheckIcon, InfoIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useLocation, useParams } from "react-router";
import logomark from "@/assets/logomark-no-bg.svg";
import { I18nLink } from "@/components/common/i18nLink";
import { PersonAvatar, UserAvatar } from "@/components/common/UserAvatar";
import {
	type Attachment,
	attachmentHref,
	type CustomerMessage,
	type CustomerTicket,
} from "./api";
import { useSupportDates } from "./dates";
import { GLIDE, useGliding } from "./glide";
import { authorLabel, statusLabel, ticketPlace } from "./labels";
import type { SupportState } from "./origin";
import classes from "./support.module.css";

/** An earlier send of this draft did land; the edit can still go as a new one. */
export const SentBefore = ({ children }: { children: ReactNode }) => (
	<Alert color="gray" icon={<InfoIcon size={20} />}>
		<Text size="sm">{children}</Text>
	</Alert>
);

/** Images a reload took from a draft, said plainly instead of dropped without a word. */
/** A draft's inputs, shut until whose draft it is is known (just after a reload), so nothing typed lands over a kept one. */
export const DraftFields = ({
	ready,
	children,
}: {
	ready: boolean;
	children: ReactNode;
}) => (
	<fieldset disabled={!ready} className={classes.draftFields}>
		{children}
	</fieldset>
);

export const LostImages = ({ count }: { count: number }) =>
	count > 0 ? (
		<Text size="xs" c="dimmed" data-testid="support-images-lost">
			{plural(count, {
				one: "Your image was not kept when the page reloaded. Add it again.",
				other:
					"Your # images were not kept when the page reloaded. Add them again.",
			})}
		</Text>
	) : null;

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
						radius={0}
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

/** The list's column names, above the rows; a phone drops them. */
export const TicketColumns = () => (
	<div className={`${classes.row} ${classes.columns}`} aria-hidden="true">
		<span className={classes.num}>
			<Trans>No.</Trans>
		</span>
		<span className={classes.subject}>
			<Trans>Ticket</Trans>
		</span>
		<span className={classes.place}>
			<Trans>Workspace</Trans>
		</span>
		<span className={classes.status}>
			<Trans>Status</Trans>
		</span>
		<span className={classes.date}>
			<Trans>Updated</Trans>
		</span>
	</div>
);

/** One ticket in columns: number, subject over its last line, place, status, date; the row opens /support/<id>. */
export function TicketRow({
	ticket,
	selected,
	fresh = false,
}: {
	ticket: CustomerTicket;
	selected: boolean;
	/** Just sent: drawn on the action tint for a moment, so the eye finds it. */
	fresh?: boolean;
}) {
	const { state } = useLocation();
	const { language } = useParams();
	const from = (state as SupportState)?.from;
	const { short } = useSupportDates();
	const place = ticketPlace(ticket);
	const last = ticket.messages.at(-1);
	// Only this row's subject carries the glide name, and only while its page opens or closes.
	const gliding = useGliding(`/${language}/support/${ticket.id}`);
	return (
		<I18nLink
			to={`/support/${ticket.id}`}
			state={from ? ({ from } satisfies SupportState) : null}
			viewTransition
			className={classes.row}
			aria-current={selected ? "true" : undefined}
			data-fresh={fresh || undefined}
			data-testid="support-ticket-row"
		>
			<Text size="sm" c="dimmed" className={classes.num}>
				#{ticket.number}
			</Text>
			<span className={classes.subject}>
				<Text
					size="sm"
					truncate
					fw={ticket.unread ? 600 : undefined}
					c={ticket.status === "resolved" ? "dimmed" : undefined}
					style={{ viewTransitionName: gliding ? GLIDE : undefined }}
				>
					{ticket.unread && (
						<>
							<span
								className={classes.unread}
								aria-hidden="true"
								data-testid="support-unread"
							/>
							<VisuallyHidden>
								<Trans>New reply:</Trans>{" "}
							</VisuallyHidden>
						</>
					)}
					{ticket.subject}
				</Text>
				{last && (
					<Text size="xs" c="dimmed" truncate data-testid="support-snippet">
						{authorLabel(last)}: {last.body}
					</Text>
				)}
			</span>
			<Text
				size="xs"
				c="dimmed"
				truncate
				className={classes.place}
				data-testid="support-place"
			>
				{place}
			</Text>
			<span className={classes.status}>
				<StatusBadge ticket={ticket} />
			</span>
			<Text size="xs" c="dimmed" className={classes.date}>
				<time dateTime={ticket.updated_at}>{short(ticket.updated_at)}</time>
			</Text>
		</I18nLink>
	);
}
