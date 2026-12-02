import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Button,
	Group,
	SegmentedControl,
	Select,
	Text,
	Textarea,
	TextInput,
	UnstyledButton,
} from "@mantine/core";
import { CaretRightIcon, WarningCircleIcon } from "@phosphor-icons/react";
import {
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useLocation } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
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
import { SideCard } from "./cards";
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
import { type SentAlongParts, SentAlongList } from "./SentAlong";
import classes from "./support.module.css";
import { useRecentThings, useTrail } from "./trail";

// About set to nothing specific; unset ("") follows the newest thing visited.
const NOTHING = "none";

/** What goes with the ticket besides what was typed: one quiet line, the list behind it. */
function WhatWeSend(parts: SentAlongParts) {
	const [open, setOpen] = useState(false);
	return (
		<div>
			<UnstyledButton
				className={classes.disclosure}
				aria-expanded={open}
				onClick={() => setOpen((x) => !x)}
				data-testid="support-what-we-send"
			>
				<CaretRightIcon
					size={12}
					weight="bold"
					className={classes.disclosureMark}
					aria-hidden="true"
				/>
				<Trans>What we send</Trans>
			</UnstyledButton>
			{open && (
				<div style={{ paddingTop: 8 }}>
					<SentAlongList {...parts} />
				</div>
			)}
		</div>
	);
}

/** A new ticket: the form in a card, with what goes with it beside it. Remount it (a new key) to start over. */
export function AskBox({
	draft = null,
	cancelTo,
	aside,
	onSent,
}: {
	/** From an error's Contact support: fills what is still empty, then brings the form into view. */
	draft?: Compose | null;
	/** Where Cancel leads; without it the form has nothing to leave. */
	cancelTo?: string;
	/** More cards for the side column, under what we always say. */
	aside?: ReactNode;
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
	// Send stays pressable; pressing it early marks each field still needed.
	const [tried, setTried] = useState(false);
	const needKind = tried && !topic;
	const needSubject = tried && !subject.trim();
	const needBody = tried && !body.trim();
	const needWhere = tried && places.length > 0 && !where;
	const box = useRef<HTMLElement>(null);
	const subjectField = useRef<HTMLInputElement>(null);
	const details = useRef<HTMLTextAreaElement>(null);
	const kind = useRef<HTMLDivElement>(null);
	const place = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (!draft) return;
		box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
		details.current?.focus({ preventScroll: true });
	}, [draft]);

	const send = () => {
		setTried(true);
		// Each missing field says so; the first of them takes the cursor.
		const firstMissing = !topic
			? kind.current?.querySelector("input")
			: !subject.trim()
				? subjectField.current
				: !body.trim()
					? details.current
					: places.length > 0 && !where
						? place.current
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
		<div className={classes.split}>
			<section ref={box} aria-label={t`New ticket`} className={classes.askCard}>
				<DraftFields ready={ask.ready}>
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
							fullWidth
							className={classes.askKind}
							data-unset={topic === null || undefined}
							data-error={needKind || undefined}
						/>
						{needKind && (
							<Text size="xs" c="var(--app-danger)" role="alert">
								<Trans>Pick what it is</Trans>
							</Text>
						)}
					</div>
					<TextInput
						ref={subjectField}
						label={t`Subject`}
						placeholder={t`What do you need help with?`}
						size="md"
						value={subject}
						onChange={(e) => ask.set({ subject: e.currentTarget.value })}
						maxLength={255}
						classNames={{
							label: classes.askLabel,
							error: classes.askError,
							input: classes.askField,
						}}
						error={needSubject ? t`Add a subject` : undefined}
						errorProps={{ role: "alert" }}
					/>
					<Textarea
						ref={details}
						label={t`Details`}
						placeholder={t`Tell us more. What did you expect, what happened?`}
						classNames={{
							label: classes.askLabel,
							error: classes.askError,
							input: classes.askField,
						}}
						value={body}
						onChange={(e) => ask.set({ body: e.currentTarget.value })}
						onPaste={images.onPaste}
						autosize
						minRows={8}
						maxRows={16}
						maxLength={8000}
						error={needBody ? t`Add a few details` : undefined}
						errorProps={{ role: "alert" }}
					/>
					<div className={classes.askPair}>
						{places.length > 0 && (
							<div className={classes.askField}>
								<Text size="xs" c="dimmed" id="support-ask-where">
									<Trans>Workspace</Trans>
								</Text>
								<Select
									ref={place}
									aria-labelledby="support-ask-where"
									data={places.map(workspaceOption)}
									value={where}
									onChange={(v) => ask.set({ workspace: v ?? "" })}
									allowDeselect={false}
									error={needWhere ? t`Pick a workspace` : undefined}
									errorProps={{ role: "alert" }}
									classNames={{
										error: classes.askError,
										input: classes.askField,
									}}
								/>
							</div>
						)}
						<AboutPicker
							things={things}
							chosen={about}
							onChoose={(path) => ask.set({ about: path ?? NOTHING })}
						/>
					</div>
					<ImageDraftList drafts={images} />
					<LostImages count={ask.lostImages} />
					{/* Images: the whole area picks or takes dropped images. */}
					<ImageDropArea drafts={images} className={classes.askImages} />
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
				<div className={classes.askSend}>
					{cancelTo && (
						<Anchor
							component={I18nLink}
							to={cancelTo}
							size="sm"
							c="var(--app-text)"
						>
							<Trans>Cancel</Trans>
						</Anchor>
					)}
					<Button
						variant="filled"
						onClick={send}
						loading={raise.isPending || isLoading}
						data-testid="support-ask-send"
					>
						<Trans>Send</Trans>
					</Button>
				</div>
			</section>
			<aside aria-label={t`Before you send`} className={classes.aside}>
				{!isLoading && (
					<SideCard title={<Trans>Who can see it</Trans>}>
						<Text size="xs" data-testid="support-who-can-see">
							{where ? (
								<Trans>
									You, your admins and dembrane can see this ticket.
								</Trans>
							) : (
								<Trans>You and dembrane can see this ticket.</Trans>
							)}
						</Text>
					</SideCard>
				)}
				<WhatWeSend
					about={about && thingLabel(about)}
					page={
						fromThing
							? t`the page you came from (${thingLabel(fromThing)})`
							: from && t`the address of the page you came from`
					}
					pages={!!trail?.pages.length}
					lastError={!!(draft?.error_code || recentError())}
				/>
				{aside}
			</aside>
		</div>
	);
}
