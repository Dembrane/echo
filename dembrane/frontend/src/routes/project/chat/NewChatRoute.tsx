import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Badge,
	Box,
	Button,
	Center,
	Group,
	Loader,
	Modal,
	Stack,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import {
	useDebouncedValue,
	useDisclosure,
	useDocumentTitle,
} from "@mantine/hooks";
import {
	LockIcon,
	MagnifyingGlassIcon,
	PaperPlaneRightIcon,
	XIcon,
} from "@phosphor-icons/react";
import { formatRelative } from "date-fns";
import { Suspense, useEffect, useRef, useState } from "react";
import { useInView } from "react-intersection-observer";
import { useLocation, useParams, useSearchParams } from "react-router";
import { AgenticIntroModal } from "@/components/chat/AgenticIntroModal";
import {
	ChatAccordionItemMenu,
	ChatModeIndicator,
} from "@/components/chat/ChatAccordion";
import {
	ChatComposerShell,
	ConversationFocusChips,
	ConversationPickerButton,
} from "@/components/chat/ChatComposer";
import { ChatModeSelector } from "@/components/chat/ChatModeSelector";
import { ChatTemplatesMenuConnected } from "@/components/chat/ChatTemplatesMenuConnected";
import {
	useDeleteChatMutation,
	useInfiniteProjectChats,
	useInitializeChatModeMutation,
	usePrefetchSuggestions,
	useProjectChatContext,
	useProjectChatSearch,
	useProjectChatsCount,
} from "@/components/chat/hooks";
import { isTooLong, MessageLengthHint } from "@/components/chat/messageLimit";
import { consumeChatPrefill } from "@/components/chat/prefill";
import { BaseSkeleton } from "@/components/common/BaseSkeleton";
import { NavigationButton } from "@/components/common/NavigationButton";
import { toast } from "@/components/common/Toaster";
import { ProjectConversationsPanel } from "@/components/conversation/ProjectConversationsPanel";
import { PageContainer } from "@/components/layout/PageContainer";
import {
	useAttachChatConversationsMutation,
	useCreateChatMutation,
} from "@/components/project/hooks";
import {
	AiBudgetWall,
	useAiBudgetWall,
} from "@/components/workspace/AiBudgetWall";
import { FreeAllowanceBanner } from "@/components/workspace/FreeAllowanceBanner";
import {
	AGENTIC_CHAT_IS_DEFAULT,
	ENABLE_AGENTIC_CHAT,
	ENABLE_PRESENT,
} from "@/config";
import {
	type ChatAttachment,
	useSuggestedQuestion,
} from "@/features/ask/attachment";
import { AskMapActions } from "@/features/present-map/AskMapActions";
import { useAllowanceApplies } from "@/hooks/useAllowanceApplies";
import { useFreeAllowance } from "@/hooks/useFreeAllowance";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useLanguage } from "@/hooks/useLanguage";
import { useWorkspace } from "@/hooks/useWorkspace";
import { track } from "@/lib/analytics/events";
import type { ChatMode } from "@/lib/api";
import { isReadOnlyRole } from "@/lib/roles";
import { testId } from "@/lib/testUtils";

const CHATS_PAGE_SIZE = 10;

// Standalone fallback: ChatSkeleton renders a bare Accordion.Item and
// throws when mounted outside an <Accordion>.
const ChatsSectionSkeleton = () => (
	<Stack gap="lg">
		<BaseSkeleton width="120px" height="28px" radius="xs" />
		<BaseSkeleton count={3} height="40px" width="100%" radius="xs" />
	</Stack>
);

