import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Anchor,
	Button,
	Checkbox,
	FileButton,
	Group,
	Input,
	Loader,
	Select,
	Stack,
	Tabs,
	Text,
	Textarea,
	Title,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import { getHotkeyHandler, useMediaQuery, useOs } from "@mantine/hooks";
import {
	ArrowCounterClockwiseIcon,
	ArrowLeftIcon,
	ArrowSquareOutIcon,
	CaretLeftIcon,
	CaretRightIcon,
	CopyIcon,
	InfoIcon,
	LockSimpleIcon,
	PaperclipIcon,
	SidebarSimpleIcon,
	TranslateIcon,
	WarningCircleIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import {
	ALLOWED_TYPES,
	ImageDraftList,
	type ImageDrafts,
	MAX_FILES,
	useImageDrafts,
} from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { PersonAvatar } from "@/components/common/UserAvatar";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useSupportVisit } from "@/components/workspace/supportVisit";
import { StaffI18n } from "@/features/staff/i18n";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	type ActiveThreadTranslation,
	type AppliedMacro,
	ComposerAutoTranslateToggle,
	ComposerTranslationPreviewCard,
	Customer360ContextRail,
	MacroSlashBar,
	normalizePriority,
	TicketTranslationBar,
	TicketTriageToolbar,
	useComposerAutoTranslate,
	usePatchTicketTriage,
} from "@/features/staff/support-enhancements";
import { useLanguage } from "@/hooks/useLanguage";
import { useV2Me } from "@/hooks/useV2Me";
import { errorCode } from "@/lib/errors/read";
import { JoinSupportControl } from "@/routes/admin/JoinSupportControl";
import { attachmentHref, draftId } from "../api";
import { fullDate, useSupportDates } from "../dates";
import { CATEGORY_ORDER, categoryLabel, workspaceOption } from "../labels";
import { Linkified } from "../linkify";
import {
	IdeaBadge,
	LostImages,
	MessageImages,
	OfflineNote,
	ResolvedCheck,
	SpeakerAvatar,
} from "../parts";
import {
	type StaffMessage,
	type StaffTicket,
	useInbox,
	usePersonWorkspaces,
	usePlaceTicket,
	useStaffList,
	useStaffMessage,
	useStaffUpdate,
} from "./api";
import { ticketContext } from "./copyContext";
import {
	afterSend,
	draftKey,
	draftOf,
	imageKey,
	imagesOf,
	keepDraft,
	keepImages,
	type Mode,
	selectDraft,
	settleDraft,
} from "./drafts";
import classes from "./inbox.module.css";
import {
	appPath,
	placeLabel,
	requesterLabel,
	staffAuthorLabel,
	staffSourceLabel,
} from "./labels";
import { QuietError, StaffStatusMark, useNow, WaitClock } from "./parts";
import {
	type Link,
	pinErrors,
	placeLinks,
	type ShownError,
	trailRuns,
} from "./trail";

const OPEN_NEXT_KEY = "dembrane.support.staff.open-next";

/** "Then open the next ticket": on unless this browser turned it off. */
function useOpenNext(): [boolean, (on: boolean) => void] {
	const [on, setOn] = useState(() => {
		try {
			return localStorage.getItem(OPEN_NEXT_KEY) !== "off";
		} catch {
			return true;
		}
	});
	const remember = (v: boolean) => {
		setOn(v);
		try {
			localStorage.setItem(OPEN_NEXT_KEY, v ? "on" : "off");
		} catch {
			// Kept for this visit only.
		}
	};
	return [on, remember];
}

type InspectorTab = "details" | "customer" | "context";

