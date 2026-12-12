import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	SegmentedControl,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useState } from "react";
import { useLanguage } from "@/hooks/useLanguage";
import { kindLabel } from "@/lib/receiptKind";
import styles from "./ConversationFlow.module.css";
import type {
	ConversationFlow,
	FlowEvent,
	Outcome,
	Snapshot,
	Version,
} from "./flow";

const pageSize = 20;
type ItemEvent = Extract<FlowEvent, { item_id: string }>;
type Clock = (at: string) => string;
const statusLabel = (value: Outcome["status"]) => {
	switch (value) {
		case "approved":
			return t`Approved`;
		case "dropped":
			return t`Left out`;
		case "pending":
			return t`Undecided`;
		case null:
			return t`Replaced`;
	}
};
function label(outcome: Outcome, snapshot?: Snapshot) {
	switch (outcome.block) {
		case "title":
			return t`Title`;
		case "summary":
			return outcome.label || t`Summary`;
		case "demographics":
			return t`Who took part`;
		case "popcorn":
			return snapshot && "kind" in snapshot
				? kindLabel(snapshot.kind)
				: t`Popcorn`;
	}
}
function sourceName(source: Version["source"]) {
	switch (source) {
		case "manual_edit":
			return t`Edited by participant`;
		case "voice_revise":
			return t`Revised from feedback`;
		case "ai_fast":
			return t`AI draft`;
		case "ai_pro":
			return t`AI review`;
	}
}
const actionName = (event: ItemEvent, version?: Version) => {
	switch (event.type) {
		case "decision":
			return event.status === "pending"
				? t`Reopened`
				: statusLabel(event.status);
		case "shown":
			return t`Viewed`;
		case "skipped":
			return t`Skipped`;
		case "version":
			return version ? sourceName(version.source) : t`Version`;
	}
};
function excerpt(snapshot: Snapshot) {
	if ("rows" in snapshot)
		return snapshot.rows.map((r) => `${r.label}: ${r.value}`).join(" · ");
	return "phrase" in snapshot ? snapshot.phrase : snapshot.text;
}
function Wording({ snapshot }: { snapshot: Snapshot }) {
	if ("rows" in snapshot)
		return (
			<dl className={styles.values}>
				{snapshot.rows.map((row) => (
					<div key={row.key}>
						<dt>{row.label}</dt>
						<dd dir="auto">{row.value}</dd>
					</div>
				))}
			</dl>
		);
	if ("phrase" in snapshot)
		return (
			<>
				<Text dir="auto">{snapshot.phrase}</Text>
				{snapshot.quote && (
					<blockquote className={styles.quote} dir="auto">
						{snapshot.quote}
					</blockquote>
				)}
			</>
		);
	return (
		<>
			<Text className={styles.words} dir="auto">
				{snapshot.text}
			</Text>
			{snapshot.left_out?.length ? (
				<div>
					<Text size="sm">
						<strong>
							<Trans>Left out of this summary</Trans>
						</strong>
					</Text>
					<ul>
						{snapshot.left_out.map((point) => (
							<li key={point} dir="auto">
								{point}
							</li>
						))}
					</ul>
				</div>
			) : null}
		</>
	);
}

