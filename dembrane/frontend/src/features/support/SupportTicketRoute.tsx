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
import { useSupportDates } from "./dates";
import { useDraft } from "./draft";
import { GLIDE } from "./glide";
import {
	authorLabel,
	openedLabel,
	placeTrail,
	ticketPlace,
	whoCanSee,
} from "./labels";
import { Linkified } from "./linkify";
import type { SupportState } from "./origin";
import {
	DraftFields,
	LostImages,
	MessageImages,
	SentBefore,
	SpeakerAvatar,
	StatusBadge,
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

// Beside the thread only with room for both (about 960px of content); else folded above it.
const WIDE = "(min-width: 80em)";

/** The thread beside what the ticket is; narrower, the facts fold above it. */
function Body({ ticket }: { ticket: CustomerTicket }) {
	// Read at once, so a wide screen never flashes the folded facts.
	const narrow = !useMediaQuery(WIDE, undefined, {
		getInitialValueInEffect: false,
	});
	const { full: stamp } = useSupportDates();
	const last = fromUs(ticket).at(-1);
	const received = stamp(ticket.created_at);
	return (
		<>
			{narrow && (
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
				{!narrow && (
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
	const { full: stamp } = useSupportDates();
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
				<h3 className={classes.factHead}>
					<Trans>This ticket</Trans>
				</h3>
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
					<h3 className={classes.factHead}>
						<Trans>Where</Trans>
					</h3>
					<Text size="sm" data-testid="support-where">
						{place.join(" › ")}
					</Text>
				</div>
			)}
			{who && (
				<div className={classes.fact}>
					<h3 className={classes.factHead}>
						<Trans>Who can see it</Trans>
					</h3>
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
	return (
		<>
			<ol ref={list} aria-label={t`Messages`} className={classes.tx}>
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
								<Linkified text={m.body} />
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
				<div className={classes.replyCard}>
					<ImageDraftList drafts={images} />
					<LostImages count={draft.lostImages} />
					<DraftFields ready={draft.ready}>
						<Textarea
							ref={box}
							aria-label={t`Reply`}
							placeholder={t`Write a reply`}
							variant="unstyled"
							autosize
							minRows={3}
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
					<div className={classes.replyBar}>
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
						<span className={classes.attach}>
							<AddImagesButton drafts={images} variant="subtle" />
						</span>
					</div>
					{sentBefore(send.error) ? (
						<SentBefore>
							<Trans>
								We got your earlier version of this reply. Send again to send
								this version as a new message.
							</Trans>
						</SentBefore>
					) : (
						<ErrorNotice
							error={send.error ?? resolve.error}
							onRetry={send.error ? submit : markSolved}
							inSupport
						/>
					)}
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
								// A reply on its way would land on a solved ticket and open it again.
								disabled={send.isPending}
								onClick={markSolved}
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
