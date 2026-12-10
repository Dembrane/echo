import { t } from "@lingui/core/macro";
import { Badge, Group, Text } from "@mantine/core";
import { Clock, Moon, Warning } from "@phosphor-icons/react";
import { useEffect, useState } from "react";

export interface SlaCountdownBadgeProps {
	slaDueAt?: string | null;
	snoozedUntil?: string | null;
	status?: string | null;
	now?: Date;
}

export type SlaBadgeState =
	| { kind: "none" }
	| { kind: "snoozed"; label: string }
	| { kind: "breached"; label: string }
	| { kind: "countdown"; label: string; urgent: boolean };

/** Formats a positive duration in milliseconds as a compact human string (e.g. "1h 40m", "2h", "25m"). */
export function formatSlaDuration(ms: number): string {
	const totalMinutes = Math.max(1, Math.round(ms / 60_000));
	const days = Math.floor(totalMinutes / (60 * 24));
	const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
	const minutes = totalMinutes % 60;

	if (days > 0) {
		return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
	}
	if (hours > 0) {
		return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
	}
	return `${minutes}m`;
}

function formatSnoozeUntil(target: Date, now: Date): string {
	const sameDay =
		target.getFullYear() === now.getFullYear() &&
		target.getMonth() === now.getMonth() &&
		target.getDate() === now.getDate();
	const hh = String(target.getHours()).padStart(2, "0");
	const mm = String(target.getMinutes()).padStart(2, "0");
	if (sameDay) {
		return `${hh}:${mm}`;
	}
	const month = target.toLocaleString("en-GB", { month: "short" });
	return `${target.getDate()} ${month}, ${hh}:${mm}`;
}

export function computeSlaBadgeState(
	{
		slaDueAt,
		snoozedUntil,
		status,
	}: Pick<SlaCountdownBadgeProps, "slaDueAt" | "snoozedUntil" | "status">,
	now: Date,
): SlaBadgeState {
	const nowMs = now.getTime();

	if (snoozedUntil) {
		const snoozeDate = new Date(snoozedUntil);
		if (!Number.isNaN(snoozeDate.getTime()) && snoozeDate.getTime() > nowMs) {
			const until = formatSnoozeUntil(snoozeDate, now);
			return {
				kind: "snoozed",
				label: t`Snoozed until ${until}`,
			};
		}
	}

	if (
		status === "resolved" ||
		status === "closed" ||
		status === "waiting_on_customer"
	) {
		return { kind: "none" };
	}

	if (!slaDueAt) {
		return { kind: "none" };
	}

	const dueDate = new Date(slaDueAt);
	if (Number.isNaN(dueDate.getTime())) {
		return { kind: "none" };
	}

	const diffMs = dueDate.getTime() - nowMs;
	if (diffMs <= 0) {
		const elapsed = formatSlaDuration(-diffMs);
		return {
			kind: "breached",
			label: t`SLA breached ${elapsed}`,
		};
	}

	const remaining = formatSlaDuration(diffMs);
	return {
		kind: "countdown",
		label: t`SLA ${remaining}`,
		urgent: diffMs <= 2 * 60 * 60_000,
	};
}

export function SlaCountdownBadge({
	slaDueAt,
	snoozedUntil,
	status,
	now: controlledNow,
}: SlaCountdownBadgeProps) {
	const [tickNow, setTickNow] = useState(() => new Date());

	useEffect(() => {
		if (controlledNow) return;
		const id = window.setInterval(() => setTickNow(new Date()), 30_000);
		return () => window.clearInterval(id);
	}, [controlledNow]);

	const now = controlledNow ?? tickNow;
	const state = computeSlaBadgeState({ slaDueAt, snoozedUntil, status }, now);

	if (state.kind === "none") return null;

	const color =
		state.kind === "breached"
			? "red"
			: state.kind === "countdown" && state.urgent
				? "primary"
				: "gray";

	const icon =
		state.kind === "snoozed" ? (
			<Moon size={16} weight="light" aria-hidden="true" />
		) : state.kind === "breached" ? (
			<Warning size={16} weight="light" aria-hidden="true" />
		) : (
			<Clock size={16} weight="light" aria-hidden="true" />
		);

	return (
		<Badge
			variant="outline"
			color={color}
			size="sm"
			data-testid={`sla-badge-${state.kind}`}
			style={{ fontVariantNumeric: "tabular-nums" }}
		>
			<Group gap={4} wrap="nowrap" component="span">
				{icon}
				<Text span size="xs" inherit>
					{state.label}
				</Text>
			</Group>
		</Badge>
	);
}
