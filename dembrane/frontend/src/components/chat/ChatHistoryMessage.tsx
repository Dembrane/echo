import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Box,
	Collapse,
	Divider,
	Group,
	Modal,
	Popover,
	SimpleGrid,
	Stack,
	Text,
	Title,
	Tooltip,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
	ArrowUpRightIcon,
	BookmarkSimple,
	ChatsIcon,
	FileTextIcon,
} from "@phosphor-icons/react";
import { formatDate } from "date-fns";
import type React from "react";
import { Children, useMemo } from "react";
import type { Components } from "react-markdown";
import { useParams } from "react-router";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { MODE_COLORS } from "@/components/chat/ChatModeSelector";
import { CopyRichTextIconButton } from "@/components/common/CopyRichTextIconButton";
import { Markdown } from "@/components/common/Markdown";
import { QRCode } from "@/components/common/QRCode";
import { ConversationLinks } from "@/components/conversation/ConversationLinks";
import type { ResponseFeedback } from "@/components/feedback/hooks";
import { ResponseFeedbackControls } from "@/components/feedback/ResponseFeedbackControls";
import { PARTICIPANT_BASE_URL } from "@/config";
import { testId } from "@/lib/testUtils";
import { cn } from "@/lib/utils";
import { ReferencesIconButton } from "../common/ReferencesIconButton";
import { type CitationData, decodeCitationHref } from "./agenticCitations";
import { type ContextNote, contextNoteOf } from "./contextNote";
import { References } from "./References";
import { Sources } from "./Sources";
import SourcesSearched from "./SourcesSearched";

type ChatMode = "overview" | "deep_dive" | "agentic" | null;

const isAgenticTranscriptHref = (href?: string) =>
	typeof href === "string" &&
	(href.includes("/conversations/") || href.includes("/transcript"));

const isDocsHref = (href?: string) => {
	if (typeof href !== "string") return false;
	try {
		const { hostname } = new URL(href);
		return (
			hostname === "docs.dembrane.com" ||
			(hostname.startsWith("docs.") && hostname.endsWith(".dembrane.com"))
		);
	} catch {
		return false;
	}
};

const getLinkLabel = (children: React.ReactNode) => {
	const text = Children.toArray(children)
		.map((child) => {
			if (typeof child === "string" || typeof child === "number") {
				return String(child);
			}
			return "";
		})
		.join("")
		.trim();

	return text || t`Transcript`;
};

// One readable link style for everything the agent cites: underlined text
// with a small external-arrow, never a pill.
const AGENTIC_LINK_CLASSES =
	"not-prose inline-flex items-baseline gap-0.5 text-[var(--app-action)] underline underline-offset-2 transition-colors hover:text-[var(--app-text)]";

// The same flash the transcript page gives a deep-linked chunk
// (ConversationChunkAudioTranscript), so a footnote hop reads as the one
// highlight language the product has: the action tint, no ring. Class names
// must match ones already in source, or the Tailwind build will not carry them.
const FOOTNOTE_HIGHLIGHT_CLASSES = ["!bg-[var(--app-action-tint)]"];
const FOOTNOTE_HIGHLIGHT_MS = 5000;

const flashFootnoteTarget = (target: HTMLElement) => {
	target.scrollIntoView({ behavior: "smooth", block: "center" });
	target.classList.add(...FOOTNOTE_HIGHLIGHT_CLASSES);
	window.setTimeout(() => {
		target.classList.remove(...FOOTNOTE_HIGHLIGHT_CLASSES);
	}, FOOTNOTE_HIGHLIGHT_MS);
};

const URL_PATTERN = /https?:\/\/[^\s<>)\]]+/g;

function ownPortalStartLink(
	content: string,
	projectId?: string,
): string | null {
	if (!projectId) return null;
	const portal = new URL(PARTICIPANT_BASE_URL);
	const matches = content.match(URL_PATTERN) ?? [];
	for (const match of matches) {
		try {
			const candidate = new URL(match.replace(/[.,;:!?]+$/, ""));
			if (candidate.origin !== portal.origin) continue;
			const segments = candidate.pathname.split("/").filter(Boolean);
			if (
				segments.length >= 3 &&
				segments[1] === projectId &&
				segments[2] === "start"
			) {
				return candidate.toString();
			}
		} catch {}
	}
	return null;
}

