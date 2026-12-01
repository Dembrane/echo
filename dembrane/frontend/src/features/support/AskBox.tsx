import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	SegmentedControl,
	Select,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { WarningCircleIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { ImageDraftList, ImageDropArea } from "@/components/common/ImageDrafts";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useLanguage } from "@/hooks/useLanguage";
import { useWorkspace } from "@/hooks/useWorkspace";
import { recentError } from "@/lib/errors/recent";
import { stripLanguagePrefix } from "@/lib/language";
import { canRaiseSupport } from "@/lib/roles";
import { AboutPicker } from "./AboutPicker";
import {
	type CustomerTicket,
	type OpenPlace,
	sentBefore,
	useRaiseTicket,
} from "./api";
import { clientContext } from "./client";
import { useDraft } from "./draft";
import {
	categoryLabel,
	TOPIC_ORDER,
	TOPICS,
	thingLabel,
	workspaceOption,
} from "./labels";
import { type Compose, pageUrl } from "./origin";
import { DraftFields, LostImages, SentBefore } from "./parts";
import { listOf, SentAlong } from "./SentAlong";
import classes from "./support.module.css";
import { useRecentThings, useTrail } from "./trail";

// About set to nothing specific; unset ("") follows the newest thing visited.
const NOTHING = "none";

