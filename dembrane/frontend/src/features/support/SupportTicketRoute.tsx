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
import { useDocumentTitle, useMediaQuery } from "@mantine/hooks";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router";
import {
	AddImagesButton,
	ImageDraftList,
	useImageDrafts,
} from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { useLanguage } from "@/hooks/useLanguage";
import {
	type CustomerTicket,
	useMyTicket,
	useReplyTicket,
	useResolveTicket,
} from "./api";
import { GLIDE } from "./glide";
import {
	authorLabel,
	openedLabel,
	placeTrail,
	ticketPlace,
	whoCanSee,
} from "./labels";
import type { SupportState } from "./origin";
import {
	MessageImages,
	SpeakerAvatar,
	StatusBadge,
	useStampDate,
} from "./parts";
import classes from "./support.module.css";

/** A ticket's own page: its title (which glides in from the list), the thread, and what the ticket is beside it. */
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
		<PageContainer width="lg">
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
						<Body ticket={ticket} />
					</>
				)}
			</section>
		</PageContainer>
	);
};

function Head({ ticket }: { ticket: CustomerTicket }) {
	const { i18n } = useLanguage();
	const opened = new Intl.DateTimeFormat(i18n.locale, {
		day: "numeric",
		month: "short",
		...(new Date(ticket.created_at).getFullYear() !==
			new Date().getFullYear() && { year: "numeric" }),
	}).format(new Date(ticket.created_at));
	const facts = [ticketPlace(ticket), openedLabel(ticket, opened)].filter(
		Boolean,
	);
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
				<Text size="sm" c="dimmed" data-testid="support-facts">
					{facts.join(" · ")}
				</Text>
			</Group>
		</header>
	);
}

const fromUs = (ticket: CustomerTicket) =>
	ticket.messages.filter((m) => m.from === "dembrane");

/** The thread beside what the ticket is; on a phone the facts fold above it. */
function Body({ ticket }: { ticket: CustomerTicket }) {
	const phone = useMediaQuery("(max-width: 40em)");
	const stamp = useStampDate();
	const last = fromUs(ticket).at(-1);
	const received = stamp(ticket.created_at);
	return (
		<>
			{phone && (
				<details className={classes.fold}>
					<summary>
						{last
							? t`This ticket: received ${received}, last reply ${stamp(last.created_at)}`
							: t`This ticket: received ${received}`}
					</summary>
					<Facts ticket={ticket} />
				</details>
			)}
			<div className={classes.split}>
				<div className={classes.threadCol}>
					<Transcript key={ticket.id} ticket={ticket} />
				</div>
				{!phone && (
					<aside aria-label={t`About this ticket`} className={classes.aside}>
						<Facts ticket={ticket} />
					</aside>
				)}
			</div>
		</>
	);
}

/** When it was received, answered and solved; where it lives; who can read it. */
function Facts({ ticket }: { ticket: CustomerTicket }) {
	const stamp = useStampDate();
	const ours = fromUs(ticket);
	const first = ours[0];
	const last = ours.length > 1 ? ours.at(-1) : undefined;
	const steps = [
		{ at: ticket.created_at, label: t`Received` },
		{ at: first?.created_at ?? null, label: t`First reply from us` },
		...(last ? [{ at: last.created_at, label: t`Last reply from us` }] : []),
		{ at: ticket.resolved_at, label: t`Solved` },
	];
	const place = placeTrail(ticket);
	const who = whoCanSee(ticket);
	return (
		<>
			<div className={classes.fact}>
				<h2 className={classes.factHead}>
					<Trans>This ticket</Trans>
				</h2>
				<ol className={classes.steps} data-testid="support-timeline">
					{steps.map((s) => (
						<li key={s.label} data-done={s.at ? true : undefined}>
							<span className={classes.dot} aria-hidden="true" />
							<span>{s.label}</span>
							<span className={classes.stepWhen}>
								{s.at ? stamp(s.at) : t`Not yet`}
							</span>
						</li>
					))}
				</ol>
			</div>
			{place.length > 0 && (
				<div className={classes.fact}>
					<h2 className={classes.factHead}>
						<Trans>Where</Trans>
					</h2>
					<Text size="sm" data-testid="support-where">
						{place.join(" › ")}
					</Text>
				</div>
			)}
			{who && (
				<div className={classes.fact}>
					<h2 className={classes.factHead}>
						<Trans>Who can see it</Trans>
					</h2>
					<Text size="sm" data-testid="support-who-can-see">
						{who}
					</Text>
				</div>
			)}
		</>
	);
}

/** Each message under who wrote it, our replies under dembrane's mark; replying writes the next one. */
function Transcript({ ticket }: { ticket: CustomerTicket }) {
	const [reply, setReply] = useState("");
	const images = useImageDrafts();
	const send = useReplyTicket(ticket.id);
	const resolve = useResolveTicket(ticket.id);
	const stamp = useStampDate();
	const resolved = ticket.status === "resolved";
	const end = useRef<HTMLDivElement>(null);
	const count = ticket.messages.length;
	const seen = useRef(count);
	// A new message (yours or ours) comes into view; opening the page starts at the title.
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
						<SpeakerAvatar message={m} />
						<div className={classes.txWho}>
							<Text size="sm" data-testid="support-author">
								{authorLabel(m)}
							</Text>
							<Text size="xs" c="dimmed">
								{stamp(m.created_at)}
							</Text>
						</div>
						<div className={classes.txText}>
							<Text
								style={{ whiteSpace: "pre-wrap" }}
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
				<div className={classes.activity} data-testid="support-resolved-mark">
					<span className={classes.dot} aria-hidden="true" />
					<span>
						<Trans>Marked as solved</Trans>
					</span>
					{ticket.resolved_at && (
						<span>
							{" · "}
							{stamp(ticket.resolved_at)}
						</span>
					)}
				</div>
			)}
			<div className={classes.after}>
				<div className={classes.replyCard} ref={end}>
					<ImageDraftList drafts={images} />
					<Textarea
						aria-label={t`Reply`}
						placeholder={t`Write a reply`}
						variant="unstyled"
						autosize
						minRows={3}
						maxRows={12}
						maxLength={8000}
						value={reply}
						onChange={(e) => setReply(e.currentTarget.value)}
						onPaste={images.onPaste}
					/>
					<div className={classes.replyBar}>
						<Button
							variant="filled"
							disabled={!reply.trim()}
							loading={send.isPending}
							onClick={submit}
							data-testid="support-send"
						>
							<Trans>Send</Trans>
						</Button>
						<span className={classes.attach}>
							<AddImagesButton drafts={images} variant="subtle" />
						</span>
					</div>
					<ErrorNotice error={send.error ?? resolve.error} />
				</div>
				{resolved ? (
					<Text size="sm" c="dimmed" className={classes.solved}>
						<Trans>This ticket is resolved. A reply opens it again.</Trans>
					</Text>
				) : (
					ticket.mine && (
						<div className={classes.solved}>
							<Text size="sm" c="dimmed">
								<Trans>Got your answer?</Trans>
							</Text>
							<Button
								variant="default"
								size="xs"
								loading={resolve.isPending}
								onClick={() => {
									clearErrors();
									resolve.mutate();
								}}
							>
								<Trans>Mark as solved</Trans>
							</Button>
						</div>
					)
				)}
			</div>
		</>
	);
}
