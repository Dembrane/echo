import { Trans } from "@lingui/react/macro";
import { SimpleGrid, Stack, Text, UnstyledButton } from "@mantine/core";
import {
	CalendarBlankIcon,
	ChatCircleIcon,
	ChatTextIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { useParams } from "react-router";
import { ReportIssueModal } from "@/components/feedback/ReportIssueModal";
import { useMyTickets, useRefreshMyTickets } from "@/features/support/api";
import { TicketList } from "@/features/support/parts";
import { PageSection } from "./PageSection";
import { AskForm } from "./Questions";

/**
 * The three ways to reach dembrane, side by side as equals, the same three as the Help
 * menu: feedback (a heads-up, no answer needed), a written question answered here, or a
 * call. The person's tickets for this organisation follow, as the Support page lists them.
 */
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
	const tickets = mine?.filter((t) => t.org?.id === orgId) ?? [];
	return (
		<PageSection title={<Trans>Talk to us</Trans>} testId="questions">
			<Stack gap="md">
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
							icon={<ChatCircleIcon size={20} aria-hidden />}
							title={<Trans>Give feedback</Trans>}
							body={<Trans>Tell us what works and what does not.</Trans>}
							onClick={() => setFeedback(true)}
							testId="give-feedback"
						/>
						<Choice
							icon={<ChatTextIcon size={20} aria-hidden />}
							title={<Trans>Ask a question</Trans>}
							body={<Trans>Our answer appears here, on this page.</Trans>}
							onClick={() => setAsking(true)}
							testId="ask-question"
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
				<TicketList tickets={tickets} />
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
			p="md"
			onClick={onClick}
			data-testid={testId}
		>
			<Stack gap="xs">
				<Text c="var(--app-action)" style={{ lineHeight: 0 }}>
					{icon}
				</Text>
				<Text>{title}</Text>
				<Text size="sm" c="dimmed">
					{body}
				</Text>
			</Stack>
		</UnstyledButton>
	);
}