/** Full-page ticket workspace: compact top bar, spacious conversation column, and collapsible right Details rail. */
export function TicketView({
	ticket,
	closeTo,
	prevTo,
	nextTo,
	onNext,
	listName,
	onOrg,
	ticketPath,
}: {
	ticket: StaffTicket;
	/** Back to the queue alone. */
	closeTo: string;
	/** The tickets around this one in the list as shown; null at either end. */
	prevTo: string | null;
	nextTo: string | null;
	/** Opens the next ticket in the list, or the list when none is left. */
	onNext: () => void;
	/** What the inbox list is showing, for the top bar context. */
	listName: string;
	/** Lists all tickets of the ticket's organisation. */
	onOrg: (orgId: string) => void;
	/** Where another ticket opens, keeping the list's filters. */
	ticketPath: (id: string) => string;
}) {
	const dates = useSupportDates();
	const now = useNow();
	const { write: canReply, viewerId } = useStaffGrant("staff:support");
	const canVisit = useStaffGrant("staff:support_join").write;
	const [openNext, setOpenNext] = useOpenNext();
	const [tab, setTab] = useState<InspectorTab>("details");
	const narrowViewport = useMediaQuery("(max-width: 1099px)", false, {
		getInitialValueInEffect: false,
	});
	const [detailsOverride, setDetailsOverride] = useState<boolean | null>(null);
	const detailsOpen = detailsOverride ?? !narrowViewport;
	const [translationState, setTranslationState] = useState<{
		ticketId: string;
		translation: ActiveThreadTranslation | null;
	} | null>(null);
	const activeTranslation =
		translationState?.ticketId === ticket.id
			? translationState.translation
			: null;
	const customerMessageIds = ticket.messages
		.filter((m) => m.from !== "dembrane" && m.visibility !== "internal_note")
		.map((m) => m.id);
	const done = () => {
		if (openNext) onNext();
	};
	const step = (
		to: string | null,
		label: string,
		shortcut: string,
		icon: ReactNode,
	) =>
		to ? (
			<Tooltip label={`${label} (${shortcut})`}>
				<ActionIcon
					component={I18nLink}
					to={to}
					variant="subtle"
					color="gray"
					size="sm"
					aria-label={label}
				>
					{icon}
				</ActionIcon>
			</Tooltip>
		) : (
			<Tooltip label={`${label} (${shortcut})`}>
				<ActionIcon
					variant="subtle"
					color="gray"
					size="sm"
					aria-label={label}
					disabled
				>
					{icon}
				</ActionIcon>
			</Tooltip>
		);
	// The customer hit something: the Context tab says so before it is opened.
	const lastError = !!(
		ticket.trail?.errors.length || ticket.client?.last_error
	);
	const requester = ticket.scope === "internal" ? null : requesterLabel(ticket);
	const displayedSubject =
		activeTranslation &&
		activeTranslation.viewMode === "english" &&
		activeTranslation.subjectEn.trim()
			? activeTranslation.subjectEn.trim()
			: ticket.subject;
	const inspectorTabs: {
		value: InspectorTab;
		label: string;
		mark?: boolean;
	}[] = [
		{ label: t`Details`, value: "details" },
		{ label: t`Customer 360`, value: "customer" },
		{ label: t`Context`, mark: lastError, value: "context" },
	];
	const offeredUntil = liveOffer(ticket);
	return (
		<div className={classes.workspace}>
			<header className={classes.workspaceTopBar}>
				<div className={classes.topBarLeft}>
					<I18nLink
						to={closeTo}
						className={classes.backLink}
						data-testid="support-staff-close"
					>
						<ArrowLeftIcon size={16} aria-hidden="true" />
						<span>
							<Trans>Back to inbox</Trans>
						</span>
					</I18nLink>
					{listName && (
						<Text
							size="xs"
							c="dimmed"
							className={`${classes.truncate} ${classes.queueCrumb}`}
							data-testid="support-queue-name"
						>
							{listName}
						</Text>
					)}
					<Text size="xs" data-testid="support-ticket-number">
						<b>#{ticket.number}</b>
					</Text>
					<StaffStatusMark row={ticket} />
					<IdeaBadge kind={ticket.kind} />
					{ticket.waiting_since && (
						<WaitClock since={ticket.waiting_since} now={now} />
					)}
				</div>
				<div className={classes.topBarRight}>
					<Group gap={4} wrap="nowrap">
						{step(prevTo, t`Previous ticket`, "J", <CaretLeftIcon size={16} />)}
						{step(nextTo, t`Next ticket`, "K", <CaretRightIcon size={16} />)}
					</Group>
					<CopyContext ticket={ticket} />
					<Button
						size="xs"
						variant={detailsOpen ? "light" : "default"}
						leftSection={<SidebarSimpleIcon size={16} aria-hidden="true" />}
						aria-expanded={detailsOpen}
						aria-controls="support-details-rail"
						data-testid="support-details-toggle"
						onClick={() => setDetailsOverride(!detailsOpen)}
					>
						<Trans>Details</Trans>
						{lastError && !detailsOpen && (
							<span
								aria-hidden="true"
								className={classes.errorMark}
								title={t`The customer saw an error`}
							/>
						)}
					</Button>
				</div>
			</header>

			<div
				className={classes.workspaceBody}
				data-details-open={detailsOpen ? "true" : "false"}
			>
				<section className={classes.workspaceMain} aria-label={t`Conversation`}>
					<div className={classes.subjectHeader}>
						<div className={classes.subjectRow}>
							<Subject text={displayedSubject} />
							{canReply && ticket.scope !== "internal" && (
								<StaffI18n fallback={null}>
									<TicketTranslationBar
										key={ticket.id}
										clientLocale={ticket.client?.locale ?? null}
										messageIds={customerMessageIds}
										onTranslationChange={(translation) =>
											setTranslationState({ ticketId: ticket.id, translation })
										}
										subject={ticket.subject}
										ticketId={ticket.id}
									/>
								</StaffI18n>
							)}
						</div>
						<Text size="xs" c="dimmed" miw={0}>
							{[
								requester,
								placeLabel(ticket),
								ticket.workspace_name,
								staffSourceLabel(ticket.source),
								t`Opened ${dates.full(ticket.created_at)}`,
							]
								.filter(Boolean)
								.join(" · ")}
						</Text>
					</div>

					<Thread ticket={ticket} translation={activeTranslation} />
					{canReply && viewerId && (
						<Composer
							key={draftKey(viewerId, ticket.id)}
							writerId={viewerId}
							detectedLanguageCode={
								activeTranslation?.detectedLanguageCode ?? null
							}
							ticket={ticket}
							openNext={openNext}
							onOpenNext={setOpenNext}
							onSent={done}
						/>
					)}
				</section>

				{detailsOpen && (
					<section
						id="support-details-rail"
						className={classes.detailsRail}
						aria-label={t`Details`}
					>
						<div
							role="tablist"
							aria-label={t`Ticket`}
							className={`${classes.tabs} ${classes.railTabs}`}
						>
							{inspectorTabs.map((x) => (
								<button
									key={x.value}
									type="button"
									role="tab"
									aria-selected={tab === x.value}
									className={classes.tab}
									onClick={() => setTab(x.value)}
								>
									{x.label}
									{x.mark && (
										<span
											aria-hidden="true"
											className={classes.errorMark}
											title={t`The customer saw an error`}
											data-testid="support-context-error"
										/>
									)}
								</button>
							))}
						</div>

						<div className={`${classes.scroll} ${classes.railPane}`}>
							{tab === "details" && (
								<Stack gap="md" py="sm">
									{canReply ? (
										<>
											<Triage ticket={ticket} />
											<StaffI18n fallback={null}>
												<TicketTriageToolbar
													ticketId={ticket.id}
													status={ticket.status}
												/>
											</StaffI18n>
										</>
									) : (
										<Stack gap="xs">
											<Text size="sm">
												<Trans>Assignee</Trans> ·{" "}
												{ticket.assignee_name ?? t`Unassigned`}
											</Text>
											<Text size="sm">
												<Trans>Category</Trans> ·{" "}
												{ticket.category
													? categoryLabel(ticket.category)
													: t`Uncategorised`}
											</Text>
										</Stack>
									)}
									{canVisit &&
										ticket.workspace_id &&
										ticket.scope !== "internal" && (
											<Stack
												gap="xs"
												className={classes.section}
												data-testid="support-details-access"
											>
												<Heading>
													<Trans>Support access</Trans>
												</Heading>
												<JoinToOpen
													workspaceId={ticket.workspace_id}
													workspaceName={ticket.workspace_name ?? ""}
													ticketId={ticket.id}
													offeredUntil={offeredUntil}
												/>
											</Stack>
										)}
								</Stack>
							)}
							{tab === "customer" && (
								<>
									<Customer ticket={ticket} />
									{ticket.scope !== "internal" && (
										<StaffI18n fallback={null}>
											<Customer360ContextRail ticketId={ticket.id} />
										</StaffI18n>
									)}
									<AlsoFrom
										ticket={ticket}
										onOrg={onOrg}
										ticketPath={ticketPath}
									/>
								</>
							)}
							{tab === "context" && <Context ticket={ticket} />}
						</div>
					</section>
				)}
			</div>
		</div>
	);
}

/** Copies the ticket without internal notes. */
function CopyContext({ ticket }: { ticket: StaffTicket }) {
	const { language } = useLanguage();
	const dates = useSupportDates();
	const [busy, setBusy] = useState(false);
	const copy = async () => {
		setBusy(true);
		try {
			const origin = window.location.origin;
			await navigator.clipboard.writeText(
				ticketContext({
					attachment: (url) => new URL(attachmentHref(url), origin).href,
					link: new URL(`/${language}/staff/support/${ticket.id}`, origin).href,
					ticket,
					when: dates.full,
				}),
			);
			toast.success(t`Copied`);
		} catch {
			toast.error(t`Could not copy the ticket. Try again.`);
		} finally {
			setBusy(false);
		}
	};
	return (
		<Button
			variant="default"
			size="xs"
			mr="xs"
			leftSection={<CopyIcon size={16} />}
			loading={busy}
			onClick={copy}
		>
			<Trans>Copy context</Trans>
		</Button>
	);
}

/** The subject on two lines at most; a longer one opens in full on click. */
function Subject({ text }: { text: string }) {
	const [el, setEl] = useState<HTMLElement | null>(null);
	const [cut, setCut] = useState(false);
	const [full, setFull] = useState(false);
	useEffect(() => {
		if (!el || full) return;
		const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
		check();
		const observer = new ResizeObserver(check);
		observer.observe(el);
		return () => observer.disconnect();
	}, [el, full]);
	const lines = (
		<Text ref={setEl} span inherit lineClamp={full ? undefined : 2}>
			{text}
		</Text>
	);
	return (
		<Title order={4} fz="var(--app-font-size-lg)" miw={0} mt={0}>
			{cut || full ? (
				<UnstyledButton
					className={classes.subject}
					aria-expanded={full}
					title={full ? undefined : text}
					onClick={() => setFull(!full)}
				>
					{lines}
				</UnstyledButton>
			) : (
				lines
			)}
		</Title>
	);
}

