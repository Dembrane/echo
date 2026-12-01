import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Anchor,
	Box,
	Button,
	Checkbox,
	FileButton,
	Group,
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
import { getHotkeyHandler, useOs } from "@mantine/hooks";
import {
	ArrowSquareOutIcon,
	CaretLeftIcon,
	CaretRightIcon,
	CheckIcon,
	LockSimpleIcon,
	PaperclipIcon,
	XIcon,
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
import { PersonAvatar } from "@/components/common/UserAvatar";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useSupportVisit } from "@/components/workspace/supportVisit";
import { useLanguage } from "@/hooks/useLanguage";
import { useV2Me } from "@/hooks/useV2Me";
import { errorCode } from "@/lib/errors/read";
import { JoinSupportControl } from "@/routes/admin/JoinSupportControl";
import { draftId } from "../api";
import { fullDate, useSupportDates } from "../dates";
import { CATEGORY_ORDER, categoryLabel, workspaceOption } from "../labels";
import { Linkified } from "../linkify";
import {
	IdeaBadge,
	LostImages,
	MessageImages,
	ResolvedCheck,
	SpeakerAvatar,
} from "../parts";
import {
	type Crumb,
	type StaffMessage,
	type StaffTicket,
	useInbox,
	usePersonWorkspaces,
	usePlaceTicket,
	useStaffList,
	useStaffMessage,
	useStaffResolve,
	useStaffUpdate,
} from "./api";
import {
	afterSend,
	draftKey,
	draftOf,
	imagesOf,
	keepDraft,
	keepImages,
	type Mode,
	settleDraft,
} from "./drafts";
import classes from "./inbox.module.css";
import {
	appPath,
	crumbLabel,
	placeLabel,
	requesterLabel,
	staffAuthorLabel,
	staffSourceLabel,
} from "./labels";
import { QuietError, StaffStatusBadge, useNow, WaitClock } from "./parts";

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