function TimeNote() {
	return (
		<Text size="xs" c="dimmed">
			<Trans>A recording clip may start before this card appeared.</Trans>
		</Text>
	);
}
function Discussion({ event, clock }: { event: FlowEvent; clock: Clock }) {
	const part = event.discussion;
	if (!part) return null;
	return (
		<details className={styles.discussion}>
			<summary>
				<Trans>What was said while this card was open</Trans>
			</summary>
			<Stack gap={4} mt="xs" className={styles.speech}>
				<Text size="xs" c="dimmed">
					{clock(event.at)} – {clock(part.until)}
				</Text>
				{part.approximate && <TimeNote />}
				<Text className={styles.words} dir="auto" size="sm">
					{part.text}
				</Text>
			</Stack>
		</details>
	);
}
function Speech({
	feedback,
	clock,
}: {
	feedback: NonNullable<Version["feedback"]>;
	clock: Clock;
}) {
	const rev = feedback.about_rev;
	return (
		<div className={styles.speech}>
			<Text size="sm">
				<strong>
					<Trans>Spoken feedback on version {rev}</Trans>
				</strong>
			</Text>
			<Text size="xs" c="dimmed">
				{clock(feedback.from)} – {clock(feedback.until)}
			</Text>
			{feedback.approximate && <TimeNote />}
			<Text className={styles.words} dir="auto" size="sm">
				{feedback.text || t`No transcript for this part of the recording.`}
			</Text>
		</div>
	);
}
function Timestamp({ at, clock }: { at: string; clock: Clock }) {
	return (
		<time
			className={styles.time}
			dateTime={at}
			title={new Date(at).toLocaleString()}
		>
			{clock(at)}
		</time>
	);
}
function TimelineRow({
	event,
	item,
	clock,
}: {
	event: FlowEvent;
	item: Outcome | undefined;
	clock: Clock;
}) {
	if (event.type === "format_feedback")
		return (
			<Text size="sm">
				<strong>
					<Trans>Abridged transcript</Trans>
				</strong>{" "}
				·{" "}
				{event.rating === null
					? t`Rating removed`
					: event.rating === "up"
						? t`Liked the format`
						: t`Didn’t like the format`}
			</Text>
		);
	if (event.type === "verify_started")
		return (
			<Text>
				<strong>
					<Trans>Verification started</Trans>
				</strong>
			</Text>
		);
	if (event.type === "explore")
		return (
			<Stack gap={4}>
				<Group gap="sm">
					<Text size="sm">
						<strong>
							{event.source === "host" ? t`Host question` : t`AI question`}
						</strong>
					</Text>
					{event.rating && (
						<Text size="xs" c="dimmed">
							{event.rating === "good" ? t`Rated helpful` : t`Rated unhelpful`}
						</Text>
					)}
				</Group>
				<Text dir="auto" className={styles.words}>
					{event.text || t`Question no longer available`}
				</Text>
				<Discussion event={event} clock={clock} />
			</Stack>
		);
	const { rev } = event;
	const version = item?.versions.find((v) => v.rev === rev);
	const snapshot =
		version?.snapshot ??
		(item?.current?.rev === rev ? item.current.snapshot : undefined);
	const name = item ? label(item, snapshot) : t`Outcome`;
	const title = (
		<>
			<strong>{name}</strong> · {actionName(event, version)} ·{" "}
			{t`Version ${rev}`}
		</>
	);
	if (!snapshot) return <Text size="sm">{title}</Text>;
	return (
		<details className={styles.entry}>
			<summary>
				<span>{title}</span>
				<span className={styles.preview} dir="auto">
					{excerpt(snapshot)}
				</span>
			</summary>
			<Stack gap="sm" mt="xs">
				{event.type === "version" && version?.feedback && (
					<Speech feedback={version.feedback} clock={clock} />
				)}
				<Wording snapshot={snapshot} />
				<Discussion event={event} clock={clock} />
			</Stack>
		</details>
	);
}
function OutcomeRow({
	outcome,
	events,
	clock,
}: {
	outcome: Outcome;
	events: ItemEvent[];
	clock: Clock;
}) {
	const latest = outcome.versions.at(-1) ?? outcome.current;
	const snapshot = latest?.snapshot;
	const count = outcome.versions.length;
	const rev = latest?.rev;
	return (
		<details className={styles.entry}>
			<summary>
				<span>
					<strong>{label(outcome, snapshot)}</strong> ·{" "}
					{statusLabel(outcome.status)}
					{rev !== undefined ? ` · ${t`Version ${rev}`}` : ""}
				</span>
				{snapshot && (
					<span className={styles.preview} dir="auto">
						{excerpt(snapshot)}
					</span>
				)}
			</summary>
			<Stack gap="lg" mt="sm">
				{outcome.versions.map((v) => {
					const rev = v.rev;
					const speech = outcome.versions.find(
						(next) => next.feedback?.about_rev === rev,
					)?.feedback;
					return (
						<Stack gap="xs" key={v.rev} className={styles.version}>
							<Group gap="xs">
								<Text size="sm">
									<strong>
										<Trans>Version {rev}</Trans>
									</strong>
								</Text>
								{"kind" in v.snapshot && (
									<Text size="sm">{kindLabel(v.snapshot.kind)}</Text>
								)}
								<Text size="sm">{sourceName(v.source)}</Text>
								<Timestamp at={v.at} clock={clock} />
							</Group>
							<Wording snapshot={v.snapshot} />
							{events
								.filter((e) => e.rev === rev)
								.map((e, i) => (
									<div key={`${e.at}/${e.type}/${i}`}>
										<Group gap="xs">
											<Timestamp at={e.at} clock={clock} />
											<Text size="sm">{actionName(e)}</Text>
										</Group>
										{e.discussion?.text !== speech?.text && (
											<Discussion event={e} clock={clock} />
										)}
									</div>
								))}
							{speech && <Speech feedback={speech} clock={clock} />}
						</Stack>
					);
				})}
				{!count && snapshot && <Wording snapshot={snapshot} />}
			</Stack>
		</details>
	);
}
type Props = Pick<ConversationFlow, "events" | "outcomes">;
export function ConversationActivity({ events, outcomes }: Props) {
	const [selected, setMode] = useState("all");
	const [limit, setLimit] = useState(pageSize);
	const { language } = useLanguage();
	const format = new Intl.DateTimeFormat(language, { timeStyle: "medium" });
	const clock = (at: string) => format.format(new Date(at));
	const questions = events.filter((e) => e.type === "explore");
	const items = new Map(outcomes.map((o) => [o.id, o]));
	const actions = new Map<string, ItemEvent[]>();
	for (const e of events)
		if ("item_id" in e && e.type !== "version") {
			const list = actions.get(e.item_id) ?? [];
			list.push(e);
			actions.set(e.item_id, list);
		}
	const mode =
		!events.length && outcomes.length
			? "outcomes"
			: (selected === "questions" && !questions.length) ||
					(selected === "outcomes" && !outcomes.length)
				? "all"
				: selected;
	const entries = mode === "questions" ? questions : events;
	const reviewed = outcomes.filter((o) => o.status !== null);
	const approved = reviewed.filter((o) => o.status === "approved").length;
	const total = reviewed.length;
	const count = mode === "outcomes" ? outcomes.length : entries.length;
	const empty = !events.length && !outcomes.length;
	return (
		<Stack gap="md" className="ph-no-capture">
			<Group justify="space-between" gap="sm">
				<Title order={4}>
					<Trans>Conversation activity</Trans>
				</Title>
				{!!events.length && !!(questions.length || outcomes.length) && (
					<SegmentedControl
						size="sm"
						className={styles.filter}
						value={mode}
						onChange={(v) => {
							setMode(v);
							setLimit(pageSize);
						}}
						data={[
							{ label: t`Timeline`, value: "all" },
							...(questions.length
								? [{ label: t`Questions`, value: "questions" }]
								: []),
							...(outcomes.length
								? [{ label: t`Outcomes`, value: "outcomes" }]
								: []),
						]}
					/>
				)}
			</Group>
			{empty ? (
				<Text c="dimmed" size="sm">
					<Trans>No Explore or Verify activity was recorded.</Trans>
				</Text>
			) : (
				<>
					{total > 0 && (
						<Text size="sm">
							<strong>
								<Trans>
									Approved outcomes · {approved} of {total}
								</Trans>
							</strong>
						</Text>
					)}
					<Text c="dimmed" size="sm">
						<Trans>
							Open an item to see its wording and feedback. Older recordings may
							have gaps.
						</Trans>
					</Text>
					{mode === "outcomes" ? (
						<div className={styles.outcomes}>
							{outcomes.slice(0, limit).map((o) => (
								<OutcomeRow
									key={o.id}
									outcome={o}
									events={actions.get(o.id) ?? []}
									clock={clock}
								/>
							))}
						</div>
					) : (
						<ol className={styles.timeline} key={mode}>
							{entries.slice(0, limit).map((event, i) => (
								<li
									key={`${event.at}/${event.type}/${i}`}
									data-event={event.type}
								>
									<Timestamp at={event.at} clock={clock} />
									<div>
										<TimelineRow
											event={event}
											clock={clock}
											item={
												"item_id" in event
													? items.get(event.item_id)
													: undefined
											}
										/>
									</div>
								</li>
							))}
						</ol>
					)}
					{count > limit && (
						<Button onClick={() => setLimit((n) => n + pageSize)}>
							<Trans>Show more</Trans> ({count - limit})
						</Button>
					)}
				</>
			)}
		</Stack>
	);
}
