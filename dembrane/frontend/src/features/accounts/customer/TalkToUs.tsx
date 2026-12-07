import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Avatar,
	Box,
	Group,
	Modal,
	Text,
	UnstyledButton,
} from "@mantine/core";
import {
	CalendarBlankIcon,
	CaretRightIcon,
	ChatCircleIcon,
	ChatTextIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { useLocation, useParams } from "react-router";
import logomark from "@/assets/logomark-no-bg.svg";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { PersonAvatar, UserAvatar } from "@/components/common/UserAvatar";
import { ReportIssueModal } from "@/components/feedback/ReportIssueModal";
import {
	type CustomerTicket,
	useMyTickets,
	useRefreshMyTickets,
} from "@/features/support/api";
import { StatusBadge } from "@/features/support/parts";
import { PageSection } from "./PageSection";
import { AskForm } from "./Questions";
import classes from "./TalkToUs.module.css";

/** Ways to reach us beside this account's recent conversations; each conversation opens in Support. */
export function TalkToUs({
	orgId,
	onBookCall,
}: {
	orgId: string;
	/** Absent while booking a call is itself a step in To do. */
	onBookCall?: () => void;
}) {
	const [asking, setAsking] = useState(false);
	const [feedback, setFeedback] = useState(false);
	const [sentId, setSentId] = useState<string | null>(null);
	const { language } = useParams();
	const mine = useMyTickets().data;
	const refresh = useRefreshMyTickets();
	const { pathname } = useLocation();
	const tickets = mine?.filter((t) => t.org?.id === orgId) ?? [];
	const openCount = tickets.filter((t) => t.status !== "resolved").length;
	const recent = tickets
		.filter((t) => t.scope === "account")
		.sort(
			(a, b) =>
				Number(a.status === "resolved") - Number(b.status === "resolved") ||
				b.updated_at.localeCompare(a.updated_at),
		)
		.slice(0, SHOWN);
	const allLink = tickets.length > recent.length && (
		<Anchor
			component={I18nLink}
			to="/support"
			state={{ from: pathname }}
			size="sm"
			className={classes.all}
			data-testid="all-tickets"
		>
			{openCount ? (
				<Trans>All tickets ({openCount} open)</Trans>
			) : (
				<Trans>All tickets</Trans>
			)}
			<CaretRightIcon size={16} aria-hidden />
		</Anchor>
	);
	return (
		<PageSection
			title={<Trans>Talk to us</Trans>}
			action={allLink}
			testId="questions"
		>
			<div
				className={classes.layout}
				data-split={recent.length > 0 || undefined}
			>
				<div className={classes.reach}>
					<Group gap="sm" wrap="nowrap">
						<DembraneAvatar />
						<div>
							<Text size="sm">
								<Trans>The dembrane team</Trans>
							</Text>
							<Text size="xs" c="dimmed">
								<Trans>Replies come by email and in Support.</Trans>
							</Text>
						</div>
					</Group>
					<div className={classes.choices}>
						<Choice
							icon={<ChatTextIcon size={20} aria-hidden />}
							title={<Trans>Ask a question</Trans>}
							body={<Trans>Get an answer from our team.</Trans>}
							onClick={() => setAsking(true)}
							testId="ask-question"
						/>
						<Choice
							icon={<ChatCircleIcon size={20} aria-hidden />}
							title={<Trans>Give feedback</Trans>}
							body={<Trans>What works, what does not.</Trans>}
							onClick={() => setFeedback(true)}
							testId="give-feedback"
						/>
						{onBookCall && (
							<Choice
								icon={<CalendarBlankIcon size={20} aria-hidden />}
								title={<Trans>Book a call</Trans>}
								body={<Trans>Pick a time that suits you.</Trans>}
								onClick={onBookCall}
								testId="book-call"
							/>
						)}
					</div>
				</div>
				{recent.length > 0 && (
					<Box data-testid="recent">
						<Text size="xs" c="dimmed" pb="xs">
							<Trans>Recent conversations</Trans>
						</Text>
						<ul className={classes.list}>
							{recent.map((ticket) => (
								<li key={ticket.id}>
									<Conversation ticket={ticket} fresh={ticket.id === sentId} />
								</li>
							))}
						</ul>
					</Box>
				)}
			</div>
			<Modal
				opened={asking}
				onClose={() => setAsking(false)}
				title={<Trans>Ask a question</Trans>}
				size="lg"
				data-testid="ask-modal"
			>
				<AskForm
					orgId={orgId}
					side="customer"
					bare
					onDone={(sent) => {
						setAsking(false);
						if (!sent) return;
						setSentId(sent.id);
						refresh();
						toast.success(() => (
							<>
								<Trans>Question sent.</Trans>{" "}
								<Trans>
									Follow it on{" "}
									<Anchor
										component={I18nLink}
										to={`/support/${sent.id}`}
										state={{ back: pathname, from: pathname }}
										inherit
									>
										Support
									</Anchor>
									.
								</Trans>
							</>
						));
					}}
				/>
			</Modal>
			<ReportIssueModal
				opened={feedback}
				onClose={() => {
					setFeedback(false);
					refresh();
				}}
				locale={language}
				draftName="feedback:support-page"
			/>
		</PageSection>
	);
}

const SHOWN = 3;

const DembraneAvatar = ({ size = 32 }: { size?: number }) => (
	<Avatar src={logomark} alt="dembrane" size={size} className={classes.us} />
);

/** A box to press: icon on its tint, the title, one short line. */
function Choice({
	icon,
	title,
	body,
	onClick,
	testId,
}: {
	icon: ReactNode;
	title: ReactNode;
	body: ReactNode;
	onClick: () => void;
	testId: string;
}) {
	return (
		<UnstyledButton
			className={`app-do ${classes.choice}`}
			onClick={onClick}
			data-testid={testId}
		>
			<span className={classes.icon}>{icon}</span>
			<Text size="sm">{title}</Text>
			<Text size="xs" c="dimmed">
				{body}
			</Text>
		</UnstyledButton>
	);
}

/** One conversation in Support: who spoke last, the subject, when, the last message and the status. */
function Conversation({
	ticket,
	fresh,
}: {
	ticket: CustomerTicket;
	/** Just sent from here: drawn on the action tint for a moment, so the eye finds it. */
	fresh: boolean;
}) {
	const { pathname } = useLocation();
	const formatDate = useFormatDate();
	const last = ticket.messages.at(-1);
	const resolved = ticket.status === "resolved";
	return (
		<I18nLink
			to={`/support/${ticket.id}`}
			state={{ back: pathname, from: pathname }}
			className={classes.conversation}
			data-fresh={fresh || undefined}
		>
			{last?.from === "dembrane" ? (
				<DembraneAvatar size={28} />
			) : last?.mine || !last ? (
				<UserAvatar size={28} />
			) : (
				<PersonAvatar person={{ name: last.author_name }} size={28} />
			)}
			<div className={classes.main}>
				<div className={classes.top}>
					<Text
						size="sm"
						truncate
						className={`${classes.subject} ${classes.title}`}
						c={resolved ? "dimmed" : undefined}
					>
						<Text span c="dimmed" inherit>
							#{ticket.number}
						</Text>{" "}
						{ticket.subject}
					</Text>
					<Text size="xs" c="dimmed" className={classes.when}>
						{formatDate(ticket.updated_at)}
					</Text>
				</div>
				<div className={classes.top}>
					<Text size="xs" c="dimmed" truncate className={classes.subject}>
						{last && <Preview from={last} />}
					</Text>
					<StatusBadge ticket={ticket} />
				</div>
			</div>
		</I18nLink>
	);
}

const Preview = ({ from }: { from: CustomerTicket["messages"][number] }) => {
	const text = from.body.replace(/\s+/g, " ").trim();
	if (from.from === "dembrane") return <Trans>dembrane: {text}</Trans>;
	if (from.mine) return <Trans>You: {text}</Trans>;
	return <>{from.author_name ? `${from.author_name}: ${text}` : text}</>;
};