/** The middle panel: the thread and the composer. */
export function Conversation({
	ticket,
	closeTo,
	prevTo,
	nextTo,
	onNext,
}: {
	ticket: StaffTicket;
	/** Back to the queue alone. */
	closeTo: string;
	/** The tickets around this one in the list as shown; null at either end. */
	prevTo: string | null;
	nextTo: string | null;
	/** Opens the next ticket in the list, or the list when none is left. */
	onNext: () => void;
}) {
	const dates = useSupportDates();
	const now = useNow();
	const [openNext, setOpenNext] = useOpenNext();
	const resolve = useStaffResolve(ticket.id);
	const done = () => {
		if (openNext) onNext();
	};
	const markResolved = () => resolve.mutate(undefined, { onSuccess: done });
	const step = (to: string | null, label: string, icon: ReactNode) =>
		to ? (
			<ActionIcon
				component={I18nLink}
				to={to}
				variant="subtle"
				color="gray"
				aria-label={label}
			>
				{icon}
			</ActionIcon>
		) : (
			<ActionIcon variant="subtle" color="gray" aria-label={label} disabled>
				{icon}
			</ActionIcon>
		);
	return (
		<>
			<Box className={classes.conversationHead}>
				{/* The subject beside Resolve, previous, next and Close; under it, its status and where it is from. */}
				<div className={classes.conversationTitle}>
					<Subject text={ticket.subject} />
					<Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
						{ticket.status !== "resolved" && (
							<Button
								variant="default"
								size="xs"
								mr={6}
								leftSection={<CheckIcon size={14} />}
								loading={resolve.isPending}
								onClick={markResolved}
							>
								<Trans>Resolve</Trans>
							</Button>
						)}
						{step(prevTo, t`Previous ticket`, <CaretLeftIcon size={18} />)}
						{step(nextTo, t`Next ticket`, <CaretRightIcon size={18} />)}
						<ActionIcon
							component={I18nLink}
							to={closeTo}
							variant="subtle"
							color="gray"
							aria-label={t`Close`}
							data-testid="support-staff-close"
						>
							<XIcon size={18} />
						</ActionIcon>
					</Group>
				</div>
				<div className={classes.meta}>
					<StaffStatusBadge row={ticket} />
					<IdeaBadge kind={ticket.kind} />
					{ticket.waiting_since && (
						<WaitClock since={ticket.waiting_since} now={now} />
					)}
					<Text size="xs" c="dimmed" miw={0}>
						#{ticket.number} · {placeLabel(ticket)}
						{ticket.workspace_name && ` · ${ticket.workspace_name}`}
						{` · ${staffSourceLabel(ticket.source)}`}
						{` · ${t`Opened ${dates.full(ticket.created_at)}`}`}
					</Text>
				</div>
				<ErrorNotice error={resolve.error} onRetry={markResolved} inSupport />
			</Box>
			<Thread ticket={ticket} />
			<Composer
				key={ticket.id}
				ticket={ticket}
				openNext={openNext}
				onOpenNext={setOpenNext}
				onSent={done}
			/>
		</>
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
		<Title order={3} fw={300} fz="var(--app-font-size-lg)" miw={0}>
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

/** Who wrote it: dembrane's mark on a reply, a person's initials on a note or a customer message. */
function Author({ message, name }: { message: StaffMessage; name: string }) {
	if (message.from === "dembrane" && message.visibility === "public")
		return <SpeakerAvatar message={message} size={28} />;
	return <PersonAvatar person={{ name }} size={28} />;
}

function Thread({ ticket }: { ticket: StaffTicket }) {
	const dates = useSupportDates();
	const scroller = useRef<HTMLDivElement>(null);
	const atEnd = useRef(true);
	const count = ticket.messages.length;
	const ownLast = ticket.messages.at(-1)?.mine ?? false;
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
									<Linkified text={m.body} />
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
	if (!email)
		return (
			<Text className={classes.to} data-testid="support-reply-to">
				<Trans>
					No one gets an email about this reply. The ticket has no requester
					email.
				</Trans>
			</Text>
		);
	return (
		<Text className={classes.to} data-testid="support-reply-to">
			{email !== name ? (
				<Trans>
					To: {name} ({email}). The email says there is a reply and links to it.
				</Trans>
			) : (
				<Trans>
					To: {name}. The email says there is a reply and links to it.
				</Trans>
			)}
		</Text>
	);
}

/** On a resolved ticket: a reply reopens it, so it never does so unsaid. */
function Reopens({ resolvedAt }: { resolvedAt: string | null }) {
	const dates = useSupportDates();
	const when = resolvedAt ? dates.full(resolvedAt) : null;
	return (
		<Text className={classes.to} data-testid="support-staff-resolved">
			{when ? (
				<Trans>Resolved {when}. Replying reopens it.</Trans>
			) : (
				<Trans>Resolved. Replying reopens it.</Trans>
			)}
		</Text>
	);
}

function Composer({
	ticket,
	openNext,
	onOpenNext,
	onSent,
}: {
	ticket: StaffTicket;
	openNext: boolean;
	onOpenNext: (on: boolean) => void;
	/** After a reply; a note stays on the ticket. */
	onSent: () => void;
}) {
	// The draft outlives the composer: metrics, another ticket or a reload keep it, for its writer only.
	const { data: me } = useV2Me();
	const key = draftKey(me?.directus_user_id ?? "", ticket.id);
	const [draft, setDraft] = useState(() => draftOf(key));
	useEffect(() => keepDraft(key, draft), [key, draft]);
	const { body, mode } = draft;
	const note = mode === "note";
	const write = (change: Partial<typeof draft>) =>
		setDraft((d) => ({ ...d, ...change }));
	const images = useImageDrafts();
	const restored = useRef(false);
	// Images a reload took: said on this visit until new ones are added; the count is forgotten at once.
	const [lost, setLost] = useState(() =>
		imagesOf(key).length ? 0 : (draft.images ?? 0),
	);
	// Its images come back once, then follow every change.
	// biome-ignore lint/correctness/useExhaustiveDependencies: follows the images alone
	useEffect(() => {
		const kept = imagesOf(key);
		if (!restored.current && kept.length) images.add([...kept]);
		else {
			keepImages(key, images.files);
			write({ images: images.files.length });
			if (images.files.length) setLost(0);
		}
		restored.current = true;
	}, [images.files]);
	const send = useStaffMessage(ticket.id, (sent) => settleDraft(key, sent));
	// Buttons stay pressable; the last press with nothing written says so.
	const [empty, setEmpty] = useState(false);
	const post = (resolve: boolean) => {
		if (send.isPending) return;
		setEmpty(!body.trim());
		if (!body.trim()) return;
		send.mutate(
			{ body, files: images.files, id: draft.id, note, resolve },
			{
				// Sent before under this id, then edited: the edit goes as a new message.
				onError: (e) => {
					if (errorCode(e) === "support.duplicate_id") write({ id: draftId() });
				},
				onSuccess: () => {
					setDraft((d) => afterSend(d, body));
					// The images settleDraft left: those added meanwhile.
					images.clear();
					images.add([...imagesOf(key)]);
					if (!note) onSent();
				},
			},
		);
	};
	const mod = useOs() === "macos" ? "⌘" : "Ctrl";
	const busy = (resolve: boolean) =>
		send.isPending && send.variables?.resolve === resolve;
	const disabled = send.isPending;
	// One line until staff write, so the thread keeps the room to be read.
	const [engaged, setEngaged] = useState(false);
	const open = engaged || body !== "" || images.files.length > 0;
	return (
		<Stack gap="xs" className={classes.composer}>
			<Tabs
				value={mode}
				onChange={(v) => {
					if (!v) return;
					write({ mode: v as Mode });
					setEngaged(true);
				}}
			>
				<Tabs.List>
					<Tabs.Tab value="reply">
						<Trans>Reply</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="note">
						<Trans>Internal note</Trans>
					</Tabs.Tab>
				</Tabs.List>
			</Tabs>
			{!note && ticket.status === "resolved" && (
				<Reopens resolvedAt={ticket.resolved_at} />
			)}
			{open &&
				(note ? (
					<Text className={classes.to}>
						<Trans>Only the team sees a note.</Trans>
					</Text>
				) : (
					<ReplyTo ticket={ticket} />
				))}
			<Textarea
				aria-label={t`Message`}
				placeholder={note ? t`Only the team sees this` : t`Write a reply`}
				styles={
					note ? { input: { background: "var(--app-tag-lime)" } } : undefined
				}
				autosize
				minRows={open ? 2 : 1}
				maxRows={10}
				maxLength={8000}
				value={body}
				onChange={(e) => write({ body: e.currentTarget.value })}
				onFocus={() => setEngaged(true)}
				onKeyDown={getHotkeyHandler([["mod+Enter", () => post(false)]])}
				onPaste={images.onPaste}
			/>
			<ImageDraftList drafts={images} />
			<LostImages count={lost} />
			{open && (
				<div className={classes.composerBar}>
					{note ? (
						<Button
							variant="filled"
							disabled={disabled}
							loading={busy(false)}
							onClick={() => post(false)}
						>
							<Trans>Add internal note</Trans>
						</Button>
					) : (
						<>
							<Button
								variant="filled"
								disabled={disabled}
								loading={busy(false)}
								onClick={() => post(false)}
							>
								<Trans>Reply</Trans>
							</Button>
							<Button
								variant="default"
								disabled={disabled}
								loading={busy(true)}
								onClick={() => post(true)}
							>
								<Trans>Reply and resolve</Trans>
							</Button>
						</>
					)}
					<AddImages drafts={images} />
				</div>
			)}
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
			<div className={classes.composerFoot}>
				{/* Resolve in the header follows it too, so it shows before staff write. */}
				{!note && (
					<Checkbox
						size="xs"
						label={t`Then open the next ticket`}
						checked={openNext}
						onChange={(e) => onOpenNext(e.currentTarget.checked)}
					/>
				)}
				<Text size="xs" c="dimmed">
					<Trans>{mod}+Enter sends · J/K next/previous · Esc list</Trans>
				</Text>
			</div>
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
						className={classes.attach}
					>
						<PaperclipIcon size={20} />
					</ActionIcon>
				</Tooltip>
			)}
		</FileButton>
	);
}

