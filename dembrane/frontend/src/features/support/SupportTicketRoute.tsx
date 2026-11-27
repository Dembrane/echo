import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Group,
	Loader,
	Text,
	Textarea,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ArrowLeftIcon, CheckIcon, EyeIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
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
import { GLIDE } from "./glide";
import { authorLabel, ticketFacts, whoCanSee } from "./labels";
import type { SupportState } from "./origin";
import { MessageImages, StatusBadge } from "./parts";
import classes from "./support.module.css";

/** A ticket's own page: its title (which glides in from the list), then the conversation as a transcript. */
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
			<section aria-label={t`Conversation`}>
				<Anchor
					component={I18nLink}
					to={back ?? "/support"}
					state={back ? null : state}
					viewTransition={!back}
					size="sm"
					c="dimmed"
					className={classes.back}
					data-testid="support-back"
				>
					<Group gap={4} wrap="nowrap">
						<ArrowLeftIcon size={14} />
						{back ? <Trans>Back</Trans> : <Trans>Support</Trans>}
					</Group>
				</Anchor>
				{isLoading && <Loader size="sm" />}
				{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
				{ticket && (
					<>
						<Head ticket={ticket} />
						<Transcript key={ticket.id} ticket={ticket} />
					</>
				)}
			</section>
		</PageContainer>
	);
};

function Head({ ticket }: { ticket: CustomerTicket }) {
	const who = whoCanSee(ticket);
	return (
		<header className={classes.head}>
			<Title
				order={2}
				fz={{ base: "h3", sm: "h2" }}
				m={0}
				className={classes.title}
				style={{ viewTransitionName: GLIDE }}
			>
				<span className={classes.number}>#{ticket.number}</span>{" "}
				{ticket.subject}
			</Title>
			<Group gap="sm" wrap="wrap">
				<StatusBadge ticket={ticket} />
				<Text size="xs" c="dimmed">
					{ticketFacts(ticket).join(" · ")}
				</Text>
			</Group>
			{who && (
				<Group gap={6} wrap="nowrap">
					<EyeIcon
						size={14}
						color="var(--app-muted)"
						style={{ flexShrink: 0 }}
					/>
					<Text size="xs" c="dimmed" data-testid="support-who-can-see">
						{who}
					</Text>
				</Group>
			)}
		</header>
	);
}

/** Who spoke in a narrow column, what they said as running text; replying writes the next line. */
function Transcript({ ticket }: { ticket: CustomerTicket }) {
	const [reply, setReply] = useState("");
	const images = useImageDrafts();
	const send = useReplyTicket(ticket.id);
	const resolve = useResolveTicket(ticket.id);
	const formatDate = useFormatDate();
	const resolved = ticket.status === "resolved";
	const end = useRef<HTMLDivElement>(null);
	const count = ticket.messages.length;
	const seen = useRef(count);
	// A new line (yours or ours) comes into view; opening the page starts at the title.
	useEffect(() => {
		if (count > seen.current)
			end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
		seen.current = count;
	}, [count]);
	const clearErrors = () => {
		send.reset();
		resolve.reset();
	};
	const submit = () => {
		if (!reply.trim() || send.isPending) return;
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
	};
	return (
		<>
			<ol aria-label={t`Messages`} className={classes.tx}>
				{ticket.messages.map((m) => (
					<li
						key={m.id}
						className={classes.txLine}
						data-us={m.from === "dembrane" || undefined}
						data-mine={m.mine || undefined}
					>
						<div className={classes.txWho}>
							<Text
								size="sm"
								className={classes.txName}
								data-testid="support-author"
							>
								{authorLabel(m)}
							</Text>
							<Text size="xs" c="dimmed">
								{formatDate(m.created_at)}
							</Text>
						</div>
						<div className={classes.txText}>
							<Text
								style={{ whiteSpace: "pre-wrap" }}
								lh={1.75}
								data-testid="support-body"
							>
								{m.body}
							</Text>
							<MessageImages images={m.attachments} />
						</div>
					</li>
				))}
			</ol>
			{resolved && (
				<div className={classes.txMark} data-testid="support-resolved-mark">
					<CheckIcon size={12} />
					<Trans>Resolved</Trans>
				</div>
			)}
			<div className={classes.txReply} ref={end}>
				<div className={classes.txWho}>
					<Text size="sm">
						<Trans>You</Trans>
					</Text>
				</div>
				<div className={classes.txReplyBody}>
					{resolved ? (
						<Text size="xs" c="dimmed">
							<Trans>This ticket is resolved. A reply opens it again.</Trans>
						</Text>
					) : (
						ticket.mine && (
							<Text size="xs" c="dimmed">
								<Trans>Got your answer?</Trans>{" "}
								<Button
									variant="transparent"
									size="compact-xs"
									px={0}
									fz="xs"
									loading={resolve.isPending}
									onClick={() => {
										clearErrors();
										resolve.mutate();
									}}
								>
									<Trans>Mark as solved</Trans>
								</Button>
							</Text>
						)
					)}
					<ImageDraftList drafts={images} />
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
					<div className={classes.replyBar}>
						<span className={classes.attach}>
							<AddImagesButton drafts={images} variant="subtle" />
						</span>
						<Button
							variant="filled"
							disabled={!reply.trim()}
							loading={send.isPending}
							onClick={submit}
							data-testid="support-send"
						>
							<Trans>Send</Trans>
						</Button>
					</div>
					<ErrorNotice error={send.error ?? resolve.error} />
				</div>
			</div>
		</>
	);
}
