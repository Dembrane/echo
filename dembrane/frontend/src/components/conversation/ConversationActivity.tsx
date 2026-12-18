import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	NativeSelect,
	SegmentedControl,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { ChatTextIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useLanguage } from "@/hooks/useLanguage";
import { kindLabel } from "@/lib/receiptKind";
import styles from "./ConversationFlow.module.css";
import {
	type Clock,
	SpokenText,
	TimeNote,
	Timestamp,
	Turn,
} from "./ConversationTurn";
import type {
	ConversationFlow,
	FlowEvent,
	Outcome,
	Snapshot,
	Version,
} from "./flow";
import { feedbackLabel as questionFeedbackLabel } from "./QuestionFeedback";
import {
	type ItemEvent,
	isSpokenFeedback,
	type Review,
	type TimelineEntry,
	timelineEntries,
	versionOf,
} from "./timeline";

const pageSize = 20;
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
			return outcome.label || t`Who took part`;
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
						<span>
							<Trans>Left out of this summary</Trans>
						</span>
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
const feedbackLabel = (rev: number) => t`Spoken feedback on version ${rev}`;
function Speech({
	feedback,
	clock,
}: {
	feedback: NonNullable<Version["feedback"]>;
	clock: Clock;
}) {
	return (
		<div className={styles.speech}>
			<Text size="sm">
				<span>{feedbackLabel(feedback.about_rev)}</span>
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
function Question({
	event,
	clock,
}: {
	event: Extract<FlowEvent, { type: "explore" }>;
	clock: Clock;
}) {
	return (
		<>
			<Turn
				speaker={event.source === "host" ? "host" : "dembrane"}
				at={event.at}
				clock={clock}
				detail={
					event.rating &&
					(event.rating === "good" ? t`Rated helpful` : t`Rated unhelpful`)
				}
			>
				<Text dir="auto" className={styles.words}>
					{event.text || t`Question no longer available`}
				</Text>
			</Turn>
			{!!event.feedback?.length && (
				<div className={styles.questionFeedback} data-event="question-feedback">
					<ChatTextIcon size={17} aria-hidden />
					<Text size="sm">
						<Trans>Question feedback</Trans> ·{" "}
						{event.feedback.map(questionFeedbackLabel).join(" · ")}
					</Text>
				</div>
			)}
			{event.discussion && (
				<Turn
					speaker="discussion"
					at={event.at}
					until={event.discussion.until}
					clock={clock}
				>
					<SpokenText {...event.discussion} />
				</Turn>
			)}
		</>
	);
}

function CardDetails({
	event,
	item,
	clock,
}: {
	event: ItemEvent;
	item?: Outcome;
	clock: Clock;
}) {
	const version = versionOf(item, event);
	const snapshot =
		version?.snapshot ??
		(item?.current?.rev === event.rev ? item.current.snapshot : undefined);
	const name = item ? label(item, snapshot) : t`Outcome`;
	const rev = event.rev;
	const heading = (
		<>
			<span>{name}</span> · {actionName(event, version)} · {t`Version ${rev}`}
		</>
	);
	if (!snapshot)
		return (
			<div>
				{heading} <Timestamp clock={clock} at={event.at} />
			</div>
		);
	return (
		<details className={styles.entry}>
			<summary>
				<span>
					{heading} <Timestamp clock={clock} at={event.at} />
				</span>
				<span className={styles.preview} dir="auto">
					{excerpt(snapshot)}
				</span>
			</summary>
			<Wording snapshot={snapshot} />
		</details>
	);
}

function ReviewTurn({
	row,
	item,
	clock,
}: {
	row: Review;
	item?: Outcome;
	clock: Clock;
}) {
	const { first, shown, response } = row;
	const { rev } = first;
	const version = versionOf(item, first);
	const snapshot =
		version?.snapshot ??
		(item?.current?.rev === rev ? item.current.snapshot : undefined);
	const kind = item ? label(item, snapshot) : t`Outcome`;
	const seen = shown ?? (first.type === "shown" ? first : undefined);
	const feedback = first.type === "version" ? version?.feedback : undefined;
	const nextSpeech = item?.versions.find(
		(v) => v.feedback?.about_rev === rev,
	)?.feedback;
	const discussion =
		seen && !isSpokenFeedback(seen, nextSpeech) ? seen.discussion : undefined;

	// A decision may survive without a matching visit. Keep that action as
	// recorded, without inventing a prompt or marking an earlier draft as seen.
	if (first.type === "decision" || first.type === "skipped") {
		return (
			<Turn
				speaker="group"
				at={first.at}
				clock={clock}
				detail={actionName(first)}
				approved={first.type === "decision" && first.status === "approved"}
			>
				<Text size="sm">
					<span>{kind}</span> · {t`Version ${rev}`}
				</Text>
				{snapshot && <Wording snapshot={snapshot} />}
			</Turn>
		);
	}
	return (
		<>
			{feedback && (
				<Turn
					speaker="group"
					detail={feedbackLabel(feedback.about_rev)}
					at={feedback.from}
					until={feedback.until}
					clock={clock}
				>
					{feedback.text ? (
						<SpokenText
							text={feedback.text}
							approximate={feedback.approximate}
						/>
					) : (
						<Text size="sm">
							<Trans>No transcript for this part of the recording.</Trans>
						</Text>
					)}
				</Turn>
			)}
			<Turn
				speaker={
					!version
						? "record"
						: version.source === "manual_edit"
							? "group"
							: "dembrane"
				}
				at={first.at}
				clock={clock}
				detail={
					first.type === "shown"
						? t`Shown for review`
						: actionName(first, version)
				}
			>
				<Text size="sm" className={styles.cardLabel}>
					<span>{kind}</span> · {t`Version ${rev}`}
				</Text>
				{snapshot && <Wording snapshot={snapshot} />}
				{shown && (
					<Text size="xs" c="dimmed">
						<Trans>Viewed</Trans> <Timestamp at={shown.at} clock={clock} />
					</Text>
				)}
			</Turn>
			{discussion && seen && (
				<Turn
					speaker="discussion"
					at={seen.at}
					until={discussion.until}
					clock={clock}
				>
					<SpokenText {...discussion} />
				</Turn>
			)}
			{response && (
				<Turn
					speaker="group"
					at={response.at}
					clock={clock}
					detail={actionName(response)}
					approved={
						response.type === "decision" && response.status === "approved"
					}
				/>
			)}
		</>
	);
}

function TimelineRow({
	row,
	items,
	clock,
}: {
	row: TimelineEntry;
	items: Map<string, Outcome>;
	clock: Clock;
}) {
	switch (row.type) {
		case "explore":
			return <Question event={row} clock={clock} />;
		case "verify_started":
			return (
				<div className={styles.phase}>
					<span>
						<Trans>Verification started</Trans>
					</span>
					<Timestamp at={row.at} clock={clock} />
				</div>
			);
		case "format_feedback":
			return (
				<Turn
					speaker="group"
					at={row.at}
					clock={clock}
					detail={
						<>
							<Trans>Abridged transcript</Trans> ·{" "}
							{row.rating === null
								? t`Rating removed`
								: row.rating === "up"
									? t`Liked the format`
									: t`Didn’t like the format`}
						</>
					}
				/>
			);
		case "drafts":
			return (
				<details className={styles.drafts}>
					<summary>
						<Trans>Drafts prepared by dembrane</Trans> ({row.drafts.length})
					</summary>
					{row.drafts.map((event) => (
						<CardDetails
							key={`${event.item_id}/${event.rev}`}
							item={items.get(event.item_id)}
							event={event}
							clock={clock}
						/>
					))}
				</details>
			);
		case "review":
			return (
				<ReviewTurn
					row={row}
					item={items.get(row.first.item_id)}
					clock={clock}
				/>
			);
	}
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
					<span>{label(outcome, snapshot)}</span> ·{" "}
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
									<span>
										<Trans>Version {rev}</Trans>
									</span>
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
										{!isSpokenFeedback(e, speech) && (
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
	const withFeedback = questions.filter((e) => e.feedback?.length);
	const mode =
		!events.length && outcomes.length
			? "outcomes"
			: (selected === "feedback" && !withFeedback.length) ||
					(selected === "questions" && !questions.length) ||
					(selected === "outcomes" && !outcomes.length)
				? "all"
				: selected;
	const entries =
		mode === "feedback"
			? withFeedback
			: mode === "questions"
				? questions
				: mode === "outcomes"
					? []
					: timelineEntries(events, items);
	const options = [
		{ label: t`Timeline`, value: "all" },
		...(questions.length ? [{ label: t`Questions`, value: "questions" }] : []),
		...(withFeedback.length
			? [{ label: t`Question feedback`, value: "feedback" }]
			: []),
		...(outcomes.length ? [{ label: t`Outcomes`, value: "outcomes" }] : []),
	];
	const chooseMode = (value: string) => {
		setMode(value);
		setLimit(pageSize);
	};
	const reviewed = outcomes.filter((o) => o.status !== null);
	const approved = reviewed.filter((o) => o.status === "approved").length;
	const total = reviewed.length;
	const count = mode === "outcomes" ? outcomes.length : entries.length;
	const empty = !events.length && !outcomes.length;
	return (
		<Stack gap="md" className={`ph-no-capture ${styles.activity}`}>
			<Group justify="space-between" gap="sm">
				<Title order={4}>
					<Trans>Conversation activity</Trans>
				</Title>
				{!!events.length && !!(questions.length || outcomes.length) && (
					<>
						<SegmentedControl
							size="sm"
							className={styles.filter}
							value={mode}
							onChange={chooseMode}
							data={options}
						/>
						<NativeSelect
							className={styles.mobileFilter}
							aria-label={t`Conversation activity`}
							value={mode}
							onChange={(e) => chooseMode(e.currentTarget.value)}
							data={options}
						/>
					</>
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
							<span>
								<Trans>
									Approved outcomes · {approved} of {total}
								</Trans>
							</span>
						</Text>
					)}
					{mode === "outcomes" && (
						<Text c="dimmed" size="sm">
							<Trans>
								Open an item to see its wording and feedback. Older recordings
								may have gaps.
							</Trans>
						</Text>
					)}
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
							{entries.slice(0, limit).map((row, i) => {
								const start =
									row.type === "review"
										? row.first
										: row.type === "drafts"
											? row.drafts[0]
											: row;
								return (
									<li
										key={`${start.at}/${row.type}/${i}`}
										data-event={row.type}
									>
										<TimelineRow row={row} items={items} clock={clock} />
									</li>
								);
							})}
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
