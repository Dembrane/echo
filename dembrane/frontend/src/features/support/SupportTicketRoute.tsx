import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Box,
	Button,
	Group,
	Loader,
	Paper,
	Stack,
	Text,
	Textarea,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useLocation, useParams } from "react-router";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import {
	AddImagesButton,
	ImageDraftList,
	useImageDrafts,
} from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import {
	type CustomerTicket,
	useMyTicket,
	useReplyTicket,
	useResolveTicket,
} from "./api";
import { authorLabel, ticketFacts } from "./labels";
import type { SupportState } from "./origin";
import { MessageImages, StatusBadge } from "./parts";

export const SupportTicketRoute = () => {
	const { ticketId = "" } = useParams();
	const { state } = useLocation();
	const back = (state as SupportState)?.back;
	const { data: ticket, isLoading, error, refetch } = useMyTicket(ticketId);
	useDocumentTitle(
		ticket
			? `#${ticket.number} ${ticket.subject} | dembrane`
			: t`Support | dembrane`,
	);
	return (
		<PageContainer width="md">
			<Stack gap="lg">
				<Anchor
					component={I18nLink}
					to={back ?? "/support"}
					state={back ? null : state}
					size="sm"
					c="dimmed"
				>
					<Group gap={4}>
						<ArrowLeftIcon size={14} />
						{back ? <Trans>Back</Trans> : <Trans>Support</Trans>}
					</Group>
				</Anchor>
				{isLoading && <Loader size="sm" />}
				{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
				{ticket && <Thread ticket={ticket} />}
			</Stack>
		</PageContainer>
	);
};

function Thread({ ticket }: { ticket: CustomerTicket }) {
	const [reply, setReply] = useState("");
	const images = useImageDrafts();
	const send = useReplyTicket(ticket.id);
	const resolve = useResolveTicket(ticket.id);
	const formatDate = useFormatDate();
	const resolved = ticket.status === "resolved";
	const clearErrors = () => {
		send.reset();
		resolve.reset();
	};
	return (
		<Stack gap="lg">
			<Stack gap={4}>
				<Text size="sm" c="dimmed">
					{[`#${ticket.number}`, ...ticketFacts(ticket)].join(" · ")}
				</Text>
				<Title order={3}>{ticket.subject}</Title>
				<StatusBadge ticket={ticket} />
			</Stack>
			<Stack
				component="ul"
				aria-label={t`Messages`}
				gap="sm"
				className="m-0 list-none p-0"
			>
				{ticket.messages.map((m) => (
					<Box
						component="li"
						key={m.id}
						maw="85%"
						style={{ alignSelf: m.mine ? "flex-end" : "flex-start" }}
					>
						<Text size="xs" c="dimmed" ta={m.mine ? "right" : "left"} mb={2}>
							<span data-testid="support-author">{authorLabel(m)}</span>
							{" · "}
							{formatDate(m.created_at)}
						</Text>
						<Paper
							p="sm"
							radius="md"
							bg={m.mine ? "var(--app-action-tint)" : "var(--app-quiet)"}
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
				))}
			</Stack>
			<Stack gap="xs">
				{resolved && (
					<Text size="sm" c="dimmed">
						<Trans>This ticket is resolved. A reply opens it again.</Trans>
					</Text>
				)}
				<Textarea
					aria-label={t`Reply`}
					placeholder={t`Write a reply`}
					autosize
					minRows={3}
					maxRows={12}
					maxLength={8000}
					value={reply}
					onChange={(e) => setReply(e.currentTarget.value)}
					onPaste={images.onPaste}
				/>
				<ImageDraftList drafts={images} />
				<Group justify="space-between">
					<Group gap="sm">
						<AddImagesButton drafts={images} variant="default" />
					</Group>
					<Group gap="sm">
						{!resolved && ticket.mine && (
							<Button
								variant="default"
								loading={resolve.isPending}
								onClick={() => {
									clearErrors();
									resolve.mutate();
								}}
							>
								<Trans>Mark as solved</Trans>
							</Button>
						)}
						<Button
							disabled={!reply.trim()}
							loading={send.isPending}
							onClick={() => {
								clearErrors();
								send.mutate(
									{ body: reply, files: images.files },
									{
										onSuccess: () => {
											setReply("");
											images.clear();
										},
									},
								);
							}}
						>
							<Trans>Send</Trans>
						</Button>
					</Group>
				</Group>
				<ErrorNotice error={send.error ?? resolve.error} />
			</Stack>
		</Stack>
	);
}
