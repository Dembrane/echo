import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Anchor, Button, Group, Text, Textarea } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { type CustomerTicket, useReplyTicket, useResolveTicket } from "./api";
import type { SupportState } from "./origin";
import { SpeakerAvatar, useShortDate } from "./parts";
import classes from "./support.module.css";

/** Tickets waiting on the person, each answerable in place; absent when none wait. */
export function NeedsReply({ tickets }: { tickets: CustomerTicket[] }) {
	const waiting = tickets.filter((x) => x.status === "waiting_on_customer");
	if (!waiting.length) return null;
	const label = t`Needs your reply`;
	return (
		<section aria-label={label} className={classes.needs}>
			<div className={classes.group} data-hot>
				<span>{label}</span>
				<span>{waiting.length}</span>
			</div>
			{waiting.map((ticket) => (
				<NeedCard key={ticket.id} ticket={ticket} />
			))}
		</section>
	);
}

// Our latest message, else the latest.
const latestFromUs = (ticket: CustomerTicket) =>
	[...ticket.messages].reverse().find((m) => m.from === "dembrane") ??
	ticket.messages.at(-1);

function NeedCard({ ticket }: { ticket: CustomerTicket }) {
	const { state } = useLocation();
	const from = (state as SupportState)?.from;
	const shortDate = useShortDate();
	const ours = latestFromUs(ticket);
	const [replying, setReplying] = useState(false);
	const [reply, setReply] = useState("");
	const typing = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		if (replying) typing.current?.focus();
	}, [replying]);
	const send = useReplyTicket(ticket.id);
	const resolve = useResolveTicket(ticket.id);
	const link = {
		component: I18nLink,
		state: from ? ({ from } satisfies SupportState) : null,
		to: `/support/${ticket.id}`,
	} as const;
	const number = ticket.number;
	const submit = () => {
		if (!reply.trim() || send.isPending) return;
		resolve.reset();
		send.mutate(
			{ body: reply, files: [] },
			{
				onSuccess: () => {
					setReply("");
					setReplying(false);
					toast.success(t`Reply sent on #${number}.`);
				},
			},
		);
	};
	return (
		<article className={classes.need} data-testid="support-need">
			<SpeakerAvatar message={ours} />
			<div className={classes.main}>
				<div className={classes.top}>
					<Anchor
						{...link}
						size="sm"
						c="inherit"
						className={classes.subject}
						lineClamp={2}
					>
						<Text span c="dimmed" inherit>
							#{ticket.number}
						</Text>{" "}
						{ticket.subject}
					</Anchor>
					{ours && (
						<Text size="xs" c="dimmed" className={classes.when}>
							<time dateTime={ours.created_at}>
								{shortDate(ours.created_at)}
							</time>
						</Text>
					)}
				</div>
				{ours && (
					<Text size="sm" c="dimmed" lineClamp={3} data-testid="support-ours">
						{ours.body}
					</Text>
				)}
				{replying ? (
					<div className={classes.needReply}>
						<Textarea
							aria-label={t`Reply`}
							placeholder={t`Write a reply`}
							autosize
							minRows={3}
							maxRows={10}
							maxLength={8000}
							value={reply}
							onChange={(e) => setReply(e.currentTarget.value)}
							ref={typing}
						/>
						<Group gap="sm" wrap="wrap">
							<Button
								variant="default"
								disabled={!reply.trim()}
								loading={send.isPending}
								onClick={submit}
							>
								<Trans>Send</Trans>
							</Button>
							<Button
								variant="subtle"
								onClick={() => {
									setReplying(false);
									send.reset();
								}}
							>
								<Trans>Cancel</Trans>
							</Button>
							<Anchor {...link} size="xs" c="dimmed">
								<Trans>Adding images? Open the ticket.</Trans>
							</Anchor>
						</Group>
					</div>
				) : (
					<Group gap="sm" mt={4}>
						<Button
							variant="default"
							size="xs"
							onClick={() => {
								resolve.reset();
								setReplying(true);
							}}
						>
							<Trans>Reply</Trans>
						</Button>
						{ticket.mine && (
							<Button
								variant="subtle"
								size="xs"
								loading={resolve.isPending}
								onClick={() => {
									send.reset();
									resolve.mutate(undefined, {
										onSuccess: () =>
											toast.success(t`#${number} is marked as solved.`),
									});
								}}
							>
								<Trans>Mark as solved</Trans>
							</Button>
						)}
					</Group>
				)}
				<ErrorNotice error={send.error ?? resolve.error} />
			</div>
		</article>
	);
}