export const ProjectChatsSection = ({
	onAgenticChat,
	projectId,
	workspaceId,
}: {
	onAgenticChat?: (id: string) => void;
	projectId: string;
	workspaceId: string;
}) => {
	const { ref: loadMoreRef, inView } = useInView();
	const chatsCountQuery = useProjectChatsCount(projectId, undefined, {
		hasMessages: true,
	});
	const chatsQuery = useInfiniteProjectChats(projectId, undefined, {
		hasMessages: true,
		initialLimit: CHATS_PAGE_SIZE,
	});

	const [searchParams, setSearchParams] = useSearchParams();
	const [localSearch, setLocalSearch] = useState("");
	const rawSearch = onAgenticChat
		? localSearch
		: (searchParams.get("chatq") ?? "");
	const [debouncedSearch] = useDebouncedValue(rawSearch, 300);
	const searchQuery = useProjectChatSearch(projectId, debouncedSearch);
	const isSearching = debouncedSearch.trim().length > 0;

	const setSearch = (next: string) => {
		if (onAgenticChat) return setLocalSearch(next);
		setSearchParams(
			(current) => {
				const params = new URLSearchParams(current);
				if (next) params.set("chatq", next);
				else params.delete("chatq");
				return params;
			},
			{ replace: true },
		);
	};

	useEffect(() => {
		if (inView && chatsQuery.hasNextPage && !chatsQuery.isFetchingNextPage) {
			chatsQuery.fetchNextPage();
		}
	}, [
		inView,
		chatsQuery.hasNextPage,
		chatsQuery.isFetchingNextPage,
		chatsQuery.fetchNextPage,
	]);

	const allChats =
		(
			chatsQuery.data?.pages as Array<{
				chats: ProjectChat[];
				nextOffset?: number;
			}>
		)?.flatMap((page) => page.chats) ?? [];

	const listedChats = isSearching ? (searchQuery.data?.chats ?? []) : allChats;
	const shownCount = isSearching
		? (searchQuery.data?.total ?? 0)
		: (chatsCountQuery.data ?? 0);

	// Hide the whole section only when the project genuinely has no chats and
	// the host is not searching; otherwise the empty states below do the talking.
	if (!isSearching && (chatsCountQuery.data ?? 0) === 0) return null;

	return (
		<Stack gap="lg" className="pt-4 transition-opacity">
			<Group gap="sm" align="center" justify="space-between" wrap="wrap">
				<Group gap="sm" align="center">
					<Title order={2}>
						<Trans>Chats</Trans>
					</Title>
					<Badge color="gray">{shownCount}</Badge>
				</Group>
				<TextInput
					size="sm"
					className="w-64"
					value={rawSearch}
					onChange={(event) => setSearch(event.currentTarget.value)}
					placeholder={t`Search chats`}
					aria-label={t`Search chats`}
					leftSection={<MagnifyingGlassIcon size={16} />}
					rightSection={
						rawSearch ? (
							<ActionIcon
								variant="subtle"
								aria-label={t`Clear search`}
								onClick={() => setSearch("")}
							>
								<XIcon size={16} />
							</ActionIcon>
						) : null
					}
					{...testId("chats-search-input")}
				/>
			</Group>

			{isSearching && listedChats.length === 0 && !searchQuery.isFetching && (
				<Text size="sm" c="dimmed">
					<Trans>No chats match your search.</Trans>
				</Text>
			)}
			{!isSearching && listedChats.length === 0 && (
				<Text size="sm" c="dimmed">
					<Trans>No chats yet.</Trans>
				</Text>
			)}
			{isSearching && shownCount > listedChats.length && (
				<Text size="xs">
					<Trans>
						Showing the first {listedChats.length} of {shownCount} matches.
						Narrow the search to see the rest.
					</Trans>
				</Text>
			)}

			<Stack gap="xs">
				{listedChats.map((item, index) => {
					const chatMode = (item as ProjectChat & { chat_mode?: string })
						.chat_mode as
						| "overview"
						| "deep_dive"
						| "agentic"
						| null
						| undefined;
					return (
						<NavigationButton
							key={item.id}
							to={
								onAgenticChat && chatMode === "agentic"
									? undefined
									: `/w/${workspaceId}/projects/${projectId}/chats/${item.id}`
							}
							onClick={
								onAgenticChat && chatMode === "agentic"
									? () => onAgenticChat(item.id)
									: undefined
							}
							rightSection={
								<Group gap="xs" wrap="nowrap">
									<ChatModeIndicator mode={chatMode} size="xs" />
									<ChatAccordionItemMenu chat={item as ProjectChat} />
								</Group>
							}
							ref={
								!isSearching && index === listedChats.length - 1
									? loadMoreRef
									: undefined
							}
						>
							<Stack gap={2}>
								<Text size="sm" lineClamp={1}>
									{item.name
										? item.name
										: formatRelative(
												new Date(item.date_created ?? new Date()),
												new Date(),
											)}
								</Text>
								{item.name && (
									<Text size="xs" c="dimmed">
										{formatRelative(
											new Date(item.date_created ?? new Date()),
											new Date(),
										)}
									</Text>
								)}
							</Stack>
						</NavigationButton>
					);
				})}
				{chatsQuery.isFetchingNextPage && (
					<Center py="md">
						<Loader size="sm" />
					</Center>
				)}
			</Stack>
		</Stack>
	);
};

