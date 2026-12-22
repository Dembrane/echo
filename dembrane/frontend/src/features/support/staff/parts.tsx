import { Trans } from "@lingui/react/macro";
import { Anchor, Group, Text } from "@mantine/core";
import { ClockIcon } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { PersonAvatar } from "@/components/common/UserAvatar";
import { ResolvedCheck } from "../parts";
import type { InboxRow } from "./api";
import classes from "./inbox.module.css";
import {
	humanDuration,
	minutesSince,
	staffStatusDot,
	staffStatusLabel,
	waitColor,
} from "./labels";

/** A ticket's state: a small coloured square and the word, a check once resolved. */
export const StaffStatusMark = ({ row }: { row: InboxRow }) => (
	<span
		className={classes.statusMark}
		data-resolved={row.status === "resolved" || undefined}
		data-testid="support-status"
	>
		{row.status === "resolved" ? (
			<ResolvedCheck />
		) : (
			<span
				className={classes.dot}
				style={{ background: staffStatusDot(row) }}
			/>
		)}
		<span className={classes.truncate}>{staffStatusLabel(row)}</span>
	</span>
);

/** Who holds the ticket; an open one nobody holds says so quietly. */
export function AssigneeMark({ row }: { row: InboxRow }) {
	if (!row.assignee_user_id)
		return row.status === "resolved" ? null : (
			<Text size="xs" c="dimmed">
				<Trans>Unassigned</Trans>
			</Text>
		);
	const name = row.assignee_name;
	return (
		<Group gap={8} wrap="nowrap" miw={0}>
			<PersonAvatar person={{ name, avatar: row.assignee_avatar }} size={24} />
			<Text size="xs" truncate data-testid="support-assignee">
				{name ?? <Trans>Former user</Trans>}
			</Text>
		</Group>
	);
}

/** The open ticket or the metrics, over the list and the scrim. */
export function Drawer({
	label,
	onClose,
	children,
}: {
	label: string;
	onClose: () => void;
	children: ReactNode;
}) {
	return (
		<>
			{/* The list behind it stays put; Esc and the close button are the keyboard's way out. */}
			<button
				data-testid="drawer-close-button"
				type="button"
				aria-hidden="true"
				tabIndex={-1}
				className={classes.scrim}
				onClick={onClose}
			/>
			<aside className={classes.drawer} aria-label={label}>
				{children}
			</aside>
		</>
	);
}

/** The time now, again every minute, so waits keep counting. */
export function useNow(every = 60_000) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), every);
		return () => clearInterval(id);
	}, [every]);
	return now;
}

/** How long the requester has waited on dembrane, coloured as it grows. */
export function WaitClock({ since, now }: { since: string; now: number }) {
	const minutes = minutesSince(since, now);
	return (
		<Text
			span
			size="xs"
			c={waitColor(minutes)}
			style={{
				alignItems: "center",
				display: "inline-flex",
				flexShrink: 0,
				gap: 4,
				whiteSpace: "nowrap",
			}}
			data-testid="support-wait"
		>
			<ClockIcon size={16} aria-hidden />
			{humanDuration(minutes)}
		</Text>
	);
}

/** A side request that failed: one quiet line and a way to ask again. */
export function QuietError({
	children,
	onRetry,
}: {
	children: ReactNode;
	onRetry: () => void;
}) {
	return (
		<Text size="xs" c="dimmed" data-testid="support-load-failed">
			<span>{children}</span>{" "}
			<Anchor
				data-testid="quiet-error-try-again-link"
				component="button"
				type="button"
				fz="xs"
				onClick={onRetry}
			>
				<Trans>Try again</Trans>
			</Anchor>
		</Text>
	);
}