const Heading = ({ children }: { children: ReactNode }) => (
	<Text size="xs" c="dimmed" tt="uppercase" lts="0.05em">
		{children}
	</Text>
);

/** The right panel, one scroll: context first, then triage, the customer, their organisation's other tickets. */
export function TicketInfo({
	ticket,
	onOrg,
	ticketPath,
}: {
	ticket: StaffTicket;
	/** Lists all tickets of the ticket's organisation. */
	onOrg: (orgId: string) => void;
	/** Where another ticket opens, keeping the list's filters. */
	ticketPath: (id: string) => string;
}) {
	return (
		<div className={classes.scroll}>
			<Box className={classes.info}>
				<Context ticket={ticket} />
				<Stack gap="sm" className={classes.section}>
					<Heading>
						<Trans>Triage</Trans>
					</Heading>
					<Triage ticket={ticket} />
				</Stack>
				<Customer ticket={ticket} />
				<AlsoFrom ticket={ticket} onOrg={onOrg} ticketPath={ticketPath} />
			</Box>
		</div>
	);
}

const UNASSIGNED = "unassigned";

function Triage({ ticket }: { ticket: StaffTicket }) {
	const { data: me } = useV2Me();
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
	const people = [
		...(myId ? [{ label: t`You`, value: myId }] : []),
		...others.map((s) => ({ label: s.name, value: s.id })),
		{ label: t`Unassigned`, value: UNASSIGNED },
	];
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
		<Stack gap="sm">
			<Select
				label={t`Assignee`}
				data={people}
				value={holder ?? UNASSIGNED}
				onChange={pick}
				allowDeselect={false}
				disabled={assign.isPending}
				searchable
			/>
			{!staff && staffError && (
				<QuietError onRetry={() => refetchStaff()}>
					<Trans>The staff list did not load.</Trans>
				</QuietError>
			)}
			<Select
				label={
					<>
						<Trans>Category</Trans>
						{suggested && (
							<Text span size="xs" c="dimmed" fw="inherit">
								{" "}
								<Trans>· suggested: {suggested}</Trans>
							</Text>
						)}
					</>
				}
				aria-label={t`Category`}
				placeholder={t`Not set`}
				data={CATEGORY_ORDER.map((c) => ({
					label: categoryLabel(c),
					value: c,
				}))}
				value={ticket.category}
				onChange={(c) =>
					categorise.mutate({ category: c as StaffTicket["category"] })
				}
				clearable
			/>
			{ticket.scope === "unplaced" && <Place ticket={ticket} />}
			<ErrorNotice
				error={assign.error ?? categorise.error}
				onRetry={() =>
					assign.error && assign.variables
						? assign.mutate(assign.variables)
						: categorise.variables && categorise.mutate(categorise.variables)
				}
				inSupport
			/>
		</Stack>
	);
}