/** The top of Support: a new ticket, written in place. Remount it (a new key) to start over. */
export function AskBox({
	draft = null,
	onSent,
}: {
	/** From an error's Contact support: fills what is still empty, then brings the box into view. */
	draft?: Compose | null;
	onSent: (ticket: CustomerTicket) => void;
}) {
	const { workspaceId, workspaces, isLoading, isError, refetch } =
		useWorkspace();
	// Not knowing the workspaces is never the same as having none.
	const unknownPlaces = isError && workspaces.length === 0;
	const { state } = useLocation();
	const { language } = useLanguage();
	const places = workspaces.filter((w) => canRaiseSupport(w.role));
	const ask = useDraft("ask", {
		about: "",
		body: "",
		subject: "",
		topic: "",
		workspace: "",
	});
	// Words typed while it went stay for the next ticket; only what was sent goes.
	const raise = useRaiseTicket((v) => {
		if (ask.sent({ body: v.body, subject: v.subject }, v.files)) ask.clear();
	});
	const { body, subject } = ask.fields;
	const topic = TOPIC_ORDER.find((k) => k === ask.fields.topic) ?? null;
	const picked = places.find((w) => w.id === ask.fields.workspace)?.id;
	const where =
		picked ??
		(places.find((w) => w.id === workspaceId) ?? places[0])?.id ??
		null;
	// An error's draft fills only what is still empty, never what the person wrote.
	// biome-ignore lint/correctness/useExhaustiveDependencies: follows each new error draft alone
	useLayoutEffect(() => {
		if (!draft) return;
		ask.set((f) => ({
			subject: f.subject.trim() ? f.subject : (draft.subject ?? f.subject),
			topic: f.topic || draft.topic || "",
		}));
	}, [draft]);
	const images = ask.images;
	const trail = useTrail();
	const things = useRecentThings(trail);
	const from = pageUrl(state);
	const fromThing =
		from &&
		things.find((x) => x.path === stripLanguagePrefix(new URL(from).pathname));
	const aboutPick = ask.fields.about;
	const about: OpenPlace | null = !aboutPick
		? (things[0] ?? null)
		: (things.find((x) => x.path === aboutPick) ?? null);
	// Send stays pressable; pressing it early names what is still needed.
	const [tried, setTried] = useState(false);
	const missing = tried
		? [
				!subject.trim() && t`a subject`,
				!body.trim() && t`a few details`,
				!topic && t`what it is`,
			].filter((x): x is string => !!x)
		: [];
	const box = useRef<HTMLElement>(null);
	const subjectField = useRef<HTMLInputElement>(null);
	const details = useRef<HTMLTextAreaElement>(null);
	const kind = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!draft) return;
		box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
		details.current?.focus({ preventScroll: true });
	}, [draft]);

	const send = () => {
		setTried(true);
		const firstMissing = !subject.trim()
			? subjectField.current
			: !body.trim()
				? details.current
				: !topic
					? kind.current?.querySelector("input")
					: null;
		if (firstMissing) {
			firstMissing.focus();
			return;
		}
		if (isLoading || !topic) return;
		raise.mutate(
			{
				about_path: about?.path ?? null,
				about_picked: !!about && !!aboutPick,
				body,
				client: clientContext(language, draft?.error_code),
				files: images.files,
				id: ask.id,
				kind: TOPICS[topic].kind,
				page_url: from,
				subject,
				suggested_category: topic,
				trail,
				workspace_id: where,
			},
			{
				onError: (e) => {
					if (sentBefore(e)) ask.renew();
				},
				onSuccess: onSent,
			},
		);
	};

	return (
		<section ref={box} aria-label={t`New ticket`} className={classes.ask}>
			<DraftFields ready={ask.ready}>
				<TextInput
					ref={subjectField}
					label={t`Subject`}
					placeholder={t`What do you need help with?`}
					size="md"
					value={subject}
					onChange={(e) => ask.set({ subject: e.currentTarget.value })}
					maxLength={255}
					classNames={{ input: classes.askInput, label: classes.askLabel }}
				/>
				{/* Details beside what it is and where; stacked when the page is narrow. */}
				<div className={classes.askGrid}>
					<Textarea
						ref={details}
						label={t`Details`}
						placeholder={t`Tell us more. What did you expect, what happened?`}
						classNames={{ input: classes.askInput, label: classes.askLabel }}
						value={body}
						onChange={(e) => ask.set({ body: e.currentTarget.value })}
						onPaste={images.onPaste}
						autosize
						minRows={5}
						maxRows={14}
						maxLength={8000}
					/>
					<div className={classes.askSide}>
						<div className={classes.askField}>
							<Text size="xs" c="dimmed" id="support-ask-kind">
								<Trans>What is it?</Trans>
							</Text>
							{/* One radio group: a single Tab stop, arrow keys move the choice. */}
							<SegmentedControl
								ref={kind}
								aria-labelledby="support-ask-kind"
								data={TOPIC_ORDER.map((k) => ({
									label: categoryLabel(k),
									value: k,
								}))}
								value={topic ?? ""}
								onChange={(v) => ask.set({ topic: v })}
								radius={0}
								size="xs"
								fullWidth
								className={classes.askKind}
								data-unset={topic === null || undefined}
							/>
						</div>
						{places.length > 0 && (
							<div className={classes.askField}>
								<Text size="xs" c="dimmed" id="support-ask-where">
									<Trans>Workspace</Trans>
								</Text>
								<Select
									aria-labelledby="support-ask-where"
									data={places.map(workspaceOption)}
									value={where}
									onChange={(v) => ask.set({ workspace: v ?? "" })}
									allowDeselect={false}
									classNames={{
										input: `${classes.askInput} ${where ? classes.askPicked : ""}`,
									}}
								/>
							</div>
						)}
					</div>
				</div>
				<ImageDraftList drafts={images} />
				<LostImages count={ask.lostImages} />
				{/* Images: the whole area picks or takes dropped images. */}
				<ImageDropArea drafts={images} className={classes.askImages} />
				<AboutPicker
					things={things}
					chosen={about}
					onChoose={(path) => ask.set({ about: path ?? NOTHING })}
				/>
			</DraftFields>
			{unknownPlaces && (
				<Alert color="red" icon={<WarningCircleIcon size={20} />}>
					<Group gap="sm" wrap="wrap">
						<Text size="sm">
							<Trans>
								We could not load your workspaces, so this ticket would go
								without one.
							</Trans>
						</Text>
						<Button size="xs" onClick={refetch}>
							<Trans>Try again</Trans>
						</Button>
					</Group>
				</Alert>
			)}
			{raise.error &&
				(sentBefore(raise.error) ? (
					<SentBefore>
						<Trans>
							We got your earlier version of this ticket. Send again to send
							this version as a new ticket.
						</Trans>
					</SentBefore>
				) : (
					<ErrorNotice error={raise.error} onRetry={send} inSupport />
				))}
			{missing.length > 0 && (
				<Text
					size="xs"
					c="var(--app-danger)"
					role="alert"
					data-testid="support-ask-missing"
				>
					{t`To send, add ${listOf(missing, language)}.`}
				</Text>
			)}
			<div className={classes.askSend}>
				<Button
					variant="filled"
					onClick={send}
					loading={raise.isPending || isLoading}
					data-testid="support-ask-send"
				>
					<Trans>Send</Trans>
				</Button>
				{!isLoading && (
					<Text size="xs" c="dimmed" className={classes.askWho}>
						{where ? (
							<Trans>You, your admins and dembrane can see this ticket.</Trans>
						) : (
							<Trans>You and dembrane can see this ticket.</Trans>
						)}
					</Text>
				)}
				<SentAlong
					about={about && thingLabel(about)}
					page={
						fromThing
							? t`the page you came from (${thingLabel(fromThing)})`
							: from && t`the address of the page you came from`
					}
					pages={!!trail?.pages.length}
					lastError={!!(draft?.error_code || recentError())}
				/>
			</div>
		</section>
	);
}