/** Who wrote it: dembrane's mark on a reply, as the customer sees it; else the person's picture or initials. */
function Author({ message, name }: { message: StaffMessage; name: string }) {
	if (message.from === "dembrane" && message.visibility === "public")
		return <SpeakerAvatar message={message} size={28} />;
	return (
		<PersonAvatar person={{ avatar: message.author_avatar, name }} size={28} />
	);
}

function Thread({
	ticket,
	translation,
}: {
	ticket: StaffTicket;
	translation?: ActiveThreadTranslation | null;
}) {
	const dates = useSupportDates();
	const scroller = useRef<HTMLDivElement>(null);
	const atEnd = useRef(true);
	const count = ticket.messages.length;
	const ownLast = ticket.messages.at(-1)?.mine ?? false;
	const toggleScopeKey = `${ticket.id}:${translation?.viewMode ?? "english"}`;
	const [perMessageToggle, setPerMessageToggle] = useState<{
		ids: string[];
		scopeKey: string;
	}>({ ids: [], scopeKey: toggleScopeKey });
	const flippedIds =
		perMessageToggle.scopeKey === toggleScopeKey ? perMessageToggle.ids : [];
	const toggleMessage = (messageId: string) => {
		setPerMessageToggle((prev) => {
			const current = prev.scopeKey === toggleScopeKey ? prev.ids : [];
			const next = current.includes(messageId)
				? current.filter((id) => id !== messageId)
				: [...current, messageId];
			return { ids: next, scopeKey: toggleScopeKey };
		});
	};
	// Opens at the newest message; follows a new one only from the end, or when it is their own.
	// biome-ignore lint/correctness/useExhaustiveDependencies: scroll on a new message or ticket
	useEffect(() => {
		const el = scroller.current;
		if (el && (atEnd.current || ownLast)) el.scrollTop = el.scrollHeight;
	}, [ticket.id, count]);
	// Read to the end, it stays at the end as the composer below grows.
	useEffect(() => {
		const el = scroller.current;
		if (!el) return;
		let shown = el.clientHeight;
		const observer = new ResizeObserver(() => {
			const ended = el.scrollHeight - el.scrollTop - shown < 2;
			shown = el.clientHeight;
			if (ended) el.scrollTop = el.scrollHeight;
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	return (
		<div
			className={classes.scroll}
			ref={scroller}
			onScroll={(e) => {
				const el = e.currentTarget;
				atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 2;
			}}
		>
			<ul aria-label={t`Messages`} className={classes.thread}>
				{ticket.messages.map((m) => {
					const ours = m.from === "dembrane";
					const note = m.visibility === "internal_note";
					const author = staffAuthorLabel(m);
					const hasTranslation =
						!ours &&
						!note &&
						translation != null &&
						translation.detectedLanguageCode.toLowerCase() !== "en" &&
						typeof translation.messagesEn[m.id] === "string";
					const baseOriginal = translation?.viewMode === "original";
					const showingOriginal = flippedIds.includes(m.id)
						? !baseOriginal
						: baseOriginal;
					const displayedBody =
						hasTranslation && !showingOriginal
							? translation.messagesEn[m.id]
							: m.body;
					const toggleLabel = showingOriginal
						? t`Show English translation`
						: t`Show original ${translation?.detectedLanguageName ?? ""}`;
					return (
						<li key={m.id} className={classes.message}>
							<Author message={m} name={author} />
							<div className={classes.messageHead}>
								<Text size="sm" span data-testid="support-author">
									{author}
								</Text>
								{note ? (
									<span className={classes.noteTag}>
										<Trans>Internal note</Trans>
									</span>
								) : (
									ours && (
										<Text size="xs" c="dimmed" span>
											<Trans>Reply</Trans>
										</Text>
									)
								)}
								<Text size="xs" c="dimmed" span>
									{dates.full(m.created_at)}
								</Text>
								{hasTranslation && (
									<Tooltip label={toggleLabel}>
										<ActionIcon
											size="xs"
											variant={showingOriginal ? "light" : "subtle"}
											color={showingOriginal ? "primary" : "gray"}
											aria-label={toggleLabel}
											aria-pressed={showingOriginal}
											data-testid={`toggle-message-translation-${m.id}`}
											onClick={() => toggleMessage(m.id)}
										>
											<TranslateIcon size={16} />
										</ActionIcon>
									</Tooltip>
								)}
							</div>
							<div
								className={classes.body}
								data-tone={note ? "note" : undefined}
							>
								<Text
									size="sm"
									style={{ whiteSpace: "pre-wrap" }}
									data-testid="support-body"
								>
									<Linkified text={displayedBody} />
								</Text>
								<MessageImages images={m.attachments} />
							</div>
						</li>
					);
				})}
			</ul>
			{ticket.status === "resolved" && (
				<div className={classes.resolvedMark}>
					<ResolvedCheck />
					<Trans>Resolved</Trans>
				</div>
			)}
		</div>
	);
}

/** Who a reply reaches; an internal ticket reaches no customer. */
function ReplyTo({ ticket }: { ticket: StaffTicket }) {
	if (ticket.scope === "internal")
		return (
			<Text className={classes.to}>
				<Trans>Internal ticket, no customer sees it.</Trans>
			</Text>
		);
	const name = requesterLabel(ticket);
	const email = ticket.requester_email;
	return (
		<span className={classes.toLine} data-testid="support-reply-to">
			<span className={classes.toLabel}>
				<Trans>To</Trans>
			</span>
			{email ? (
				<>
					<span className={classes.toName}>{name}</span>
					{email !== name && <span className={classes.toEmail}>{email}</span>}
					<Tooltip
						label={t`They get an email that says there is a reply and links to it.`}
						multiline
						w={240}
					>
						<InfoIcon
							size={16}
							className={classes.toInfo}
							aria-label={t`About the email`}
						/>
					</Tooltip>
				</>
			) : (
				<Tooltip label={t`The ticket has no requester email.`}>
					<span className={classes.toEmail}>
						<Trans>Nobody by email</Trans>
					</span>
				</Tooltip>
			)}
		</span>
	);
}

/** On a resolved ticket: a reply reopens it, so it never does so unsaid; when it was resolved is on hover. */
function Reopens({ resolvedAt }: { resolvedAt: string | null }) {
	const dates = useSupportDates();
	const when = resolvedAt ? dates.full(resolvedAt) : null;
	return (
		<Tooltip label={when ? t`Resolved ${when}` : t`Resolved`}>
			<span className={classes.reopens} data-testid="support-staff-resolved">
				<ArrowCounterClockwiseIcon size={16} aria-hidden="true" />
				<Trans>Replying reopens it</Trans>
			</span>
		</Tooltip>
	);
}

function Composer({
	writerId,
	detectedLanguageCode,
	ticket,
	openNext,
	onOpenNext,
	onSent,
}: {
	writerId: string;
	detectedLanguageCode?: string | null;
	ticket: StaffTicket;
	openNext: boolean;
	onOpenNext: (on: boolean) => void;
	/** After a reply; a note stays on the ticket. */
	onSent: () => void;
}) {
	// The draft outlives the composer: metrics, another ticket or a reload keep it, for its writer only.
	const key = draftKey(writerId, ticket.id);
	const [draft, setDraft] = useState(() => draftOf(key));
	useEffect(() => keepDraft(key, draft), [key, draft]);
	const { body, mode } = draft;
	const note = mode === "note";
	const write = (change: Partial<Pick<typeof draft, "body" | "id">>) =>
		setDraft((d) => ({ ...d, ...change }));
	// Keep one file list per audience. Only the active one can be submitted.
	const replyKey = imageKey(key, "reply");
	const noteKey = imageKey(key, "note");
	const replyImages = useImageDrafts(imagesOf(replyKey), (files) =>
		keepImages(replyKey, files),
	);
	const noteImages = useImageDrafts(imagesOf(noteKey), (files) =>
		keepImages(noteKey, files),
	);
	const images = note ? noteImages : replyImages;
	const [missing, setMissing] = useState(() => ({
		note: noteImages.files.length
			? 0
			: ((note ? draft : draft.other)?.images ?? 0),
		reply: replyImages.files.length
			? 0
			: ((note ? draft.other : draft)?.images ?? 0),
	}));
	const lost = missing[mode];
	const count = images.files.length;
	useEffect(() => {
		setDraft((d) =>
			d.mode !== mode || (d.images ?? 0) === count
				? d
				: { ...d, images: count },
		);
		if (count) setMissing((previous) => ({ ...previous, [mode]: 0 }));
	}, [mode, count]);
	// A translated reply settles its original draft even after navigating away.
	const original = useRef<string | null>(null);
	const send = useStaffMessage(ticket.id, (sent) =>
		settleDraft(key, { ...sent, body: original.current ?? sent.body }),
	);
	const categorise = useStaffUpdate(ticket.id);
	const triage = usePatchTicketTriage(ticket.id);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const autoTranslateState = useComposerAutoTranslate({
		body: note ? "" : body,
		clientLocale: ticket.client?.locale ?? null,
		detectedLanguageCode,
		ticketId: ticket.id,
	});
	const useAutoTranslate =
		!note &&
		ticket.scope !== "internal" &&
		autoTranslateState.targetLanguage !== null &&
		autoTranslateState.autoTranslate;
	// A canned response that resolves makes Reply and resolve the main button, and what mod+Enter sends.
	const [resolveNext, setResolveNext] = useState(false);
	const resolveFirst = resolveNext && ticket.status !== "resolved";
	// The text goes into the box to be read before sending. Category is a versioned write, so it
	// goes first; priority is not. Status goes with the send.
	const [empty, setEmpty] = useState(false);
	const disabled = send.isPending || autoTranslateState.isTranslating;
	const chooseAudience = (next: Mode, macro?: AppliedMacro) => {
		if (disabled) return;
		setEmpty(false);
		send.reset();
		autoTranslateState.clearPreview();
		setResolveNext(next === "reply" && macro?.set_status === "resolved");
		setDraft((previous) => {
			const target = selectDraft(previous, next);
			if (!macro) return target;
			return {
				...target,
				body: target.body.trim()
					? `${target.body.trimEnd()}\n\n${macro.body}`
					: macro.body,
			};
		});
	};
	const applyMacro = (m: AppliedMacro) => {
		if (disabled) return;
		chooseAudience(m.visibility === "internal_note" ? "note" : "reply", m);
		const prioritise = () => {
			if (m.set_priority)
				triage.mutate({ priority: normalizePriority(m.set_priority) });
		};
		const category = CATEGORY_ORDER.find((c) => c === m.set_category);
		if (category && category !== ticket.category)
			categorise.mutate({ category }, { onSettled: prioritise });
		else prioritise();
	};
	// Buttons stay pressable; the last press with nothing written says so.
	const sendPayload = (bodyToSend: string, resolve: boolean) => {
		original.current = body;
		send.mutate(
			{ body: bodyToSend, files: images.files, id: draft.id, note, resolve },
			{
				// Sent before under this id, then edited: the edit goes as a new message.
				onError: (e) => {
					if (errorCode(e) === "support.duplicate_id") write({ id: draftId() });
				},
				onSuccess: () => {
					setResolveNext(false);
					autoTranslateState.clearPreview();
					setDraft((d) => afterSend(d, body));
					const remaining = imagesOf(imageKey(key, mode));
					images.clear();
					images.add([...remaining]);
					setMissing((previous) => ({ ...previous, [mode]: 0 }));
					if (!note) onSent();
				},
			},
		);
	};
	const post = (resolve: boolean) => {
		if (send.isPending || autoTranslateState.isTranslating) return;
		setEmpty(!body.trim());
		if (!body.trim()) return;
		if (useAutoTranslate) {
			if (autoTranslateState.preview) {
				sendPayload(autoTranslateState.preview.translatedBody, resolve);
			} else {
				void autoTranslateState.requestPreview({ resolve });
			}
			return;
		}
		sendPayload(body, resolve);
	};
	const mod = useOs() === "macos" ? "⌘" : "Ctrl";
	const busy = (resolve: boolean) =>
		send.isPending && send.variables?.resolve === resolve;
	const activePreview = useAutoTranslate ? autoTranslateState.preview : null;
	const primaryResolve =
		resolveFirst || Boolean(activePreview?.resolveAfterSend);
	return (
		<Stack gap="xs" className={classes.composer}>
			<div className={classes.modeRow}>
				<Tabs
					value={mode}
					classNames={{ list: classes.modeList, tab: classes.modeTab }}
					onChange={(v) => {
						if ((v === "reply" || v === "note") && v !== mode)
							chooseAudience(v);
					}}
				>
					<Tabs.List>
						<Tabs.Tab value="reply" disabled={disabled}>
							<Trans>Reply</Trans>
						</Tabs.Tab>
						<Tabs.Tab value="note" disabled={disabled}>
							<Trans>Internal note</Trans>
						</Tabs.Tab>
					</Tabs.List>
				</Tabs>
				<Text size="xs" c="dimmed">
					<Trans>{mod}+Enter sends · K next · J previous · Esc list</Trans>
				</Text>
			</div>
			{/* One line in both modes, so switching never moves the box. */}
			<div className={classes.toSlot}>
				{note ? (
					<span className={classes.toLine}>
						<LockSimpleIcon size={16} aria-hidden="true" />
						<Trans>Only the team sees a note.</Trans>
					</span>
				) : (
					<>
						<ReplyTo ticket={ticket} />
						{ticket.status === "resolved" && (
							<Reopens resolvedAt={ticket.resolved_at} />
						)}
					</>
				)}
			</div>
			<Textarea
				ref={textareaRef}
				aria-label={t`Message`}
				placeholder={note ? t`Only the team sees this` : t`Write a reply`}
				styles={
					note ? { input: { background: "var(--app-tag-lime)" } } : undefined
				}
				autosize
				minRows={3}
				maxRows={8}
				maxLength={8000}
				value={body}
				onChange={(e) => write({ body: e.currentTarget.value })}
				onKeyDown={getHotkeyHandler([
					[
						"mod+Enter",
						() =>
							post(
								!note &&
									(activePreview
										? activePreview.resolveAfterSend || resolveFirst
										: resolveFirst),
							),
					],
				])}
				onPaste={images.onPaste}
			/>
			<ImageDraftList drafts={images} />
			<LostImages count={lost} />
			{useAutoTranslate && (
				<StaffI18n fallback={null}>
					<ComposerTranslationPreviewCard
						disabled={disabled}
						error={autoTranslateState.error}
						onEditEnglish={() => {
							autoTranslateState.clearPreview();
							textareaRef.current?.focus();
						}}
						preview={activePreview}
					/>
				</StaffI18n>
			)}
			<div className={classes.composerBar}>
				<div className={classes.composerFoot}>
					<AddImages drafts={images} />
					<StaffI18n fallback={null}>
						<MacroSlashBar
							requesterName={ticket.requester_name}
							orgName={ticket.org_name}
							workspaceName={ticket.workspace_name}
							onApplyMacro={applyMacro}
						/>
					</StaffI18n>
					{!note &&
						ticket.scope !== "internal" &&
						autoTranslateState.targetLanguage && (
							<StaffI18n fallback={null}>
								<ComposerAutoTranslateToggle
									checked={autoTranslateState.autoTranslate}
									disabled={disabled}
									languageName={autoTranslateState.targetLanguage.name}
									onChange={autoTranslateState.setAutoTranslate}
								/>
							</StaffI18n>
						)}
					{/* A note stays on the ticket; the choice keeps its place so nothing shifts. */}
					<Checkbox
						size="xs"
						label={t`Then open the next ticket`}
						checked={openNext}
						onChange={(e) => onOpenNext(e.currentTarget.checked)}
						style={note ? { visibility: "hidden" } : undefined}
						aria-hidden={note || undefined}
					/>
				</div>
				<div className={classes.sendButtons}>
					{note ? (
						<Button
							variant="filled"
							disabled={disabled}
							loading={busy(false)}
							onClick={() => post(false)}
						>
							<Trans>Add internal note</Trans>
						</Button>
					) : useAutoTranslate ? (
						activePreview ? (
							<>
								<Button
									variant={primaryResolve ? "filled" : "default"}
									disabled={disabled || ticket.status === "resolved"}
									loading={busy(true)}
									onClick={() => post(true)}
								>
									<Trans>
										Send in {activePreview.targetLanguageName} and resolve
									</Trans>
								</Button>
								<Button
									variant={primaryResolve ? "default" : "filled"}
									disabled={disabled}
									loading={busy(false)}
									data-testid="send-translated-button"
									onClick={() => post(false)}
								>
									<Trans>Send in {activePreview.targetLanguageName}</Trans>
								</Button>
							</>
						) : (
							<>
								<Button
									variant={resolveFirst ? "filled" : "default"}
									disabled={disabled || ticket.status === "resolved"}
									loading={autoTranslateState.isTranslating}
									onClick={() => post(true)}
								>
									<Trans>Reply and resolve</Trans>
								</Button>
								<Button
									variant={resolveFirst ? "default" : "filled"}
									disabled={disabled}
									loading={autoTranslateState.isTranslating}
									data-testid="preview-translation-button"
									onClick={() => post(false)}
								>
									<Trans>Preview translation</Trans>
								</Button>
							</>
						)
					) : (
						<>
							<Button
								variant={resolveFirst ? "filled" : "default"}
								// A resolved ticket is already resolved; a reply alone reopens it.
								disabled={disabled || ticket.status === "resolved"}
								loading={busy(true)}
								onClick={() => post(true)}
							>
								<Trans>Reply and resolve</Trans>
							</Button>
							<Button
								variant={resolveFirst ? "default" : "filled"}
								disabled={disabled}
								loading={busy(false)}
								onClick={() => post(false)}
							>
								<Trans>Reply</Trans>
							</Button>
						</>
					)}
				</div>
			</div>
			{empty && !body.trim() && (
				<Text
					size="xs"
					c="var(--app-danger)"
					role="alert"
					data-testid="support-staff-empty"
				>
					{note ? (
						<Trans>Write the note first.</Trans>
					) : (
						<Trans>Write a reply first.</Trans>
					)}
				</Text>
			)}
			{errorCode(send.error) === "support.duplicate_id" ? (
				<Text size="sm" role="status" data-testid="support-staff-sent-before">
					<Trans>
						Your earlier message was sent. Send again to add this edit as a new
						message.
					</Trans>
				</Text>
			) : (
				<ErrorNotice
					error={send.error}
					onRetry={() => post(send.variables?.resolve ?? false)}
					inSupport
				/>
			)}
			<OfflineNote waiting={send.isPaused} />
		</Stack>
	);
}

const IMAGE_TYPES = ALLOWED_TYPES.join(",");

/** A paperclip on the send row; the limit sits in its tooltip. */
function AddImages({ drafts }: { drafts: ImageDrafts }) {
	return (
		<FileButton
			onChange={drafts.add}
			resetRef={drafts.resetRef}
			accept={IMAGE_TYPES}
			multiple
		>
			{(props) => (
				<Tooltip label={`${t`Add images`} (${t`Up to ${MAX_FILES} images`})`}>
					<ActionIcon
						{...props}
						variant="subtle"
						size="lg"
						aria-label={t`Add images`}
					>
						<PaperclipIcon size={20} />
					</ActionIcon>
				</Tooltip>
			)}
		</FileButton>
	);
}

const Heading = ({ children }: { children: ReactNode }) => (
	<Text size="xs" c="dimmed">
		{children}
	</Text>
);

const UNASSIGNED = "unassigned";

function Triage({ ticket }: { ticket: StaffTicket }) {
	const { data: me } = useV2Me();
	const [assigneeOpen, setAssigneeOpen] = useState(false);
	// Whether the list was open when the press began, before focus could open it.
	const openAtPress = useRef(false);
	const {
		data: staff,
		error: staffError,
		refetch: refetchStaff,
	} = useStaffList();
	const assign = useStaffUpdate(ticket.id);
	const categorise = useStaffUpdate(ticket.id);
	const myId = me?.directus_user_id;
	const holder = ticket.assignee_user_id;
	const others = (staff ?? []).filter((s) => s.id !== myId);
	// Someone no longer on staff still shows as who holds it.
	if (holder && holder !== myId && !others.some((s) => s.id === holder))
		others.push({ id: holder, name: ticket.assignee_name ?? t`Former user` });
	// Everyone by name, as in the list; the one signed in comes first.
	const myName =
		(staff ?? []).find((s) => s.id === myId)?.name || me?.display_name;
	const people = [
		...(myId ? [{ label: myName || t`Former user`, value: myId }] : []),
		...others.map((s) => ({ label: s.name, value: s.id })),
		{ label: t`Unassigned`, value: UNASSIGNED },
	];
	// Each person's picture, as in the list.
	const pictures = new Map<string, string | null | undefined>([
		...(staff ?? []).map((s) => [s.id, s.avatar] as const),
		...(myId ? [[myId, me?.avatar] as const] : []),
		...(holder ? [[holder, ticket.assignee_avatar] as const] : []),
	]);
	// The name is beside it, so the picture is not read out.
	const face = (id: string, name: string) => (
		<span aria-hidden="true" style={{ display: "inline-flex" }}>
			<PersonAvatar person={{ avatar: pictures.get(id), name }} size={20} />
		</span>
	);
	const pick = (v: string | null) => {
		if (!v || v === (holder ?? UNASSIGNED)) return;
		assign.mutate({
			assignee: v === UNASSIGNED ? null : v === myId ? "me" : v,
		});
	};
	const suggested =
		ticket.suggested_category !== null &&
		ticket.suggested_category !== ticket.category
			? categoryLabel(ticket.suggested_category)
			: null;
	return (
		<Stack gap="xs">
			<div className={classes.fields}>
				<Select
					label={t`Assignee`}
					size="xs"
					data={people}
					value={holder ?? UNASSIGNED}
					onChange={pick}
					// Searchable, so Mantine only opens on a click; a second click closes it like Category.
					dropdownOpened={assigneeOpen}
					onDropdownOpen={() => setAssigneeOpen(true)}
					onDropdownClose={() => setAssigneeOpen(false)}
					onMouseDown={() => {
						openAtPress.current = assigneeOpen;
					}}
					onClick={() => {
						if (openAtPress.current) setAssigneeOpen(false);
					}}
					leftSection={
						holder ? face(holder, ticket.assignee_name ?? "") : undefined
					}
					renderOption={({ option }) => (
						<Group gap={8} wrap="nowrap">
							{option.value !== UNASSIGNED && face(option.value, option.label)}
							{option.label}
						</Group>
					)}
					allowDeselect={false}
					disabled={assign.isPending}
					searchable
				/>
				<Select
					label={t`Category`}
					size="xs"
					placeholder={suggested ? t`Suggested: ${suggested}` : t`Not set`}
					data={CATEGORY_ORDER.map((c) => ({
						label: categoryLabel(c),
						value: c,
					}))}
					value={ticket.category}
					onChange={(c) =>
						categorise.mutate({ category: c as StaffTicket["category"] })
					}
					// The customer's pick stays findable after staff choose another.
					renderOption={({ option }) => (
						<Group gap={8} wrap="nowrap" justify="space-between" w="100%">
							{option.label}
							{option.value === ticket.suggested_category && (
								<Text size="xs" c="dimmed" data-testid="support-suggested">
									<Trans>Suggested</Trans>
								</Text>
							)}
						</Group>
					)}
					clearable
				/>
				{/* Where it lives is in the line under the subject; only an unplaced ticket asks here. */}
				{ticket.scope === "unplaced" && <Place ticket={ticket} />}
			</div>
			{!staff && staffError && (
				<QuietError onRetry={() => refetchStaff()}>
					<Trans>The staff list did not load.</Trans>
				</QuietError>
			)}
			{/* Stale: the latest has loaded, so staff choose again rather than resend. */}
			{errorCode(assign.error ?? categorise.error) ===
			"support.ticket_changed" ? (
				<Alert
					color="red"
					icon={<WarningCircleIcon size={20} />}
					data-error-code="support.ticket_changed"
				>
					<Text size="sm">
						<Trans>
							Someone changed this ticket just now. Check the latest, then
							choose again.
						</Trans>
					</Text>
				</Alert>
			) : (
				<ErrorNotice
					error={assign.error ?? categorise.error}
					onRetry={() =>
						assign.error && assign.variables
							? assign.mutate(assign.variables)
							: categorise.variables && categorise.mutate(categorise.variables)
					}
					inSupport
				/>
			)}
		</Stack>
	);
}

/** An unplaced ticket: the workspace field puts it in one of the requester's. */
function Place({ ticket }: { ticket: StaffTicket }) {
	const {
		data: workspaces,
		error,
		refetch,
	} = usePersonWorkspaces(ticket.requester_user_id);
	const place = usePlaceTicket(ticket.id);
	const [picked, setPicked] = useState<string | null>(null);
	const current = workspaces?.some((w) => w.id === picked) ? picked : null;
	if (ticket.requester_user_id !== null && error)
		return (
			<Input.Wrapper label={t`Workspace`} size="xs">
				<QuietError onRetry={() => refetch()}>
					<Trans>The requester's workspaces did not load.</Trans>
				</QuietError>
			</Input.Wrapper>
		);
	if (ticket.requester_user_id === null || workspaces?.length === 0)
		return (
			<Input.Wrapper label={t`Workspace`} size="xs">
				<Text size="xs" c="dimmed">
					{ticket.requester_user_id === null ? (
						<Trans>No customer account is linked to this ticket.</Trans>
					) : (
						<Trans>The requester is not in any workspace</Trans>
					)}
				</Text>
			</Input.Wrapper>
		);
	return (
		<Stack gap="xs">
			<Select
				label={t`Place in workspace`}
				size="xs"
				placeholder={t`Pick a workspace`}
				data={(workspaces ?? []).map(workspaceOption)}
				value={current}
				onChange={setPicked}
			/>
			<Button
				size="xs"
				variant="default"
				disabled={!current}
				loading={place.isPending}
				onClick={() => current && place.mutate({ workspace_id: current })}
				style={{ alignSelf: "flex-start" }}
			>
				<Trans>Place</Trans>
			</Button>
			<ErrorNotice
				error={place.error}
				onRetry={
					current && place.variables?.workspace_id === current
						? () => place.mutate({ workspace_id: current })
						: undefined
				}
				inSupport
			/>
		</Stack>
	);
}

function Customer({ ticket }: { ticket: StaffTicket }) {
	return (
		<Stack gap="xs" className={classes.section}>
			{ticket.scope === "internal" ? (
				<Text size="xs" c="dimmed">
					<Trans>Internal ticket, no customer sees it.</Trans>
				</Text>
			) : (
				<Group gap="sm" wrap="nowrap">
					<PersonAvatar
						person={{
							email: ticket.requester_email,
							name: ticket.requester_name,
						}}
						size={36}
					/>
					<Stack gap={0} miw={0}>
						<Text size="sm">{requesterLabel(ticket)}</Text>
						{(ticket.requester_email || ticket.org_name) && (
							<Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
								{ticket.requester_email && (
									<span>{ticket.requester_email}</span>
								)}
								{ticket.requester_email && ticket.org_name && " · "}
								{ticket.org_name && <span>{ticket.org_name}</span>}
							</Text>
						)}
					</Stack>
				</Group>
			)}
			{ticket.org_id && (
				<Anchor
					component={I18nLink}
					to={`/staff/accounts/${ticket.org_id}`}
					size="sm"
				>
					<Group gap={4} wrap="nowrap">
						<ArrowSquareOutIcon size={16} />
						<Trans>Open staff account card</Trans>
					</Group>
				</Anchor>
			)}
		</Stack>
	);
}

const ALSO_FROM = 3;

/** Up to three other tickets of the organisation, open ones first, and a way to list them all. */
function AlsoFrom({
	ticket,
	onOrg,
	ticketPath,
}: {
	ticket: StaffTicket;
	onOrg: (orgId: string) => void;
	ticketPath: (id: string) => string;
}) {
	const orgId = ticket.scope === "internal" ? null : ticket.org_id;
	const { data } = useInbox(
		{ category: "", org: orgId ?? "", q: "", queue: "all" },
		orgId !== null,
	);
	const now = useNow();
	const all = data?.tickets ?? [];
	const others = all
		.filter((r) => r.id !== ticket.id)
		.sort((a, b) => +(a.status === "resolved") - +(b.status === "resolved"));
	const org = data?.org?.name ?? ticket.org_name;
	if (!orgId || !others.length) return null;
	// The list is capped; past the cap the count is a floor.
	const count = data?.more ? `${all.length}+` : String(all.length);
	return (
		<Stack gap="xs" className={classes.section} data-testid="support-also-from">
			<Heading>
				<Trans>Also from {org}</Trans>
			</Heading>
			{others.slice(0, ALSO_FROM).map((r) => (
				<I18nLink
					key={r.id}
					to={ticketPath(r.id)}
					className={classes.alsoRow}
					data-testid="support-also-from-row"
				>
					<Text
						size="sm"
						className={classes.truncate}
						c={r.status === "resolved" ? "dimmed" : undefined}
					>
						<Text span c="dimmed" inherit>
							#{r.number}
						</Text>{" "}
						{r.subject}
					</Text>
					{r.waiting_since ? (
						<WaitClock since={r.waiting_since} now={now} />
					) : (
						r.status === "resolved" && (
							<Text span c="dimmed" lh={0}>
								<ResolvedCheck />
							</Text>
						)
					)}
				</I18nLink>
			))}
			<UnstyledButton
				onClick={() => onOrg(orgId)}
				c="var(--app-action)"
				fz="sm"
				style={{ alignSelf: "flex-start" }}
			>
				<Trans>All {count} tickets</Trans>
			</UnstyledButton>
		</Stack>
	);
}

function Context({ ticket }: { ticket: StaffTicket }) {
	// The trail stands in for Came from only when it has pages.
	const visited = !!ticket.trail?.pages.length;
	const errorsOnly = !visited && !!ticket.trail?.errors.length;
	// The trail pins its errors under their pages; the single last error is the fallback.
	const client = withoutTrailError(ticket);
	const known =
		!!ticket.about ||
		visited ||
		errorsOnly ||
		hasCameFrom(ticket) ||
		hasClient(client) ||
		!!ticket.page_context;
	// A workspace page shut to this staff member opens after joining for support.
	const shut = allCrumbs(ticket).some(
		(c) => c.open === false && c.kind !== "org",
	);
	const offeredUntil = liveOffer(ticket);
	const canVisit = useStaffGrant("staff:support_join").write;
	const join = canVisit && (shut || offeredUntil) && ticket.workspace_id && (
		<Stack gap="xs" data-testid="support-context-locked">
			{shut && (
				<Text size="xs" c="dimmed" className={classes.lockLine}>
					<LockSimpleIcon size={16} aria-hidden />
					<Trans>
						You're not in this workspace, so you can't open these pages yet.
						Join for support to see what the customer saw.
					</Trans>
				</Text>
			)}
			<JoinToOpen
				workspaceId={ticket.workspace_id}
				workspaceName={ticket.workspace_name ?? ""}
				ticketId={ticket.id}
				offeredUntil={offeredUntil}
			/>
		</Stack>
	);
	return (
		<Stack gap="md" className={classes.section}>
			{known ? (
				<>
					<About ticket={ticket} />
					{visited ? (
						<TrailList ticket={ticket} />
					) : (
						<>
							<CameFrom ticket={ticket} />
							{errorsOnly && <TrailList ticket={ticket} />}
						</>
					)}
					{join}
					<ClientLine client={client} />
					{ticket.page_context && (
						<Stack gap={4}>
							<Text size="xs" c="dimmed">
								<Trans>Assistant's note</Trans>
							</Text>
							<Text size="sm" className={classes.note}>
								{ticket.page_context}
							</Text>
						</Stack>
					)}
				</>
			) : (
				<>
					<Text size="xs" c="dimmed">
						<Trans>Nothing recorded for this ticket.</Trans>
					</Text>
					{join}
				</>
			)}
		</Stack>
	);
}

/** The customer's offer of access, while it lasts. */
const liveOffer = (ticket: StaffTicket) => {
	const until = ticket.support_access_until ?? null;
	return until && Date.parse(until) > Date.now() ? until : null;
};

/** Join for support; once the visit starts or ends, the trail's locks are asked again. */
function JoinToOpen({
	workspaceId,
	workspaceName,
	ticketId,
	offeredUntil,
}: {
	workspaceId: string;
	workspaceName: string;
	ticketId: string;
	offeredUntil: string | null;
}) {
	const qc = useQueryClient();
	const { active } = useSupportVisit(workspaceId);
	const seen = useRef(active);
	useEffect(() => {
		if (seen.current === active) return;
		seen.current = active;
		qc.invalidateQueries({ queryKey: ["support", "staff", "ticket"] });
	}, [active, qc]);
	return (
		<JoinSupportControl
			workspaceId={workspaceId}
			workspaceName={workspaceName}
			ticketId={ticketId}
			offeredUntil={offeredUntil}
		/>
	);
}

const allCrumbs = (ticket: StaffTicket) => [
	...ticket.came_from,
	...(ticket.about?.crumbs ?? []),
	...(ticket.trail?.pages.flatMap((p) => p.crumbs) ?? []),
];

/** A place: a link when this staff member can open it, else its name, with a lock unless `quiet`. */
function PlaceLink({ link, quiet = false }: { link: Link; quiet?: boolean }) {
	if (link.open)
		return (
			<Anchor
				component={I18nLink}
				to={link.to}
				target="_blank"
				rel="noreferrer"
				size="sm"
			>
				{link.label}
			</Anchor>
		);
	return (
		<Text
			span
			size="sm"
			c="dimmed"
			className={classes.lockLine}
			title={
				link.kind === "org"
					? t`Organisation pages open only for its members.`
					: t`You need support access to this workspace to open it.`
			}
			data-testid="support-place-locked"
		>
			{link.label}
			{!quiet && <LockSimpleIcon size={16} aria-hidden />}
		</Text>
	);
}

/** A chain of places; only the last shut one carries the lock. */
function CrumbLinks({
	links,
	lead,
	quiet = false,
}: {
	links: Link[];
	lead?: string | null;
	/** No lock at all: the place itself shows it elsewhere. */
	quiet?: boolean;
}) {
	return (
		<>
			{lead}
			{links.map((l, i) => (
				<Fragment key={`${i}-${l.to}`}>
					{(i > 0 || lead) && (
						<span className={classes.crumbSep} aria-hidden="true">
							{" › "}
						</span>
					)}
					<PlaceLink link={l} quiet={quiet || i < links.length - 1} />
				</Fragment>
			))}
		</>
	);
}

const crumbLinks = (ticket: StaffTicket) =>
	placeLinks(ticket.came_from, ticket.page_url);

const hasCameFrom = (ticket: StaffTicket) =>
	crumbLinks(ticket).length > 0 || !!ticket.mcp_client;

function CameFrom({ ticket }: { ticket: StaffTicket }) {
	const links = crumbLinks(ticket);
	const client = ticket.mcp_client;
	if (!links.length && !client) return null;
	return (
		<Stack gap="xs">
			<Text size="xs" c="dimmed">
				<Trans>Came from</Trans>
			</Text>
			<Text size="sm" data-testid="support-came-from">
				<CrumbLinks links={links} lead={client && t`MCP: ${client}`} />
			</Text>
		</Stack>
	);
}

/** What the customer picked as the ticket's subject in the ask box: a tinted card. */
function About({ ticket }: { ticket: StaffTicket }) {
	if (!ticket.about) return null;
	const links = placeLinks(ticket.about.crumbs, ticket.about.path);
	const leaf = links.at(-1);
	return (
		<div className={classes.aboutCard}>
			<div className={classes.aboutTop}>
				<Text size="xs" c="dimmed">
					<Trans>About</Trans>
				</Text>
				<Text size="xs" c="dimmed" data-testid="support-about-confirmed">
					{ticket.about.picked ? (
						<Trans>Picked by the customer</Trans>
					) : (
						<Trans>Suggested from their last page, kept by the customer</Trans>
					)}
				</Text>
			</div>
			{leaf && (
				<Text size="sm" className={classes.aboutLeaf}>
					<PlaceLink link={leaf} />
				</Text>
			)}
			{links.length > 1 && (
				<Text size="xs" data-testid="support-about-crumbs">
					<CrumbLinks links={links.slice(0, -1)} quiet />
				</Text>
			)}
		</div>
	);
}

/** Pages the customer visited before raising, oldest first, as a timeline ending where they raised it. */
function TrailList({ ticket }: { ticket: StaffTicket }) {
	const { language } = useLanguage();
	const trail = ticket.trail;
	if (!trail) return null;
	const raised = new Date(ticket.created_at);
	// The clock time of each visit; the date too when it was not the day it was raised.
	const clock = (at: string) => {
		const d = new Date(at);
		return d.toDateString() === raised.toDateString()
			? d.toLocaleTimeString(language, { timeStyle: "short" })
			: fullDate(at, language);
	};
	const errorLine = (e: ShownError) => {
		const code = e.code;
		const time = clock(e.at);
		return (
			<span key={`${e.code}-${e.at}`} className={classes.errorTag}>
				{t`${code} at ${time}`}
			</span>
		);
	};
	const { pinned, loose } = pinErrors(trail.pages, trail.errors);
	return (
		<Stack gap="xs">
			<Text size="xs" c="dimmed">
				<Trans>Trail</Trans>
			</Text>
			<ol className={classes.trail} data-testid="support-trail">
				{/* Back-to-back visits to one place are one line, at the first visit's time. */}
				{trailRuns(trail.pages).map(({ page: p, count, first, last }) => {
					// The place itself up front; where it sits, quieter under it.
					const links = placeLinks(p.crumbs, p.path);
					const leaf = links.at(-1);
					const errors = pinned.slice(first, last + 1).flat();
					return (
						<li
							key={`${first}-${p.at}`}
							className={classes.step}
							data-error={errors.length > 0 || undefined}
						>
							<div className={classes.stepTop}>
								<Text size="sm" lineClamp={2} className={classes.stepName}>
									{leaf ? <PlaceLink link={leaf} /> : p.path}
									{count > 1 && ` ×${count}`}
								</Text>
								<Text span size="xs" c="dimmed" className={classes.stepWhen}>
									{clock(p.at)}
								</Text>
							</div>
							{links.length > 1 && (
								<Text size="xs" c="dimmed" lineClamp={2}>
									{links
										.slice(0, -1)
										.map((l) => l.label)
										.join(" › ")}
								</Text>
							)}
							{errors.map(errorLine)}
						</li>
					);
				})}
				{loose.map((e) => (
					<li
						key={`loose-${e.code}-${e.at}`}
						className={classes.step}
						data-error
					>
						<div className={classes.stepTop}>
							<Text size="sm" lineClamp={2} className={classes.stepName}>
								{appPath(e.path) ?? e.path}
							</Text>
							<Text span size="xs" c="dimmed" className={classes.stepWhen}>
								{clock(e.at)}
							</Text>
						</div>
						{errorLine(e)}
					</li>
				))}
				<li className={classes.step} data-end>
					<div className={classes.stepTop}>
						<Text size="sm">
							<Trans>Raised this ticket</Trans>
						</Text>
						<Text span size="xs" c="dimmed" className={classes.stepWhen}>
							{clock(ticket.created_at)}
						</Text>
					</div>
				</li>
			</ol>
		</Stack>
	);
}

const hasClient = (client: StaffTicket["client"]) =>
	!!(
		client?.browser ||
		client?.release ||
		client?.locale ||
		client?.viewport ||
		client?.last_error
	);

function withoutTrailError(ticket: StaffTicket): StaffTicket["client"] {
	if (!ticket.client || !ticket.trail?.errors.length) return ticket.client;
	const { last_error: _, ...rest } = ticket.client;
	return rest;
}

/** The browser they raised it from, as facts. */
function ClientLine({ client }: { client: StaffTicket["client"] }) {
	const { language } = useLanguage();
	if (!hasClient(client)) return null;
	const err = client?.last_error;
	let lastError: string | undefined;
	if (err) {
		const code = err.code;
		const time = new Date(err.at).toLocaleTimeString(language, {
			timeStyle: "short",
		});
		lastError = t`${code} at ${time}`;
	}
	const facts: [string, string | undefined][] = [
		[t`Browser`, client?.browser],
		[t`Language`, client?.locale],
		[t`Screen`, client?.viewport],
	];
	return (
		<dl className={classes.facts} data-testid="support-client">
			{facts.map(([k, v]) =>
				v ? (
					<Fragment key={k}>
						<dt>{k} </dt>
						<dd>{v}</dd>
					</Fragment>
				) : null,
			)}
			{lastError && (
				<>
					<dt>
						<Trans>Last error</Trans>{" "}
					</dt>
					<dd>
						<span className={classes.errorTag}>{lastError}</span>
					</dd>
				</>
			)}
		</dl>
	);
}

/** While a ticket loads or fails, in the full-page workspace, with a way back to the inbox. */
export function TicketState({
	isLoading,
	error,
	retry,
	closeTo,
}: {
	isLoading: boolean;
	error: unknown;
	retry: () => void;
	closeTo: string;
}) {
	return (
		<div className={classes.workspace}>
			<header className={classes.workspaceTopBar}>
				<div className={classes.topBarLeft}>
					<I18nLink
						to={closeTo}
						className={classes.backLink}
						data-testid="support-staff-close"
					>
						<ArrowLeftIcon size={16} aria-hidden="true" />
						<span>
							<Trans>Back to inbox</Trans>
						</span>
					</I18nLink>
				</div>
			</header>
			<section className={classes.workspaceMain} aria-label={t`Conversation`}>
				<Stack p="lg">
					{isLoading && <Loader size="sm" />}
					{error ? (
						<ErrorNotice error={error} onRetry={retry} inSupport />
					) : null}
				</Stack>
			</section>
		</div>
	);
}
