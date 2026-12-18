import { plural, t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Box,
	Button,
	Group,
	NativeSelect,
	NumberInput,
	Stack,
	Switch,
	Text,
	Textarea,
	TextInput,
	UnstyledButton,
} from "@mantine/core";
import {
	CaretDownIcon,
	CaretRightIcon,
	SparkleIcon,
} from "@phosphor-icons/react";
import { format } from "date-fns";
import { type ReactNode, useEffect, useId, useState } from "react";
import { InfoTip } from "@/components/common/InfoTip";
import {
	type ExploreBehavior,
	type ExploreSettings,
	MAX_EXPLORE_ROUNDS,
} from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import classes from "./ExploreCardSettings.module.css";
import { asCustom, promptOf, promptSuggestions } from "./explorePrompts";

interface ExploreCardSettingsProps {
	cardNumber: number;
	value: ExploreSettings;
	onChange: (value: ExploreSettings, round?: number) => void;
	readOnly: boolean;
	last: boolean;
	verify: boolean;
	defaultOpen?: boolean;
	onSelect?: (round?: number) => void;
	tryAction?:
		| ReactNode
		| ((settings: ExploreBehavior, round: number) => ReactNode);
	actions?: ReactNode;
	children?: ReactNode;
}
const localTime = (date: Date) => format(date, "yyyy-MM-dd'T'HH:mm");
const countLabel = (n: number) =>
	plural(n, { one: "# card", other: "# cards" });
