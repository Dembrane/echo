import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Loader,
	Text,
	Textarea,
	Title,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ArrowCounterClockwiseIcon, CheckIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router";
import {
	AddImagesButton,
	ImageDraftList,
} from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import {
	type CustomerTicket,
	sentBefore,
	useMyTicket,
	useReplyTicket,
	useResolveTicket,
} from "./api";
import { SideCard } from "./cards";
import { useSupportDates } from "./dates";
import { useDraft } from "./draft";
import { GLIDE } from "./glide";
import {
	authorLabel,
	openedLabel,
	placeTrail,
	ticketPlace,
	whoCanSee,
	whoCanSeeShort,
} from "./labels";
import { Linkified } from "./linkify";
import type { SupportState } from "./origin";
import {
	DraftFields,
	LostImages,
	MessageImages,
	ResolvedCheck,
	SentBefore,
	SpeakerAvatar,
	StatusMark,
} from "./parts";
import classes from "./support.module.css";

/** A ticket's own page: where it sits, its subject (which glides in from the list), the thread, and what it is beside it. */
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
		<PageContainer width="lg" className={classes.page}>
			<nav aria-label={t`Support pages`} className={classes.crumbs}>
				<Anchor
					component={I18nLink}
					to={back ?? "/support"}
					state={back ? null : state}
					viewTransition={!back}
					size="sm"
					data-testid="support-back"
				>
					{back ? <Trans>Back</Trans> : <Trans>Support</Trans>}
				</Anchor>
				{ticket && (
					<>
						<span aria-hidden="true">›</span>
						<span>#{ticket.number}</span>
					</>
				)}
			</nav>
			{isLoading && <Loader size="sm" />}
			{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
			{ticket && (
				<>
					<Head ticket={ticket} />
					<Body key={ticket.id} ticket={ticket} />
				</>
			)}
		</PageContainer>
	);
};

function Head({ ticket }: { ticket: CustomerTicket }) {
	const { full } = useSupportDates();
	const opened = full(ticket.created_at);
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
				{ticket.subject}
			</Title>
			<div className={classes.meta}>
				<StatusMark ticket={ticket} />
				<Text size="sm" c="dimmed" data-testid="support-facts">
					{facts.join(" · ")}
				</Text>
			</div>
		</header>
	);
}

const fromUs = (ticket: CustomerTicket) =>
	ticket.messages.filter((m) => m.from === "dembrane");

/** One fact: its name at the left, the fact at the right edge, the rest of it on hover. */
type Fact = { name: string; value: string; hint?: string; testId?: string };

/** When it was received, answered and solved; where it lives; who can read it. */
function Facts({ ticket }: { ticket: CustomerTicket }) {
	const { full: stamp } = useSupportDates();
	const ours = fromUs(ticket);
	const first = ours[0];
	const last = ours.length > 1 ? ours.at(-1) : undefined;
	const place = placeTrail(ticket);
	const who = whoCanSeeShort(ticket);
	const lines: Fact[] = [
		{ name: t`Received`, value: stamp(ticket.created_at) },
		{
			name: t`First reply`,
			value: first ? stamp(first.created_at) : t`Not yet`,
		},
		...(last ? [{ name: t`Last reply`, value: stamp(last.created_at) }] : []),
		...(ticket.resolved_at
			? [{ name: t`Solved`, value: stamp(ticket.resolved_at) }]
			: []),
		...(place.length
			? [
					{
						name: t`Workspace`,
						testId: "support-where",
						value: place.join(" › "),
					},
				]
			: []),
		...(who
			? [
					{
						hint: whoCanSee(ticket) ?? undefined,
						name: t`Who can see it`,
						testId: "support-who-can-see",
						value: who,
					},
				]
			: []),
	];
	return (
		<SideCard title={<Trans>Details</Trans>}>
			<dl className={classes.facts} data-testid="support-timeline">
				{lines.map(({ name, value, hint, testId }) => (
					<div key={name} className={classes.fact}>
						<dt>{name}</dt>
						<dd data-testid={testId}>
							{hint ? (
								<Tooltip
									label={hint}
									multiline
									w={260}
									events={{ focus: true, hover: true, touch: true }}
								>
									<UnstyledButton className={classes.factHint}>
										{value}
									</UnstyledButton>
								</Tooltip>
							) : (
								value
							)}
						</dd>
					</div>
				))}
			</dl>
		</SideCard>
	);
}

/** A reply to a solved ticket opens it again, so it never does so unsaid. */
function Reopens({ resolvedAt }: { resolvedAt: string | null }) {
	const { full: stamp } = useSupportDates();
	const when = resolvedAt ? stamp(resolvedAt) : null;
	return (
		<Tooltip label={when ? t`Resolved ${when}` : t`Resolved`}>
			<span className={classes.reopens} data-testid="support-reopens">
				<ArrowCounterClockwiseIcon size={13} aria-hidden="true" />
				<Trans>Replying reopens it</Trans>
			</span>
		</Tooltip>
	);
}

