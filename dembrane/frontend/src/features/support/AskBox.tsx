import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Anchor,
	Button,
	Checkbox,
	Combobox,
	Group,
	SegmentedControl,
	Select,
	Text,
	Textarea,
	TextInput,
	Tooltip,
	useCombobox,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { InfoIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { ImageDraftList, ImageDropArea } from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useLanguage } from "@/hooks/useLanguage";
import { useWorkspace } from "@/hooks/useWorkspace";
import { recentError } from "@/lib/errors/recent";
import { stripLanguagePrefix } from "@/lib/language";
import { canRaiseSupport, isAdminRole } from "@/lib/roles";
import { AboutPicker } from "./AboutPicker";
import {
	type CustomerTicket,
	type OpenPlace,
	sentBefore,
	useOwnSubjects,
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
import { DraftFields, LostImages, SentBefore, StatusMark } from "./parts";
import { SentAlongList } from "./SentAlong";
import { similarTickets } from "./similar";
import classes from "./support.module.css";
import { useRecentThings, useTrail } from "./trail";

// About set to nothing specific; unset ("") follows the newest thing visited.
const NOTHING = "none";

/** A new ticket: the form in one card; what goes with it sits behind the ⓘ by Send. Remount it (a new key) to start over. */
export function AskBox({
	draft = null,
	cancelTo,
	onSent,
}: {
	/** From an error's Contact support: fills what is still empty, then brings the form into view. */
	draft?: Compose | null;
	/** Where Cancel leads; without it the form has nothing to leave. */
	cancelTo?: string;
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
	const [typed] = useDebouncedValue(subject, 300);
	const similar = similarTickets(typed, useOwnSubjects().data ?? []);
	const similarBox = useCombobox();
	const goTo = useI18nNavigate();
	// Something seems wrong until they pick otherwise.
	const topic = TOPIC_ORDER.find((k) => k === ask.fields.topic) ?? "problem";
	const picked = places.find((w) => w.id === ask.fields.workspace)?.id;
	const where =
		picked ??
		(places.find((w) => w.id === workspaceId) ?? places[0])?.id ??
		null;
	// Ticked for one workspace only: picking another starts it unticked.
	const [offerIn, setOfferIn] = useState<string | null>(null);
	const offered = !!where && offerIn === where;
	const whereWs = places.find((w) => w.id === where);
	const mayOffer =
		!!whereWs &&
		(isAdminRole(whereWs.role) || !!whereWs.members_can_offer_support);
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
	const needSubject = tried && !subject.trim();
	const needBody = tried && !body.trim();
	const needWhere = tried && places.length > 0 && !where;
	const box = useRef<HTMLElement>(null);
	const subjectField = useRef<HTMLInputElement>(null);
	const details = useRef<HTMLTextAreaElement>(null);
	const place = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (!draft) return;
		box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
		details.current?.focus({ preventScroll: true });
	}, [draft]);

	const send = () => {
		setTried(true);
		// Each missing field says so; the first of them takes the cursor.
		const firstMissing = !subject.trim()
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
		if (isLoading) return;
		raise.mutate(
			{
				about_path: about?.path ?? null,
				about_picked: !!about && !!aboutPick,
				body,
				client: clientContext(language, draft?.error_code),
				files: images.files,
				id: ask.id,
				kind: TOPICS[topic].kind,
				offer_access: offered && mayOffer,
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
		<section ref={box} aria-label={t`New ticket`} className={classes.askCard}>
			<DraftFields ready={ask.ready}>
				<div className={classes.askField}>
					<Text size="xs" c="dimmed" id="support-ask-kind">
						<Trans>What is it?</Trans>
					</Text>
					{/* One radio group: a single Tab stop, arrow keys move the choice. */}
					<SegmentedControl
						aria-labelledby="support-ask-kind"
						data={TOPIC_ORDER.map((k) => ({
							label: categoryLabel(k),
							value: k,
						}))}
						value={topic}
						onChange={(v) => ask.set({ topic: v })}
						radius={0}
						fullWidth
						className={classes.askKind}
					/>
				</div>
				{/* Similar tickets drop down from the subject as it is typed; picking one opens it. */}
				<Combobox
					store={similarBox}
					radius={0}
					onOptionSubmit={(id) => {
						similarBox.closeDropdown();
						goTo(`/support/${id}`);
					}}
				>
					<Combobox.Target>
						<TextInput
							ref={subjectField}
							label={t`Subject`}
							placeholder={t`What do you need help with?`}
							size="md"
							value={subject}
							onChange={(e) => {
								ask.set({ subject: e.currentTarget.value });
								similarBox.openDropdown();
							}}
							onFocus={() => similarBox.openDropdown()}
							onBlur={() => similarBox.closeDropdown()}
							maxLength={255}
							classNames={{
								error: classes.askError,
								input: classes.askField,
								label: classes.askLabel,
							}}
							error={needSubject ? t`Add a subject` : undefined}
							errorProps={{ role: "alert" }}
						/>
					</Combobox.Target>
					<Combobox.Dropdown
						hidden={similar.length === 0}
						data-testid="support-similar"
					>
						<Combobox.Header>
							<Text size="xs" c="dimmed">
								<Trans>Similar tickets you've opened</Trans>
							</Text>
						</Combobox.Header>
						<Combobox.Options>
							{similar.map((x) => (
								<Combobox.Option
									key={x.id}
									value={x.id}
									className={classes.similarTicket}
								>
									<span className={classes.truncate}>
										#{x.number} {x.subject}
									</span>
									<StatusMark ticket={x} />
								</Combobox.Option>
							))}
						</Combobox.Options>
					</Combobox.Dropdown>
				</Combobox>
				<Textarea
					ref={details}
					label={t`Details`}
					placeholder={t`Tell us more. What did you expect, what happened?`}
					classNames={{
						error: classes.askError,
						input: classes.askField,
						label: classes.askLabel,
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
								onChange={(v) => {
									ask.set({ workspace: v ?? "" });
									setOfferIn(null);
								}}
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
				{where && (
					<Checkbox
						radius={0}
						checked={offered && mayOffer}
						disabled={!mayOffer}
						onChange={(e) => setOfferIn(e.currentTarget.checked ? where : null)}
						label={t`Let dembrane support into this workspace for 24 hours`}
						classNames={{ description: classes.offerDescription }}
						description={
							// The words under the box tick it too, as its label does.
							// biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox itself takes the keyboard
							// biome-ignore lint/a11y/noStaticElementInteractions: a mouse shortcut to the checkbox above
							<span
								data-disabled={!mayOffer || undefined}
								onClick={() => mayOffer && setOfferIn(offered ? null : where)}
							>
								{!mayOffer && (
									<Text span size="xs" display="block">
										<Trans>Ask a workspace admin to turn this on.</Trans>
									</Text>
								)}
								<Trans>
									We can open the pages and conversations you're asking about
									and see what you see, so we can usually answer without asking
									you for screenshots or steps. Access ends automatically after
									24 hours.
								</Trans>
							</span>
						}
						data-testid="support-offer-access"
					/>
				)}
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
				<Tooltip
					label={
						<SentAlongList
							about={about && thingLabel(about)}
							page={
								fromThing
									? t`the page you came from (${thingLabel(fromThing)})`
									: from && t`the address of the page you came from`
							}
							pages={!!trail?.pages.length}
							lastError={!!(draft?.error_code || recentError())}
						/>
					}
					multiline
					w={280}
					radius={0}
					position="top-end"
					events={{ focus: true, hover: true, touch: true }}
				>
					<ActionIcon
						variant="subtle"
						color="gray"
						aria-label={t`What we send`}
						data-testid="support-what-we-send"
					>
						<InfoIcon size={16} />
					</ActionIcon>
				</Tooltip>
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
	);
}