export const NewChatRoute = () => {
	useDocumentTitle(t`Ask | dembrane`);
	return <NewChat />;
};

export type DockChat = {
	attachment?: ChatAttachment;
	onOpen: (id: string, seed?: string) => void;
	context: React.ReactNode;
	showActions: boolean;
};

export const NewChat = ({ dock }: { dock?: DockChat }) => {
	const { projectId, workspaceId } = useParams();
	const navigate = useI18nNavigate();
	const location = useLocation();
	const { workspace } = useWorkspace();
	// Observers can't chat; gate before the chat-list section mounts, since its
	// queries 403 and otherwise surface as "Something went wrong".
	const isObserver = isReadOnlyRole(workspace?.role);
	const { language } = useLanguage();
	const createChatMutation = useCreateChatMutation();
	const attachConversationsMutation = useAttachChatConversationsMutation();
	const initializeModeMutation = useInitializeChatModeMutation();
	const prefetchSuggestions = usePrefetchSuggestions();
	const [isInitializing, setIsInitializing] = useState(false);
	const [draft, setDraft] = useState("");
	const composer = useRef<HTMLTextAreaElement>(null);
	useSuggestedQuestion(dock?.attachment, setDraft, composer);
	const { applies: allowanceApplies } = useAllowanceApplies(projectId);
	const freeAllowance = useFreeAllowance(workspaceId);
	const aiWall = useAiBudgetWall();
	const aiUsedUp =
		allowanceApplies && Boolean(freeAllowance.data?.ai?.exhausted);
	const openAiWall = () => aiWall.open(freeAllowance.data?.resets_at ?? null);
	// Which mode the primary Start button (and the count line's wording)
	// targets. Agentic stays available via the "Try Agentic instead" link
	// regardless of this default.
	const modeToStart: ChatMode =
		dock || AGENTIC_CHAT_IS_DEFAULT ? "agentic" : "deep_dive";

	// Conversations picked before the chat exists, from either this screen's
	// own "Change" picker or the "Ask about these" action on the Conversations
	// page (router state). Held here, not written through, until the chat is
	// created.
	const [selectedConversationIds, setSelectedConversationIds] = useState<
		string[]
	>(() => {
		if (dock) return [];
		const state = location.state as {
			selectedConversationIds?: unknown;
		} | null;
		return Array.isArray(state?.selectedConversationIds)
			? state.selectedConversationIds.filter(
					(id): id is string => typeof id === "string",
				)
			: [];
	});
	const [pickerOpened, pickerHandlers] = useDisclosure(false);
	const [agenticIntroOpened, agenticIntroHandlers] = useDisclosure(false);
	const [templatesModalOpen, setTemplatesModalOpen] = useState(false);

	const handleTemplateSelect = ({ content }: { content: string }) => {
		const previousDraft = draft;
		if (previousDraft === content) return;
		setDraft(content);
		toast(t`Template applied`, {
			action: {
				label: t`Undo`,
				onClick: () => setDraft(previousDraft),
			},
			duration: 5000,
		});
	};
	// Draft chat behind the picker: created the moment the picker first
	// opens, so ticks and Select All write through the server like any other
	// chat, and the server keeps owning limits and counts. Handed off on
	// start; deleted on leaving this screen if no message was ever sent.
	const [draftChatId, setDraftChatId] = useState<string | null>(null);
	const draftChatIdRef = useRef<string | null>(null);
	const draftHandedOffRef = useRef(false);
	const creatingDraftRef = useRef(false);
	const deleteChatMutation = useDeleteChatMutation();
	const draftContextQuery = useProjectChatContext(draftChatId ?? "");
	const pickedCount = draftChatId
		? (draftContextQuery.data?.conversations?.length ?? 0)
		: selectedConversationIds.length;

	const handleModeSelected = async (
		mode: ChatMode,
		initialMessage?: string,
	) => {
		if (!projectId) return;

		// Free tier: this month's AI is used up. Route to upgrade instead of creating.
		if (aiUsedUp) {
			openAiWall();
			return;
		}

		setIsInitializing(true);

		try {
			// Step 1: Reuse the draft chat the picker created (its context is
			// already server-side), or create a fresh one. It has no mode yet.
			let chatId = draftChatId;
			if (!chatId) {
				const chat = await createChatMutation.mutateAsync({
					navigateToNewChat: false, // Don't navigate yet
					project_id: { id: projectId },
				});
				if (!chat?.id) {
					throw new Error("Failed to create chat");
				}
				chatId = chat.id;
			}

			track("chat_started", {
				chat_id: chatId,
				mode,
				project_id: projectId,
			});

			// Step 2: Initialize the mode (this attaches conversations for overview mode)
			await initializeModeMutation.mutateAsync({
				chatId,
				mode,
				projectId,
			});

			// Step 3: Attach the conversations picked up-front, in one request,
			// after the mode exists and before the first turn runs. Order
			// matters: the server only skips the transcript token budget once it
			// can see that the chat is agentic, so attaching first would make a
			// long selection fail with "Conversation is too long" even for
			// agentic.
			if (!draftChatId && selectedConversationIds.length > 0) {
				await attachConversationsMutation.mutateAsync({
					chatId,
					conversationIds: selectedConversationIds,
					projectId,
				});
			}

			// Step 4: For overview mode, prefetch suggestions (wait up to 3s; they show up later if slower)
			// For deep_dive mode, navigate immediately - suggestions will be fetched when context changes
			if (mode === "overview") {
				await prefetchSuggestions(chatId, language, 3000);
			}

			// Step 5: Navigate to the new chat; the panel sends the typed
			// question as the first message (router state, consumed once).
			draftHandedOffRef.current = true;
			if (dock && mode === "agentic") {
				dock.onOpen(chatId, initialMessage);
				return;
			}
			navigate(`/w/${workspaceId}/projects/${projectId}/chats/${chatId}`, {
				state: initialMessage ? { initialMessage } : undefined,
			});
		} catch (error) {
			// Backend safety net: a used-up AI budget returns 402.
			if (!aiWall.openFor(error)) {
				console.error("Failed to create chat with mode:", error);
			}
			setIsInitializing(false);
		}
	};

	const openPicker = async () => {
		if (!projectId || isPending) return;
		if (draftChatId) {
			pickerHandlers.open();
			return;
		}
		// isPending only flips on the next render; two clicks in one tick would
		// both pass it and create two drafts.
		if (creatingDraftRef.current) return;
		// Free tier: this month's AI. Route to upgrade before creating the
		// draft, same as starting a chat would.
		if (aiUsedUp) {
			openAiWall();
			return;
		}
		creatingDraftRef.current = true;
		try {
			const chat = await createChatMutation.mutateAsync({
				navigateToNewChat: false,
				project_id: { id: projectId },
				silent: true,
			});
			if (!chat?.id) {
				throw new Error("Failed to create chat");
			}
			// Adopt before anything else can throw, so a failed attach leaves a
			// draft that cleanup deletes and the next open reuses.
			draftChatIdRef.current = chat.id;
			setDraftChatId(chat.id);
			// Carry over anything picked before the draft existed (e.g. "Ask
			// about these" router state) so the picker shows it as context.
			if (selectedConversationIds.length > 0) {
				await attachConversationsMutation.mutateAsync({
					chatId: chat.id,
					conversationIds: selectedConversationIds,
					projectId,
				});
			}
			pickerHandlers.open();
		} catch (error) {
			if (aiWall.openFor(error)) return;
			if (draftChatIdRef.current) {
				// Only the carry-over failed, so let the host pick by hand.
				console.error("Failed to carry over the current selection:", error);
				toast.error(t`Could not carry over your selection. Pick again below.`);
				pickerHandlers.open();
			} else {
				console.error("Failed to prepare the conversation picker:", error);
				toast.error(t`Could not open the conversation list. Try again.`);
			}
		} finally {
			creatingDraftRef.current = false;
		}
	};

	// Throwaway cleanup: leaving this screen without starting the chat
	// deletes the draft, so abandoned pickers do not litter the chat list.
	// biome-ignore lint/correctness/useExhaustiveDependencies: unmount-only cleanup over refs
	useEffect(() => {
		return () => {
			if (draftChatIdRef.current && !draftHandedOffRef.current && projectId) {
				deleteChatMutation.mutate({
					chatId: draftChatIdRef.current,
					projectId,
					silent: true,
				});
			}
		};
	}, []);

	// Two ways to land here with the choice already made:
	//   - "Open the old chat experience" inside an agentic chat passes
	//     preferMode: "deep_dive".
	//   - Project creation with "Set up with the assistant" ticked passes
	//     preferMode: "agentic" plus the seed question.
	// Anything that arrives with only a seed follows the default mode rather
	// than assuming agentic.
	const preferredMode =
		typeof (location.state as { preferMode?: unknown } | null)?.preferMode ===
		"string"
			? ((location.state as { preferMode: ChatMode }).preferMode as ChatMode)
			: null;
	const queryPrefillStartedRef = useRef(false);
	const initialMessage =
		typeof (location.state as { initialMessage?: unknown } | null)
			?.initialMessage === "string"
			? (location.state as { initialMessage: string }).initialMessage
			: null;
	const autoStartMode: ChatMode | null = dock
		? null
		: (preferredMode ?? (initialMessage ? modeToStart : null));
	const autoStartedRef = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: handleModeSelected is recreated per render; the ref guards a single run
	useEffect(() => {
		if (!autoStartMode || autoStartedRef.current) return;
		if (autoStartMode === "agentic" && !ENABLE_AGENTIC_CHAT) return;
		autoStartedRef.current = true;
		window.history.replaceState({}, "");
		void handleModeSelected(autoStartMode, initialMessage ?? undefined);
	}, [autoStartMode]);

	useEffect(() => {
		if (dock || queryPrefillStartedRef.current) return;
		const { prefill, search } = consumeChatPrefill(location.search);
		if (!prefill && search === location.search) return;
		queryPrefillStartedRef.current = true;
		window.history.replaceState(
			window.history.state,
			"",
			`${location.pathname}${search}${location.hash}`,
		);
		if (prefill) setDraft(prefill);
	}, [dock, location.hash, location.pathname, location.search]);

	if (!projectId || !workspaceId) {
		return (
			<Box className="flex h-full items-center justify-center">
				<Text>
					<Trans>Project not found</Trans>
				</Text>
			</Box>
		);
	}

	// Observer read-only wall: no chat. Gate before the chat-list section mounts.
	if (isObserver) {
		return (
			<Box className="flex min-h-full items-center justify-center px-2 pr-4">
				<Alert color="gray" icon={<LockIcon size={20} />} maw={420}>
					<Text size="sm">
						<Trans>
							Chat isn't available on your access level. Reach out to your
							workspace admin to request an upgrade.
						</Trans>
					</Text>
				</Alert>
			</Box>
		);
	}

	const isPending =
		isInitializing ||
		createChatMutation.isPending ||
		attachConversationsMutation.isPending ||
		initializeModeMutation.isPending;

	const startChat = () => {
		if (isPending || isTooLong(draft)) return;
		void handleModeSelected(modeToStart, draft.trim() || undefined);
	};

	const startAgentic = () => {
		if (isPending || isTooLong(draft)) return;
		void handleModeSelected("agentic", draft.trim() || undefined);
	};

	return (
		<PageContainer style={dock ? { padding: 0 } : undefined}>
			<Stack gap="xl">
				{ENABLE_AGENTIC_CHAT ? (
					<Stack
						gap={dock ? "sm" : "lg"}
						className={dock ? undefined : "pb-4 pt-10"}
					>
						{!dock && (
							<Title order={2}>
								<Trans>Where would you like to start?</Trans>
							</Title>
						)}
						{allowanceApplies && (
							<FreeAllowanceBanner
								workspaceId={workspaceId}
								feature="ai"
								action="chat"
							/>
						)}
						<ChatTemplatesMenuConnected
							chatMode={modeToStart}
							projectId={projectId}
							externalOpen={templatesModalOpen}
							onExternalClose={() => setTemplatesModalOpen(false)}
							onTemplateSelect={handleTemplateSelect}
						/>
						{/* The picker has to be reachable from an empty selection: this
						    screen is where a host narrows the chat before it exists. */}
						{dock?.attachment?.preview}
						<ChatComposerShell
							chips={
								pickedCount > 0 ? (
									<ConversationFocusChips
										count={pickedCount}
										disabled={isPending}
										label={
											modeToStart === "agentic" ? (
												<Plural
													value={pickedCount}
													one="Focusing on # conversation"
													other="Focusing on # conversations"
												/>
											) : (
												<Plural
													value={pickedCount}
													one="Using # conversation"
													other="Using # conversations"
												/>
											)
										}
										onClearAll={() => {
											// Clearing a draft's context means throwing the
											// draft away; a fresh one appears when the picker
											// next opens.
											if (draftChatIdRef.current && projectId) {
												deleteChatMutation.mutate({
													chatId: draftChatIdRef.current,
													projectId,
													silent: true,
												});
												draftChatIdRef.current = null;
												setDraftChatId(null);
											}
											setSelectedConversationIds([]);
										}}
									/>
								) : undefined
							}
							footerLeft={
								<ConversationPickerButton
									ariaLabel={t`Select conversations`}
									disabled={isPending}
									label={<Trans>Select conversations</Trans>}
									onClick={() => void openPicker()}
									testId="ask-home-choose-conversations"
								/>
							}
							footerRight={
								<Button
									variant="filled"
									type="button"
									size="md"
									rightSection={
										isPending ? (
											<Loader size={20} />
										) : (
											<PaperPlaneRightIcon size={20} />
										)
									}
									disabled={
										isPending || draft.trim().length === 0 || isTooLong(draft)
									}
									onClick={startChat}
									{...testId("ask-home-send-button")}
								>
									<Trans>Send</Trans>
								</Button>
							}
						>
							<Textarea
								ref={composer}
								variant="unstyled"
								styles={{
									input: { backgroundColor: "transparent", resize: "none" },
								}}
								autosize
								minRows={dock ? 3 : 2}
								maxRows={10}
								autoFocus={!dock}
								value={draft}
								onChange={(event) => setDraft(event.currentTarget.value)}
								onKeyDown={(event) => {
									if (event.key === "/" && draft.trim() === "") {
										event.preventDefault();
										setTemplatesModalOpen(true);
										return;
									}
									if (event.key === "Enter" && !event.shiftKey) {
										event.preventDefault();
										startChat();
									}
								}}
								placeholder={t`Ask about your conversations...`}
								disabled={isPending}
								{...testId("ask-home-input")}
							/>
						</ChatComposerShell>
						<MessageLengthHint input={draft} />
						{dock?.context}
						{(!dock || dock.showActions) &&
							ENABLE_PRESENT &&
							!autoStartMode &&
							!isPending && (
								<AskMapActions
									docked={!!dock}
									projectId={projectId}
									workspaceId={workspaceId}
									preserveDraft={!!draft || !!draftChatId || pickedCount > 0}
									onDraft={
										aiUsedUp
											? undefined
											: (text) => {
													setDraft(text);
													composer.current?.focus();
												}
									}
								/>
							)}
						{!dock && (
							<Group gap="xs" align="center">
								<Button
									variant="subtle"
									size="sm"
									disabled={isPending}
									leftSection={
										<ChatModeIndicator mode="agentic" size="compact-sm" />
									}
									styles={{
										section: { marginRight: "var(--mantine-spacing-sm)" },
									}}
									onClick={() => {
										track("agentic_chat_intro_opened", {
											project_id: projectId,
											source: "ask_home",
										});
										agenticIntroHandlers.open();
									}}
									{...testId("ask-home-try-agentic")}
								>
									<Trans>Try Agentic instead</Trans>
								</Button>
								<Badge size="md" color="mauve" c="graphite">
									<Trans>Beta</Trans>
								</Badge>
							</Group>
						)}
					</Stack>
				) : (
					// Unreachable while ENABLE_AGENTIC_CHAT is true everywhere. Kept as
					// the fallback entry screen if availability is ever narrowed again;
					// ChatModeSelector is still live for mode-less chats in
					// ProjectChatRoute, and five modules import its MODE_COLORS.
					<ChatModeSelector
						isNewChat
						isCreating={isPending}
						projectId={projectId}
						onModeSelected={(mode) => void handleModeSelected(mode)}
						aiUsedUp={aiUsedUp}
					/>
				)}

				{!dock && (
					<Suspense fallback={<ChatsSectionSkeleton />}>
						<ProjectChatsSection
							projectId={projectId}
							workspaceId={workspaceId}
						/>
					</Suspense>
				)}
			</Stack>
			{workspaceId && (
				<AiBudgetWall
					{...aiWall.props}
					action="chat"
					workspaceId={workspaceId}
					projectId={projectId}
				/>
			)}
			<Modal
				opened={pickerOpened}
				onClose={pickerHandlers.close}
				title={t`Select conversations`}
				size="xl"
				padding="lg"
			>
				{projectId && draftChatId && (
					<ProjectConversationsPanel
						projectId={projectId}
						workspaceId={workspaceId}
						selectionMode
						selectionChatId={draftChatId}
					/>
				)}
			</Modal>
			<AgenticIntroModal
				opened={agenticIntroOpened}
				onClose={agenticIntroHandlers.close}
				onConfirm={() => {
					track("agentic_chat_intro_confirmed", {
						project_id: projectId,
						source: "ask_home",
					});
					agenticIntroHandlers.close();
					startAgentic();
				}}
			/>
		</PageContainer>
	);
};

export default NewChatRoute;