function Place({ ticket }: { ticket: StaffTicket }) {
	const {
		data: workspaces,
		error,
		refetch,
	} = usePersonWorkspaces(ticket.requester_user_id);
	const place = usePlaceTicket(ticket.id);
	const [picked, setPicked] = useState<string | null>(null);
	if (ticket.requester_user_id !== null && !workspaces && error)
		return (
			<QuietError onRetry={() => refetch()}>
				<Trans>The requester's workspaces did not load.</Trans>
			</QuietError>
		);
	if (ticket.requester_user_id === null || workspaces?.length === 0)
		return (
			<Text size="sm" c="dimmed">
				<Trans>The requester is not in any workspace</Trans>
			</Text>
		);
	return (
		<Stack gap="xs">
			<Group gap="xs" align="flex-end" wrap="nowrap">
				<Select
					label={t`Place in workspace`}
					placeholder={t`Pick a workspace`}
					data={(workspaces ?? []).map(workspaceOption)}
					value={picked}
					onChange={setPicked}
					style={{ flex: 1, minWidth: 0 }}
				/>
				<Button
					disabled={!picked}
					loading={place.isPending}
					onClick={() => picked && place.mutate({ workspace_id: picked })}
				>
					<Trans>Place</Trans>
				</Button>
			</Group>
			<ErrorNotice
				error={place.error}
				onRetry={() => place.variables && place.mutate(place.variables)}
				inSupport
			/>
		</Stack>
	);
}

