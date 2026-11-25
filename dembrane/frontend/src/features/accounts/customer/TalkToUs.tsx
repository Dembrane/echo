import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Box,
	Group,
	SimpleGrid,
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
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import { I18nLink } from "@/components/common/i18nLink";
import { ReportIssueModal } from "@/components/feedback/ReportIssueModal";
import {
	type CustomerTicket,
	useMyTickets,
	useRefreshMyTickets,
} from "@/features/support/api";
import { StatusBadge } from "@/features/support/parts";
import { PageSection, Row, Rows } from "./PageSection";
import { AskForm } from "./Questions";
import classes from "./TalkToUs.module.css";

/** This account's open conversations, ways to reach us, and a link to Support for the rest. */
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
	const { language } = useParams();
	const { data: mine } = useMyTickets();
	const refresh = useRefreshMyTickets();
	const { pathname } = useLocation();
	const tickets = mine?.filter((t) => t.org?.id === orgId) ?? [];
	const open = tickets.filter((t) => t.status !== "resolved");
	const shown = open.filter((t) => t.scope === "account").slice(0, SHOWN_OPEN);
	const openCount = open.length;
	const allLink = tickets.length > shown.length && (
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
			<CaretRightIcon size={14} aria-hidden />
		</Anchor>
	);
	return (
		<PageSection
			title={<Trans>Talk to us</Trans>}
			action={allLink}
			testId="questions"
		>
			<Box pt="md" pb={shown.length ? "md" : 0}>
				{asking ? (
					<AskForm
						orgId={orgId}
						side="customer"
						onDone={() => {
							setAsking(false);
							refresh();
						}}
					/>
				) : (
					<SimpleGrid cols={{ base: 1, sm: onBookCall ? 3 : 2 }} spacing="sm">
						<Choice
							icon={<ChatTextIcon size={20} aria-hidden />}
							title={<Trans>Ask a question</Trans>}
							body={<Trans>Our answer appears here, on this page.</Trans>}
							onClick={() => setAsking(true)}
							testId="ask-question"
						/>
						<Choice
							icon={<ChatCircleIcon size={20} aria-hidden />}
							title={<Trans>Give feedback</Trans>}
							body={<Trans>Tell us what works and what does not.</Trans>}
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
					</SimpleGrid>
				)}
			</Box>
			{shown.length > 0 && (
				<Box className={classes.list}>
					<Rows>
						{shown.map((ticket) => (
							<Row key={ticket.id}>
								<Conversation ticket={ticket} />
							</Row>
						))}
					</Rows>
				</Box>
			)}
			<ReportIssueModal
				opened={feedback}
				onClose={() => {
					setFeedback(false);
					refresh();
				}}
				locale={language}
			/>
		</PageSection>
	);
}

const SHOWN_OPEN = 3;

/** A small card to press: icon and title on one line, a short line under them. */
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
			className="app-do"
			px="md"
			py="md"
			onClick={onClick}
			data-testid={testId}
		>
			<Group gap="xs" wrap="nowrap">
				<Text c="var(--app-action)" style={{ lineHeight: 0 }}>
					{icon}
				</Text>
				<Text size="sm" fw={500}>
					{title}
				</Text>
			</Group>
			<Text size="sm" c="dimmed" mt={6}>
				{body}
			</Text>
		</UnstyledButton>
	);
}

/** One open conversation: number and subject, when it last moved, and its status. */
function Conversation({ ticket }: { ticket: CustomerTicket }) {
	const { pathname } = useLocation();
	const formatDate = useFormatDate();
	return (
		<I18nLink
			to={`/support/${ticket.id}`}
			state={{ from: pathname }}
			className={classes.conversation}
		>
			<Text size="sm" truncate className={classes.subject}>
				<Text span c="dimmed" inherit>
					#{ticket.number}
				</Text>{" "}
				{ticket.subject}
			</Text>
			<Text size="xs" c="dimmed" className={classes.when}>
				{formatDate(ticket.updated_at)}
			</Text>
			<StatusBadge ticket={ticket} />
		</I18nLink>
	);
}
