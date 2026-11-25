import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Anchor,
	Button,
	Group,
	Loader,
	Text,
	Textarea,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import {
	ArrowLeftIcon,
	CheckIcon,
	EyeIcon,
	XIcon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import {
	ImageDraftList,
	useImageDrafts,
} from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import {
	type CustomerTicket,
	useMyTicket,
	useReplyTicket,
	useResolveTicket,
} from "./api";
import { authorLabel, ticketFacts, whoCanSee } from "./labels";
import type { SupportState } from "./origin";
import {
	AddImagesIcon,
	MessageImages,
	SpeakerAvatar,
	StatusBadge,
} from "./parts";
import classes from "./support.module.css";

/** The open ticket: its header, the thread, and the composer at the bottom. */
export const SupportTicketRoute = () => {
	const { ticketId = "" } = useParams();
	const { state } = useLocation();
	const back = (state as SupportState)?.back;
	const from = (state as SupportState)?.from;
	const { data: ticket, isLoading, error, refetch } = useMyTicket(ticketId);
	useDocumentTitle(
		ticket
			? `#${ticket.number} ${ticket.subject} | dembrane`
			: t`Support | dembrane`,
	);
	// Back to the page that opened it shows at every width; else phones get Support and wide screens the close.
	const toList = back ? (from ? { from } : null) : state;
	return (
		<section className={classes.conv} aria-label={t`Conversation`}>
			<div className={classes.convHead}>
				<Anchor
					component={I18nLink}
					to={back ?? "/support"}
					state={back ? null : state}
					size="sm"
					c="dimmed"
					hiddenFrom={back ? undefined : "md"}
					className={classes.back}
					data-testid="support-back"
				>
					<Group gap={4} wrap="nowrap">
						<ArrowLeftIcon size={14} />
						{back ? <Trans>Back</Trans> : <Trans>Support</Trans>}
					</Group>
				</Anchor>
				<div className={classes.convTitle}>
					{ticket && <Head ticket={ticket} />}
				</div>
				{ticket && <StatusBadge ticket={ticket} />}
				<ActionIcon
					component={I18nLink}
					to="/support"
					state={toList}
					variant="subtle"
					color="gray"
					aria-label={t`Close`}
					visibleFrom="md"
					data-testid="support-close"
				>
					<XIcon size={20} />
				</ActionIcon>
			</div>
			{isLoading && <Loader size="sm" m="md" />}
			{error && (
				<div className="p-4">
					<ErrorNotice error={error} onRetry={() => refetch()} />
				</div>
			)}
			{ticket && <Thread key={ticket.id} ticket={ticket} />}
		</section>
	);
};

function Head({ ticket }: { ticket: CustomerTicket }) {
	const who = whoCanSee(ticket);
	return (
		<>
			<Text size="xs" c="dimmed">
				{[`#${ticket.number}`, ...ticketFacts(ticket)].join(" · ")}
			</Text>
			<Text component="h2" size="lg" m={0}>
				{ticket.subject}
			</Text>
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
		</>
	);
}

function Thread({ ticket }: { ticket: CustomerTicket }) {
	const [reply, setReply] = useState("");
	const images = useImageDrafts();
	const send = useReplyTicket(ticket.id);
	const resolve = useResolveTicket(ticket.id);
	const formatDate = useFormatDate();
	const resolved = ticket.status === "resolved";
	const bottom = useRef<HTMLDivElement>(null);
	const count = ticket.messages.length;
	// Open on, and follow, the latest message.
	useEffect(() => {
		if (count) bottom.current?.scrollIntoView({ block: "end" });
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
			<div className={classes.scroll}>
				<ul aria-label={t`Messages`} className={classes.thread}>
					{ticket.messages.map((m) => (
						<li
							key={m.id}
							className={classes.msg}
							data-mine={m.mine || undefined}
						>
							<Text size="xs" c="dimmed" pb={3}>
								<span data-testid="support-author">{authorLabel(m)}</span>
								{" · "}
								{formatDate(m.created_at)}
							</Text>
							<div className={classes.msgRow}>
								<SpeakerAvatar message={m} />
								<div className={classes.bubble}>
									<Text
										size="sm"
										style={{ whiteSpace: "pre-wrap" }}
										data-testid="support-body"
									>
										{m.body}
									</Text>
									<MessageImages images={m.attachments} />
								</div>
							</div>
						</li>
					))}
				</ul>
				<div ref={bottom} />
			</div>
			<div className={classes.composer}>
				{resolved && (
					<Group gap={6} wrap="nowrap">
						<CheckIcon size={14} color="var(--app-success)" />
						<Text size="xs" c="dimmed">
							<Trans>This ticket is resolved. A reply opens it again.</Trans>
						</Text>
					</Group>
				)}
				{!resolved && ticket.mine && (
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
				)}
				<ImageDraftList drafts={images} />
				<div className={classes.composeRow}>
					<AddImagesIcon drafts={images} />
					<Textarea
						aria-label={t`Reply`}
						placeholder={t`Write a reply`}
						autosize
						minRows={1}
						maxRows={8}
						maxLength={8000}
						value={reply}
						onChange={(e) => setReply(e.currentTarget.value)}
						onPaste={images.onPaste}
						className={classes.grow}
					/>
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
		</>
	);
}