const DocsChoiceCard = ({
	description,
	href,
	icon,
	title,
}: {
	description: React.ReactNode;
	href: string;
	icon: React.ReactNode;
	title: React.ReactNode;
}) => (
	<a
		data-testid="docs-choice-card-title-link"
		href={href}
		target="_blank"
		rel="noreferrer"
		className="app-do block p-6 no-underline"
	>
		<Stack gap="sm" py="sm">
			<Group gap="sm" align="center">
				{icon}
				<Title order={4}>{title}</Title>
				<ArrowUpRightIcon size={16} />
			</Group>
			<Text size="sm">{description}</Text>
		</Stack>
	</a>
);

/** A conversation citation: a small superscript number that opens a popover
 * saying who the source is, why it was cited, and a link to open the
 * conversation at the cited excerpt. Replaces the sources list under the
 * answer. */
const AgenticCitation = ({
	children,
	citation,
}: {
	children: React.ReactNode;
	citation: CitationData;
}) => (
	<Popover position="top" withArrow shadow="md" width={300} withinPortal>
		<Popover.Target>
			<button
				type="button"
				className="not-prose mx-[1px] inline-flex -translate-y-[0.4em] cursor-pointer items-center rounded-sm border-0 bg-[var(--app-action-tint)] px-1 align-baseline text-xs leading-tight text-[var(--app-action)] transition-colors hover:bg-[var(--app-quiet)]"
				aria-label={t`Source ${getLinkLabel(children)}`}
				data-testid="agentic-citation"
			>
				{children}
			</button>
		</Popover.Target>
		<Popover.Dropdown data-testid="agentic-citation-popover">
			<Stack gap="xs">
				<Text size="sm">
					{citation.name ? (
						<Trans>{citation.name}'s conversation</Trans>
					) : (
						<Trans>Conversation</Trans>
					)}
				</Text>
				{citation.reason && <Text size="sm">{citation.reason}</Text>}
				<a
					href={citation.href}
					className={cn(AGENTIC_LINK_CLASSES, "text-sm")}
					data-testid="agentic-citation-open"
				>
					<span>
						<Trans>Open conversation</Trans>
					</span>
					<ArrowUpRightIcon size={16} className="self-center" />
				</a>
			</Stack>
		</Popover.Dropdown>
	</Popover>
);

/** A documentation citation. Clicking opens a small chooser: the cited page,
 * or the documentation for the feature the host is using (Ask). Both open in
 * a new tab. */
const AgenticDocsLink = ({
	children,
	href,
}: {
	children: React.ReactNode;
	href: string;
}) => {
	const [opened, { open, close }] = useDisclosure(false);
	const chatDocsHref = (() => {
		try {
			return `${new URL(href).origin}/users/host/chat-and-ask.html`;
		} catch {
			return href;
		}
	})();

	return (
		<>
			<a
				href={href}
				className={AGENTIC_LINK_CLASSES}
				data-testid="agentic-docs-link"
				onClick={(event) => {
					event.preventDefault();
					open();
				}}
			>
				<span>{getLinkLabel(children)}</span>
				<ArrowUpRightIcon size={16} className="self-center" />
			</a>
			<Modal
				opened={opened}
				onClose={close}
				centered
				size="lg"
				title={<Trans>Documentation</Trans>}
			>
				<SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
					<DocsChoiceCard
						href={href}
						icon={<FileTextIcon size={20} />}
						title={<Trans>Open documentation</Trans>}
						description={<Trans>The page this answer refers to.</Trans>}
					/>
					<DocsChoiceCard
						href={chatDocsHref}
						icon={<ChatsIcon size={20} />}
						title={<Trans>Open chat documentation</Trans>}
						description={<Trans>How Ask works and what it can do.</Trans>}
					/>
				</SimpleGrid>
			</Modal>
		</>
	);
};