/** The thread and the reply box, with what the ticket is beside them; narrower, that column stacks under. */
function Body({ ticket }: { ticket: CustomerTicket }) {
	const draft = useDraft(`reply:${ticket.id}`, { body: "" });
	const reply = draft.fields.body;
	const images = draft.images;
	// Words typed while it went stay; only what was sent goes.
	const send = useReplyTicket(ticket.id, (v) => {
		if (draft.sent({ body: v.body }, v.files)) draft.clear();
	});
	const resolve = useResolveTicket(ticket.id);
	const { full: stamp } = useSupportDates();
	const resolved = ticket.status === "resolved";
	const list = useRef<HTMLOListElement>(null);
	const box = useRef<HTMLTextAreaElement>(null);
	const count = ticket.messages.length;
	const seen = useRef(count);
	// Your own message comes into view from its start; ours only when you are at the end and not typing.
	// biome-ignore lint/correctness/useExhaustiveDependencies: follows new messages alone
	useEffect(() => {
		const items = list.current?.children;
		const first = items?.[seen.current];
		if (count > seen.current && first) {
			const before = items[seen.current - 1];
			const atEnd =
				!before || before.getBoundingClientRect().bottom <= window.innerHeight;
			const typing = document.activeElement === box.current;
			if (ticket.messages.at(-1)?.mine || (atEnd && !typing))
				first.scrollIntoView({ behavior: "smooth", block: "start" });
		}
		seen.current = count;
	}, [count]);
	const clearErrors = () => {
		send.reset();
		resolve.reset();
	};
	// Send stays pressable; pressing it empty says what is missing.
	const [empty, setEmpty] = useState(false);
	const submit = () => {
		if (send.isPending || resolve.isPending) return;
		if (!reply.trim()) {
			setEmpty(true);
			return;
		}
		clearErrors();
		send.mutate(
			{ body: reply, files: images.files, id: draft.id },
			{
				onError: (e) => {
					if (sentBefore(e)) draft.renew();
				},
			},
		);
	};
	const markSolved = () => {
		if (send.isPending) return;
		clearErrors();
		resolve.mutate();
	};
	const thread = (
		<>
			<ol ref={list} aria-label={t`Messages`} className={classes.tx}>
				{ticket.messages.map((m) => (
					<li
						key={m.id}
						className={classes.txLine}
						data-us={m.from === "dembrane" || undefined}
						data-mine={m.mine || undefined}
					>
						<SpeakerAvatar message={m} size={32} />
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
								<Linkified text={m.body} />
							</Text>
							<MessageImages images={m.attachments} />
						</div>
					</li>
				))}
			</ol>
			{resolved && (
				<div
					className={`${classes.activity} ${classes.solved}`}
					data-testid="support-resolved-mark"
				>
					<ResolvedCheck />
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
			{/* Above the reply box: on a phone the box sticks to the bottom, and what is under it is out of sight. */}
			{empty && (
				<Text
					size="xs"
					c="var(--app-danger)"
					role="alert"
					data-testid="support-reply-empty"
				>
					<Trans>Write a reply first.</Trans>
				</Text>
			)}
			{sentBefore(send.error) ? (
				<SentBefore>
					<Trans>
						We got your earlier version of this reply. Send again to send this
						version as a new message.
					</Trans>
				</SentBefore>
			) : (
				<ErrorNotice
					error={send.error ?? resolve.error}
					onRetry={send.error ? submit : markSolved}
					inSupport
				/>
			)}
			<ImageDraftList drafts={images} />
			<LostImages count={draft.lostImages} />
			<div className={classes.replyCard}>
				{/* In the box, so a phone's sticky reply card carries it too. */}
				{resolved && (
					<div className={classes.replyTop}>
						<Reopens resolvedAt={ticket.resolved_at} />
					</div>
				)}
				<DraftFields ready={draft.ready}>
					<Textarea
						ref={box}
						aria-label={t`Reply`}
						placeholder={t`Write a reply`}
						variant="unstyled"
						className={classes.replyText}
						autosize
						minRows={4}
						maxRows={12}
						maxLength={8000}
						value={reply}
						onChange={(e) => {
							draft.set({ body: e.currentTarget.value });
							setEmpty(false);
						}}
						onPaste={images.onPaste}
					/>
				</DraftFields>
				<div className={classes.replyBar}>
					<AddImagesButton drafts={images} variant="subtle" />
					<Button
						variant="filled"
						loading={send.isPending}
						// A reply landing after Mark as solved would open the ticket again.
						disabled={resolve.isPending}
						onClick={submit}
						data-testid="support-send"
					>
						<Trans>Send</Trans>
					</Button>
				</div>
			</div>
		</>
	);
	return (
		<div className={classes.split}>
			<section aria-label={t`Conversation`} className={classes.mainCol}>
				{thread}
			</section>
			<aside aria-label={t`About this ticket`} className={classes.aside}>
				{resolved ? (
					<SideCard
						title={
							<span className={classes.solved}>
								<ResolvedCheck />
								<Trans>Solved</Trans>
							</span>
						}
					>
						{ticket.resolved_at && (
							<Text size="xs" c="dimmed" data-testid="support-solved-note">
								{stamp(ticket.resolved_at)}
							</Text>
						)}
					</SideCard>
				) : (
					ticket.mine && (
						<SideCard title={<Trans>Got your answer?</Trans>}>
							<Button
								variant="default"
								leftSection={<CheckIcon size={16} />}
								loading={resolve.isPending}
								// A reply on its way would land on a solved ticket and open it again.
								disabled={send.isPending}
								onClick={markSolved}
							>
								<Trans>Mark as solved</Trans>
							</Button>
						</SideCard>
					)
				)}
				<Facts ticket={ticket} />
			</aside>
		</div>
	);
}
