import { Trans } from "@lingui/react/macro";
import { Anchor, Button, Group, Stack, Text } from "@mantine/core";
import {
	CalendarBlankIcon,
	CaretRightIcon,
	ChatCircleIcon,
	ChatTextIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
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
			{shown.length > 0 && (
				<Rows>
					{shown.map((ticket) => (
						<Row key={ticket.id}>
							<Conversation ticket={ticket} />
						</Row>
					))}
				</Rows>
			)}
			<Stack gap="sm" pt="md">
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
					<>
						{shown.length === 0 && (
							<Text size="sm" c="dimmed">
								<Trans>
									Questions, feedback or a call. We answer here, on this page.
								</Trans>
							</Text>
						)}
						<Group gap="xs" className={classes.actions}>
							<Button
								variant="outline"
								leftSection={<ChatTextIcon size={16} aria-hidden />}
								onClick={() => setAsking(true)}
								data-testid="ask-question"
							>
								<Trans>Ask a question</Trans>
							</Button>
							<Button
								variant="default"
								leftSection={<ChatCircleIcon size={16} aria-hidden />}
								onClick={() => setFeedback(true)}
								data-testid="give-feedback"
							>
								<Trans>Give feedback</Trans>
							</Button>
							{onBookCall && (
								<Button
									variant="default"
									leftSection={<CalendarBlankIcon size={16} aria-hidden />}
									onClick={onBookCall}
									data-testid="book-call"
								>
									<Trans>Book a call</Trans>
								</Button>
							)}
						</Group>
					</>
				)}
			</Stack>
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