export const ChatHistoryMessage = ({
	message,
	section,
	referenceIds,
	setReferenceIds,
	chatMode,
	onSaveAsTemplate,
	feedbackTargetId,
	feedback,
	feedbackTargetIds,
}: {
	message: ChatHistory[number];
	section?: React.ReactNode;
	referenceIds?: string[];
	setReferenceIds?: (ids: string[]) => void;
	chatMode?: ChatMode;
	onSaveAsTemplate?: (content: string) => void;
	feedbackTargetId?: string;
	feedback?: ResponseFeedback;
	feedbackTargetIds?: string[];
}) => {
	const { projectId } = useParams();
	const portalStartLink =
		message.role === "assistant"
			? ownPortalStartLink(message.content, projectId)
			: null;

	const markdownComponents = useMemo<Components | undefined>(() => {
		if (chatMode !== "agentic") return undefined;

		return {
			a({ children, className, href, ...props }) {
				// The ↩ back-references under each footnote add a second (or Nth)
				// arrow icon per source line without earning it: the superscript
				// that brought the reader down is still on screen after the
				// highlight scroll. One icon per source, so these go.
				if (className?.includes("data-footnote-backref")) {
					return null;
				}

				const citation = decodeCitationHref(href);
				if (citation) {
					return (
						<AgenticCitation citation={citation}>{children}</AgenticCitation>
					);
				}

				// Footnote hops (superscript -> definition) stay inside this
				// message. Fragment navigation is the wrong tool for them in an
				// SPA: it rewrites the URL, stacks history entries, a repeated
				// click on the same fragment does not scroll again, and a target
				// already on screen gives no feedback at all. So scroll and flash
				// the target directly and leave the URL alone.
				if (href?.startsWith("#")) {
					return (
						<a
							data-testid="chat-history-message-event-prevent-default-link"
							href={href}
							className={className}
							{...props}
							onClick={(event) => {
								event.preventDefault();
								const target = document.getElementById(
									decodeURIComponent(href.slice(1)),
								);
								if (target) flashFootnoteTarget(target);
							}}
						>
							{children}
						</a>
					);
				}

				if (isDocsHref(href)) {
					return (
						<AgenticDocsLink href={href ?? ""}>{children}</AgenticDocsLink>
					);
				}

				if (isAgenticTranscriptHref(href)) {
					return (
						<Tooltip label={<Trans>Open transcript</Trans>}>
							<a
								href={href}
								className={cn(AGENTIC_LINK_CLASSES, className)}
								aria-label={t`Open transcript`}
								data-testid="agentic-transcript-link"
								{...props}
							>
								<span>{getLinkLabel(children)}</span>
								<ArrowUpRightIcon size={16} className="self-center" />
							</a>
						</Tooltip>
					);
				}

				return (
					<a
						data-testid="chat-history-message-link"
						href={href}
						className={cn(
							"text-[var(--app-action)] underline underline-offset-2 transition-colors hover:text-[var(--app-text)]",
							className,
						)}
						{...props}
					>
						{children}
					</a>
				);
			},
		};
	}, [chatMode]);

	const isSelected = referenceIds?.includes(message.id) ?? false;

	if (message.role === "system") {
		return null;
	}

	if (["user", "assistant"].includes(message.role)) {
		return (
			<>
				{message?.metadata?.some(
					(metadata) => metadata.type === "reference",
				) && (
					<div className="mb-3">
						<Sources metadata={message.metadata} projectId={projectId} />
					</div>
				)}

				{message.content && (
					<ChatMessage
						key={message.id}
						role={message.role}
						chatMode={chatMode}
						section={
							<Group w="100%" gap="lg">
								<Text className={cn("italic")} size="xs" c="dimmed">
									{formatDate(
										// @ts-expect-error message is not typed
										new Date(message.createdAt ?? new Date()),
										"MMM d, h:mm a",
									)}
								</Text>
								<Group gap="sm">
									<CopyRichTextIconButton markdown={message.content} />
									{message.role === "assistant" && feedbackTargetId && (
										<ResponseFeedbackControls
											targetType="chat_message"
											targetId={feedbackTargetId}
											allTargetIds={feedbackTargetIds}
											current={feedback}
											analytics={{ chat_mode: chatMode }}
										/>
									)}
									{message.role === "user" && onSaveAsTemplate && (
										<Tooltip label={t`Save as template`}>
											<ActionIcon
												data-testid="chat-history-message-save-as-template-button"
												variant="subtle"
												color="gray"
												onClick={() => onSaveAsTemplate(message.content)}
											>
												<BookmarkSimple size={20} />
											</ActionIcon>
										</Tooltip>
									)}

									{/* Info button for citations */}
									{message?.metadata?.length > 0 &&
										message?.metadata?.some(
											(item) => item.type === "citation",
										) && (
											<ReferencesIconButton
												showCitations={isSelected}
												setShowCitations={(show) => {
													if (setReferenceIds) {
														setReferenceIds(
															show
																? [...(referenceIds || []), message.id]
																: (referenceIds || []).filter(
																		(id) => id !== message.id,
																	),
														);
													}
												}}
											/>
										)}
								</Group>
							</Group>
						}
					>
						<Markdown
							className="prose-sm"
							content={message.content}
							components={markdownComponents}
							footnoteLabel={t`Sources`}
							footnoteIdPrefix={`msg-${message.id}-`}
						/>
						{portalStartLink ? (
							<Box
								mt="sm"
								className="w-fit p-2"
								style={{ backgroundColor: "var(--app-surface)" }}
								data-testid="assistant-portal-link-qr"
							>
								<QRCode
									value={portalStartLink}
									href={portalStartLink}
									className="h-24 w-24"
								/>
							</Box>
						) : null}

						{/* Show citations inside the chat bubble when toggled */}
						<Collapse in={isSelected} transitionDuration={200}>
							<Divider className="my-7" />
							<div className="my-3">
								{message?.metadata?.length > 0 &&
									message?.metadata?.some(
										(item) => item.type === "citation",
									) && (
										<References
											metadata={message.metadata}
											projectId={projectId}
										/>
									)}
							</div>
						</Collapse>
					</ChatMessage>
				)}
			</>
		);
	}

	if (message.role === "dembrane") {
		if (message.content === "searched") {
			return (
				<Box className="flex justify-start">
					<SourcesSearched />
				</Box>
			);
		}
		const note = contextNoteOf(message.content);
		if (note) {
			return (
				// biome-ignore lint/a11y/useValidAriaRole: role is a component prop for styling, not an ARIA attribute
				<ChatMessage key={message.id} role="dembrane" section={section}>
					<ContextNoteText note={note} />
				</ChatMessage>
			);
		}
	}
	if (message?._original?.added_conversations?.length > 0) {
		const conversations = message?._original?.added_conversations
			.map((conv: string | ProjectChatMessageConversation1) =>
				typeof conv === "object" && conv !== null
					? (conv as ProjectChatMessageConversation1).conversation_id
					: null,
			)
			.filter((conv) => conv != null);
		return conversations.length > 0 ? (
			// biome-ignore lint/a11y/useValidAriaRole: role is a component prop for styling, not an ARIA attribute
			<ChatMessage key={message.id} role="dembrane" section={section}>
				<Group gap="xs" align="baseline">
					<Text size="xs" c="dimmed">
						<Trans>Context added:</Trans>
					</Text>
					<ConversationLinks
						conversations={conversations as unknown as Conversation[]}
						color="var(--app-text)"
						hoverUnderlineColor={MODE_COLORS.deep_dive.primary}
					/>
				</Group>
			</ChatMessage>
		) : null;
	}

	return null;
};

/** Said when a reply was sent with less than the whole chat, so the host can weigh the answer. */
const ContextNoteText = ({ note }: { note: ContextNote }) => (
	<Stack gap={2} {...testId("chat-context-note")}>
		{note.summarized > 0 && (
			<Text size="xs" c="dimmed">
				<Plural
					value={note.summarized}
					one="To fit this chat, # conversation was read as a summary, without its exact words."
					other="To fit this chat, # conversations were read as summaries, without their exact words."
				/>
			</Text>
		)}
		{note.omitted > 0 && (
			<Text size="xs" c="dimmed">
				<Plural
					value={note.omitted}
					one="# conversation did not fit and was left out."
					other="# conversations did not fit and were left out."
				/>
			</Text>
		)}
		{note.earlier > 0 && (
			<Text size="xs" c="dimmed">
				<Trans>Only the latest messages of this chat were read.</Trans>
			</Text>
		)}
	</Stack>
);