export function ExploreCardSettings({
	cardNumber,
	value,
	onChange,
	readOnly,
	defaultOpen = false,
	onSelect,
	tryAction,
	actions,
}: ExploreCardSettingsProps) {
	const { i18n } = useLingui();
	const id = useId();
	const [open, setOpen] = useState(defaultOpen);
	const [selected, setSelected] = useState(0);
	const [now, setNow] = useState(Date.now);
	const [minutesDraft, setMinutesDraft] = useState<number | string | null>(
		null,
	);
	const [draft, setDraft] = useState<string | null>(null);
	const deadline = value.endsAt ? new Date(value.endsAt) : null;
	const expiry = deadline?.getTime();
	const expired = expiry !== undefined && expiry <= now;
	const relative = value.duration;
	const timed = draft !== null || deadline !== null || !!relative;
	const until = draft !== null || !!deadline;
	const [undo, setUndo] = useState<{
		round: number;
		value: ExploreBehavior;
	} | null>(null);
	const suggestions = promptSuggestions();
	const when = deadline?.toLocaleString(i18n.locale, {
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
		month: "short",
	});
	const count = relative
		? plural(relative.minutes, { one: "For # minute", other: "For # minutes" })
		: when
			? expired
				? t`Ended ${when}`
				: t`Until ${when}`
			: countLabel(value.rounds);
	useEffect(() => {
		if (expiry === undefined || expiry <= now) return;
		const timer = window.setTimeout(
			() => setNow(Date.now()),
			Math.min(expiry - Date.now(), 86_400_000),
		);
		return () => window.clearTimeout(timer);
	}, [expiry, now]);
	const choose = (number: number) => {
		setSelected(number);
		if (round !== number) setUndo(null);
		onSelect?.(number);
	};
	const round = !timed && selected <= value.rounds ? selected : 0;
	const customized = round ? value.overrides?.[round] : undefined;
	const raw: ExploreBehavior = {
		crossPollination: value.crossPollination,
		mode: value.mode,
		prompt: value.prompt,
		...customized,
	};
	const behavior = asCustom(raw);
	const change = (patch: Partial<ExploreSettings>, at = round) => {
		if (!readOnly) onChange({ ...value, ...patch }, at);
	};
	const setOverride = (patch: Partial<ExploreBehavior>) => {
		const overrides = { ...value.overrides };
		if (Object.keys(patch).length) overrides[round] = patch;
		else delete overrides[round];
		change({
			overrides: Object.keys(overrides).length ? overrides : undefined,
		});
	};
	const edit = (patch: Partial<ExploreBehavior>) => {
		if (!round) return change(patch);
		const overrides = { ...customized, ...patch };
		if (overrides.crossPollination === value.crossPollination)
			delete overrides.crossPollination;
		if (overrides.mode === "custom" && overrides.prompt === promptOf(value)) {
			delete overrides.mode;
			delete overrides.prompt;
		}
		setOverride(overrides);
	};
	const editTime = (input: string) => {
		const date = new Date(input);
		if (date.getTime() > Date.now() && localTime(date) === input) {
			setDraft(null);
			change({ duration: undefined, endsAt: date.toISOString() }, 0);
		} else setDraft(input);
	};
	const hasCustom =
		!timed &&
		Object.keys(value.overrides ?? {}).some(
			(key) => Number(key) <= value.rounds,
		);
	const tabs = !timed && value.rounds > 1;
	const activeSuggestion = suggestions.find(
		(s) => s.prompt === behavior.prompt,
	);
	const title = suggestions.find((s) => s.prompt === promptOf(value))?.label;
	const applyPrompt = (prompt: string) => edit({ mode: "custom", prompt });
	const tabIds = Array.from({ length: value.rounds + 1 }, (_, n) => n);
	const Caret = open ? CaretDownIcon : CaretRightIcon;
	const generate = Array.from({ length: MAX_EXPLORE_ROUNDS }, (_, i) => ({
		label: countLabel(i + 1),
		value: String(i + 1),
	}));
	return (
		<Box
			className={classes.module}
			data-open={open || undefined}
			{...testId(`portal-editor-explore-settings-${cardNumber}`)}
		>
			<Group gap={4} wrap="nowrap" pr={6}>
				<UnstyledButton
					type="button"
					className={classes.summary}
					aria-controls={id}
					aria-expanded={open}
					onClick={() => {
						if (!open) onSelect?.(round);
						setOpen(!open);
					}}
					{...testId(`portal-editor-explore-toggle-${cardNumber}`)}
				>
					<Caret size={14} aria-hidden />
					<SparkleIcon size={18} weight="duotone" aria-hidden />
					<Text component="span" fw={600} size="sm">
						Explore
					</Text>
					{!open && (
						<Text
							component="span"
							size="sm"
							c={expired ? "orange" : "dimmed"}
							className={classes.details}
						>
							{count}
							{hasCustom ? (
								<>
									{" "}
									· <Trans>Mixed settings</Trans>
								</>
							) : title ? (
								<> · {title}</>
							) : null}
						</Text>
					)}
				</UnstyledButton>
				{actions}
			</Group>
			<section
				hidden={!open}
				id={id}
				aria-label={t`Explore settings`}
				onFocus={(event) => {
					if (!event.currentTarget.contains(event.relatedTarget as Node | null))
						onSelect?.(round);
				}}
			>
				{open && (
					<div className={classes.content}>
						<div className={classes.controls}>
							<Group gap={8} wrap="nowrap">
								<Text component="label" htmlFor={`${id}-count`} size="sm">
									<Trans>Generate</Trans>
								</Text>
								<NativeSelect
									id={`${id}-count`}
									size="md"
									disabled={readOnly}
									value={
										until
											? "time"
											: relative
												? "duration"
												: String(value.rounds)
									}
									data={[
										...generate,
										{ label: t`For…`, value: "duration" },
										{ label: t`Until…`, value: "time" },
									]}
									onChange={(event) => {
										const option = event.currentTarget.value;
										choose(0);
										setMinutesDraft(null);
										setDraft(option === "time" ? "" : null);
										if (option === "duration")
											change(
												{
													duration: {
														from: relative?.from ?? "open",
														minutes: relative?.minutes ?? 5,
													},
													endsAt: null,
												},
												0,
											);
										else if (option !== "time")
											change(
												{
													duration: undefined,
													endsAt: null,
													rounds: Number(option),
												},
												0,
											);
									}}
									{...testId("portal-editor-rounds")}
								/>
							</Group>
							{until ? (
								<TextInput
									type="datetime-local"
									size="md"
									aria-label={t`End date and time`}
									min={localTime(new Date(now + 60_000))}
									readOnly={readOnly}
									value={draft ?? (deadline ? localTime(deadline) : "")}
									onChange={(event) => editTime(event.currentTarget.value)}
									{...testId("portal-editor-ends-at")}
								/>
							) : relative ? (
								<Group gap={6} className={classes.duration}>
									<NumberInput
										size="md"
										w={76}
										min={1}
										max={1440}
										clampBehavior="strict"
										allowNegative={false}
										allowDecimal={false}
										readOnly={readOnly}
										aria-label={t`Minutes`}
										value={minutesDraft ?? relative.minutes}
										onBlur={() => setMinutesDraft(null)}
										onChange={(v) => {
											const floatValue = typeof v === "number" ? v : undefined;
											setMinutesDraft(v);
											if (
												floatValue &&
												floatValue <= 1440 &&
												floatValue !== relative.minutes
											)
												change(
													{ duration: { ...relative, minutes: floatValue } },
													0,
												);
										}}
										{...testId("portal-editor-minutes")}
									/>
									<Text size="sm">
										<Trans>min from</Trans>
									</Text>
									<NativeSelect
										size="md"
										aria-label={t`Start timer from`}
										value={relative.from}
										disabled={readOnly}
										data={[
											{ label: t`Opening this step`, value: "open" },
											{ label: t`Recording start`, value: "recording" },
										]}
										onChange={(event) =>
											change(
												{
													duration: {
														...relative,
														from:
															event.currentTarget.value === "open"
																? "open"
																: "recording",
													},
												},
												0,
											)
										}
										{...testId("portal-editor-timer-from")}
									/>
								</Group>
							) : null}
							{tabs && (
								<div
									role="tablist"
									aria-label={t`Settings for generated cards`}
									className={classes.tabs}
								>
									{tabIds.map((n) => (
										<UnstyledButton
											key={n}
											role="tab"
											type="button"
											className={classes.target}
											id={`${id}-tab-${n}`}
											aria-selected={round === n}
											tabIndex={round === n ? 0 : -1}
											aria-controls={`${id}-panel`}
											data-changed={!!value.overrides?.[n] || undefined}
											aria-label={n ? t`Edit card ${n}` : t`Default`}
											onClick={() => choose(n)}
											onKeyDown={(event) => {
												const next =
													event.key === "ArrowRight"
														? (n + 1) % tabIds.length
														: event.key === "ArrowLeft"
															? (n + tabIds.length - 1) % tabIds.length
															: event.key === "Home"
																? 0
																: event.key === "End"
																	? value.rounds
																	: null;
												if (next === null) return;
												event.preventDefault();
												choose(next);
												document.getElementById(`${id}-tab-${next}`)?.focus();
											}}
											{...testId(`portal-editor-explore-target-${n}`)}
										>
											{n || t`Default`}
										</UnstyledButton>
									))}
								</div>
							)}
						</div>
						{until && (
							<Text
								size="xs"
								mb="xs"
								c={expired || draft ? "orange" : "dimmed"}
								role="status"
							>
								{expired
									? t`This end time has passed. Groups will skip Explore.`
									: draft !== null
										? when
											? t`Choose a future time. The saved end time is ${when}.`
											: t`Choose a future time. The previous setting still applies.`
										: t`Local time in ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}
							</Text>
						)}
						<Stack
							gap="xs"
							className={classes.panel}
							id={`${id}-panel`}
							role={tabs ? "tabpanel" : undefined}
							aria-labelledby={tabs ? `${id}-tab-${round}` : undefined}
						>
							<Group gap={6} justify="space-between">
								<Group gap={4}>
									<Text
										component="label"
										size="sm"
										fw={500}
										htmlFor={`${id}-prompt`}
									>
										<Trans>Prompt</Trans>
									</Text>
									<InfoTip label={t`How Explore asks questions`}>
										<Trans>
											Each card asks one short question in the group’s language.
											The prompt sets its focus.
										</Trans>
									</InfoTip>
								</Group>
								{undo && undo.round === round && !readOnly && (
									<Button
										size="compact-xs"
										variant="subtle"
										onClick={() => {
											edit({
												mode: undo.value.mode,
												prompt: undo.value.prompt,
											});
											setUndo(null);
										}}
									>
										<Trans>Undo suggestion</Trans>
									</Button>
								)}
								{!undo && customized && !readOnly && (
									<Button
										size="compact-xs"
										variant="subtle"
										onClick={() => setOverride({})}
									>
										<Trans>Use default</Trans>
									</Button>
								)}
							</Group>
							<Textarea
								radius={0}
								id={`${id}-prompt`}
								autosize
								minRows={2}
								maxRows={6}
								maxLength={20_000}
								placeholder={t`What should dembrane ask about?`}
								readOnly={readOnly}
								value={behavior.prompt}
								onChange={(event) => {
									setUndo(null);
									applyPrompt(event.currentTarget.value);
								}}
								{...testId("portal-editor-reply-prompt-textarea")}
							/>
							{!readOnly && (
								<Group
									gap={5}
									className={classes.suggestions}
									role="group"
									aria-label={t`Prompt suggestions`}
								>
									{suggestions.map((s) => (
										<UnstyledButton
											key={s.key}
											type="button"
											aria-pressed={activeSuggestion === s}
											className={classes.suggestion}
											onClick={() => {
												if (activeSuggestion === s) return;
												setUndo((prev) => prev ?? { round, value: raw });
												applyPrompt(s.prompt);
											}}
											{...testId(`portal-editor-suggest-${s.key}`)}
										>
											{s.label}
										</UnstyledButton>
									))}
								</Group>
							)}
							<Group gap="xs" justify="space-between" mt={3}>
								<Group gap={4} wrap="nowrap">
									<Switch
										label={t`Cross-pollination`}
										checked={behavior.crossPollination}
										disabled={readOnly}
										onChange={(event) =>
											edit({ crossPollination: event.currentTarget.checked })
										}
										{...testId("portal-editor-cross-pollination-switch")}
									/>
									<InfoTip label={t`About cross-pollination`}>
										<Trans>
											Draw on other groups’ conversations in this project.
										</Trans>
									</InfoTip>
								</Group>
								{!readOnly &&
									(typeof tryAction === "function"
										? tryAction(behavior, round)
										: tryAction)}
							</Group>
						</Stack>
					</div>
				)}
			</section>
		</Box>
	);
}