function Customer({ ticket }: { ticket: StaffTicket }) {
	return (
		<Stack gap="xs" className={classes.section}>
			<Heading>
				<Trans>Customer</Trans>
			</Heading>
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
					to={`/admin/accounts/${ticket.org_id}`}
					size="sm"
				>
					<Group gap={4} wrap="nowrap">
						<ArrowSquareOutIcon size={14} />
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
		<Stack gap={6} className={classes.section} data-testid="support-also-from">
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
	return (
		<Stack gap="md" className={classes.section}>
			<Heading>
				<Trans>Context</Trans>
			</Heading>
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
					{shut && ticket.workspace_id && (
						<Stack gap={6} data-testid="support-context-locked">
							<Text size="xs" c="dimmed" className={classes.lockLine}>
								<LockSimpleIcon size={14} aria-hidden />
								<Trans>
									You're not in this workspace, so you can't open these pages
									yet. Join for support to see what the customer saw.
								</Trans>
							</Text>
							<JoinToOpen
								workspaceId={ticket.workspace_id}
								workspaceName={ticket.workspace_name ?? ""}
							/>
						</Stack>
					)}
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
				<Text size="xs" c="dimmed">
					<Trans>Nothing recorded for this ticket.</Trans>
				</Text>
			)}
		</Stack>
	);
}

/** Join for support; once the visit starts or ends, the trail's locks are asked again. */
function JoinToOpen({
	workspaceId,
	workspaceName,
}: {
	workspaceId: string;
	workspaceName: string;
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
		/>
	);
}

const allCrumbs = (ticket: StaffTicket) => [
	...ticket.came_from,
	...(ticket.about?.crumbs ?? []),
	...(ticket.trail?.pages.flatMap((p) => p.crumbs) ?? []),
];

type Link = { label: string; to: string; kind: Crumb["kind"]; open: boolean };

// Named places; a page no longer named falls back to its own path.
function placeLinks(crumbs: Crumb[], path: string | null): Link[] {
	const named = crumbs.flatMap((c) => {
		const to = appPath(c.path);
		return to
			? [{ kind: c.kind, label: crumbLabel(c), open: c.open !== false, to }]
			: [];
	});
	const page = appPath(path);
	return named.length
		? named
		: page
			? [{ kind: "page" as const, label: page, open: true, to: page }]
			: [];
}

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
			{!quiet && <LockSimpleIcon size={14} aria-hidden />}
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
		<Stack gap={2}>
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

type Visit = NonNullable<StaffTicket["trail"]>["pages"][number];
type ShownError = NonNullable<StaffTicket["trail"]>["errors"][number];

// Each error goes under the latest visit to its page at or before it was shown.
function pinErrors(pages: Visit[], errors: ShownError[]) {
	const pinned = pages.map(() => [] as ShownError[]);
	const loose: ShownError[] = [];
	for (const e of errors) {
		const same = pages.flatMap((p, i) => (p.path === e.path ? [i] : []));
		const i =
			[...same].reverse().find((j) => (pages[j]?.at ?? "") <= e.at) ??
			same.at(-1);
		if (i === undefined) loose.push(e);
		else pinned[i]?.push(e);
	}
	return { loose, pinned };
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
		<Stack gap={6}>
			<Text size="xs" c="dimmed">
				<Trans>Trail</Trans>
			</Text>
			<ol className={classes.trail} data-testid="support-trail">
				{trail.pages.map((p, i) => {
					// The place itself up front; where it sits, quieter under it.
					const links = placeLinks(p.crumbs, p.path);
					const leaf = links.at(-1);
					const errors = pinned[i] ?? [];
					return (
						<li
							key={`${i}-${p.at}`}
							className={classes.step}
							data-error={errors.length > 0 || undefined}
						>
							<div className={classes.stepTop}>
								<Text size="sm" lineClamp={2} className={classes.stepName}>
									{leaf ? <PlaceLink link={leaf} /> : p.path}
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

/** While a ticket loads or fails, in the middle panel. */
export function TicketState({
	isLoading,
	error,
	retry,
}: {
	isLoading: boolean;
	error: unknown;
	retry: () => void;
}) {
	return (
		<Stack p="lg">
			{isLoading && <Loader size="sm" />}
			{error ? <ErrorNotice error={error} onRetry={retry} inSupport /> : null}
		</Stack>
	);
}
