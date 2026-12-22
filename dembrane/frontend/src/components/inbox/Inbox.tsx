import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Avatar,
	Badge,
	Box,
	Button,
	Center,
	Drawer,
	Group,
	Indicator,
	Loader,
	ScrollArea,
	Skeleton,
	Stack,
	Tabs,
	Text,
	UnstyledButton,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { BellIcon, CaretDown, CaretUp, CheckIcon } from "@phosphor-icons/react";
import { formatRelative } from "date-fns";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInView } from "react-intersection-observer";
import { roles } from "@/colors";
import { AnnouncementItem } from "@/components/announcement/AnnouncementItem";
import {
	useMarkAsReadMutation as useAnnouncementMarkAsReadMutation,
	useMarkAsUnreadMutation as useAnnouncementMarkAsUnreadMutation,
	useMarkAllAsReadMutation as useAnnouncementsMarkAllAsReadMutation,
	useInfiniteAnnouncements,
	useUnreadAnnouncements,
} from "@/components/announcement/hooks";
import { useProcessedAnnouncements } from "@/components/announcement/hooks/useProcessedAnnouncements";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useLanguage } from "@/hooks/useLanguage";
import {
	isUrgentSupport,
	type NotificationRow,
	resolveNotificationHref,
	useMarkAllNotificationsRead,
	useMarkNotificationRead,
	useNotifications,
	useUnreadNotificationCount,
} from "@/hooks/useNotifications";
import { avatarUrl } from "@/lib/avatar";
import { testId } from "@/lib/testUtils";

/**
 * Unified Inbox drawer — single entry point in the header.
 *
 * Replaces the separate announcement icon + notifications icon pair with
 * one bell that opens a two-tab drawer:
 *
 *   For you        Personal notifications — events that target this user
 *                  specifically (workspace added, role changed, report
 *                  ready, destructive events). Severity styling is driven
 *                  by `_SEVERITY_BY_EVENT` in
 *                  `server/dembrane/notifications.py`.
 *
 *   Announcements  Admin broadcasts — existing `announcement` collection.
 *                  Never action-required, never destructive by design.
 *
 * The unread badge sums both streams so users only track one number.
 * "Mark all read" applies to the active tab so users don't nuke
 * announcements when they meant to clear notifications (or vice versa).
 */
export const Inbox = () => {
	const [opened, { open, close }] = useDisclosure(false);
	const [activeTab, setActiveTab] = useState<"for-you" | "announcements">(
		"for-you",
	);
	const navigate = useI18nNavigate();
	const { language } = useLanguage();

	const { data: notifications = [], isLoading: loadingNotifs } =
		useNotifications();
	const { data: unreadNotifs = 0 } = useUnreadNotificationCount();
	const markNotifRead = useMarkNotificationRead();
	const markAllNotifsRead = useMarkAllNotificationsRead();

	const { ref: loadMoreRef, inView } = useInView();
	const {
		data: announcementsData,
		fetchNextPage,
		hasNextPage,
		isFetchingNextPage,
		isLoading: loadingAnnouncements,
	} = useInfiniteAnnouncements({
		enabled: opened,
		options: { initialLimit: 10 },
	});
	const { data: unreadAnnouncements = 0 } = useUnreadAnnouncements();
	const markAnnouncementRead = useAnnouncementMarkAsReadMutation();
	const markAnnouncementUnread = useAnnouncementMarkAsUnreadMutation();
	const markAllAnnouncementsRead = useAnnouncementsMarkAllAsReadMutation();

	const allAnnouncements =
		announcementsData?.pages.flatMap(
			(page) => (page as { announcements: Announcement[] }).announcements,
		) ?? [];
	const processedAnnouncements = useProcessedAnnouncements(
		allAnnouncements,
		language,
	);
	const unreadAnnouncementRows = useMemo(
		() => processedAnnouncements.filter((a) => !a.read),
		[processedAnnouncements],
	);
	const readAnnouncementRows = useMemo(
		() => processedAnnouncements.filter((a) => a.read),
		[processedAnnouncements],
	);

	// Infinite-scroll sentinel. Fire-and-forget inside useEffect so the
	// fetch doesn't run during render (which caused max-depth churn on
	// the Announcements tab in the 2026-04-23 audit).
	useEffect(() => {
		if (inView && hasNextPage && !isFetchingNextPage) {
			fetchNextPage();
		}
	}, [inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

	const totalUnread = unreadNotifs + unreadAnnouncements;

	const handleNotificationClick = (row: NotificationRow) => {
		if (!row.read) markNotifRead.mutate(row.id);
		const href = resolveNotificationHref(row);
		if (href) {
			navigate(href);
			close();
		}
	};

	const handleMarkRead = (row: NotificationRow) => {
		if (!row.read) markNotifRead.mutate(row.id);
	};

	const handleMarkAllReadForActiveTab = () => {
		if (activeTab === "for-you") {
			markAllNotifsRead.mutate();
		} else {
			markAllAnnouncementsRead.mutate();
		}
	};

	const markAllPending =
		activeTab === "for-you"
			? markAllNotifsRead.isPending
			: markAllAnnouncementsRead.isPending;

	return (
		<>
			<Indicator
				inline
				size={18}
				offset={4}
				color="primary"
				label={totalUnread > 0 ? totalUnread : undefined}
				disabled={totalUnread === 0}
				withBorder
			>
				<ActionIcon
					data-testid="inbox-inbox-button"
					variant="transparent"
					color="gray"
					onClick={open}
					aria-label={t`Inbox`}
				>
					<BellIcon size={20} />
				</ActionIcon>
			</Indicator>

			<Drawer
				opened={opened}
				onClose={close}
				position="right"
				padding="lg"
				size="md"
				title={
					<Group gap="sm" justify="space-between" w="100%">
						<Text size="lg">
							<Trans>Inbox</Trans>
						</Text>
						<Button
							data-testid="inbox-mark-all-read-button"
							variant="subtle"
							size="compact-xs"
							leftSection={<CheckIcon size={20} />}
							onClick={handleMarkAllReadForActiveTab}
							loading={markAllPending}
						>
							<Trans>Mark all read</Trans>
						</Button>
					</Group>
				}
			>
				<Tabs
					value={activeTab}
					onChange={(value) =>
						setActiveTab((value as "for-you" | "announcements") ?? "for-you")
					}
					variant="default"
					keepMounted={false}
				>
					<Tabs.List mb="sm">
						<Tabs.Tab
							data-testid="inbox-for-you-tab"
							value="for-you"
							rightSection={
								unreadNotifs > 0 ? (
									<Badge size="xs" variant="light" color="gray">
										{unreadNotifs}
									</Badge>
								) : null
							}
						>
							<Trans>For you</Trans>
						</Tabs.Tab>
						<Tabs.Tab
							data-testid="inbox-announcements-tab"
							value="announcements"
							rightSection={
								unreadAnnouncements > 0 ? (
									<Badge size="xs" variant="light" color="gray">
										{unreadAnnouncements}
									</Badge>
								) : null
							}
						>
							<Trans>Announcements</Trans>
						</Tabs.Tab>
					</Tabs.List>

					<Tabs.Panel value="for-you">
						<ScrollArea style={{ height: "calc(100vh - 180px)" }}>
							{loadingNotifs ? (
								<InboxSkeleton />
							) : notifications.length === 0 ? (
								<Text size="sm" c="dimmed" py="md">
									<Trans>You're all caught up.</Trans>
								</Text>
							) : (
								<Stack gap={0}>
									{notifications.map((row) => (
										<NotificationRowItem
											key={row.id}
											row={row}
											onClick={() => handleNotificationClick(row)}
											onMarkRead={() => handleMarkRead(row)}
										/>
									))}
								</Stack>
							)}
						</ScrollArea>
					</Tabs.Panel>

					<Tabs.Panel value="announcements">
						<ScrollArea style={{ height: "calc(100vh - 180px)" }}>
							{loadingAnnouncements ? (
								<InboxSkeleton />
							) : processedAnnouncements.length === 0 ? (
								<Text size="sm" c="dimmed" py="md">
									<Trans>Nothing from dembrane right now.</Trans>
								</Text>
							) : (
								<Stack gap={0}>
									{unreadAnnouncementRows.map((a, index) => (
										<AnnouncementItem
											key={a.id}
											announcement={a}
											onMarkAsRead={(id) =>
												markAnnouncementRead.mutate({ announcementId: id })
											}
											onMarkAsUnread={(id, activityIds) =>
												markAnnouncementUnread.mutate({
													activityIds,
													announcementId: id,
												})
											}
											index={index}
										/>
									))}
									{readAnnouncementRows.map((a, index) => (
										<AnnouncementItem
											key={a.id}
											announcement={a}
											onMarkAsRead={(id) =>
												markAnnouncementRead.mutate({ announcementId: id })
											}
											onMarkAsUnread={(id, activityIds) =>
												markAnnouncementUnread.mutate({
													activityIds,
													announcementId: id,
												})
											}
											index={index}
										/>
									))}
									{isFetchingNextPage && (
										<Center py="md">
											<Loader size="xs" />
										</Center>
									)}
									<div ref={loadMoreRef} />
								</Stack>
							)}
						</ScrollArea>
					</Tabs.Panel>
				</Tabs>
			</Drawer>
		</>
	);
};

/** Rows still loading: the shape of three notifications. */
function InboxSkeleton() {
	return (
		<Stack gap="md" py="sm">
			{[0, 1, 2].map((i) => (
				<Group key={i} gap="sm" wrap="nowrap" align="flex-start">
					<Skeleton height={26} circle />
					<Stack gap="xs" style={{ flex: 1 }}>
						<Skeleton height={14} width="70%" />
						<Skeleton height={12} width="40%" />
					</Stack>
				</Group>
			))}
		</Stack>
	);
}

/**
 * Render inline **bold** markers as <strong>. Notifications come from
 * the server with markdown-style emphasis (e.g. "Added to **Workspace
 * X**"); before this helper the raw asterisks were showing through.
 * Kept tiny on purpose — a full markdown parser is overkill for one
 * line of text, and inline pasting of arbitrary HTML is a no-go.
 */
function renderInlineMarkdown(text: string): React.ReactNode {
	if (!text) return null;
	const parts = text.split(/(\*\*[^*]+\*\*)/g);
	return parts.map((part, i) => {
		if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
			return (
				// biome-ignore lint/suspicious/noArrayIndexKey: parts array is derived from a static text split and never reorders
				<strong key={i}>{part.slice(2, -2)}</strong>
			);
		}
		return (
			// biome-ignore lint/suspicious/noArrayIndexKey: parts array is derived from a static text split and never reorders
			<span key={i}>{part}</span>
		);
	});
}

function NotificationRowItem({
	row,
	onClick,
	onMarkRead,
}: {
	row: NotificationRow;
	onClick: () => void;
	onMarkRead: () => void;
}) {
	const createdLabel = row.created_at
		? formatRelative(new Date(row.created_at), new Date())
		: "";
	const isDestructive = row.severity === "destructive";
	const isActionRequired = row.severity === "action_required" && !row.read;
	const important = isUrgentSupport(row);
	// A message longer than its two lines gets the Announcements tab's Show more. Measured
	// whenever the clamped text is laid out: the drawer opens after the row mounts.
	const [showMore, setShowMore] = useState(false);
	const [overflows, setOverflows] = useState(false);
	const messageRef = useRef<HTMLParagraphElement>(null);
	useEffect(() => {
		const el = messageRef.current;
		if (!el || showMore || !row.message) return;
		const check = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
		check();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(check);
		observer.observe(el);
		return () => observer.disconnect();
	}, [row.message, showMore]);

	// Clicking the row fires `onClick` (mark-read + navigate when there's
	// an action). Notifications without a navigation target (matrix §6
	// "silent rejection", e.g. status info) used to render as a disabled
	// button — impossible to mark read. Now the row is always clickable
	// and falls back to a plain mark-read when there's no action.
	return (
		<UnstyledButton
			data-testid="notification-row-item-mark-as-read-button"
			onClick={onClick}
			style={{
				// An unread support notice: the whole row takes the peach tint until it is read.
				...(important && { background: roles.warningTint }),
				borderBottom: "1px solid var(--app-rule-color)",
				cursor: "pointer",
				display: "block",
				padding: "var(--mantine-spacing-sm) var(--mantine-spacing-xs)",
			}}
		>
			<Group
				gap="sm"
				wrap="nowrap"
				align="flex-start"
				style={{ position: "relative" }}
			>
				{/* Explicit mark-read on unread rows. Clicking the row already
				    fires onClick which marks read + (optionally) navigates,
				    but this gives a keyboard/touch target that means "just
				    clear it, don't take me anywhere" — matters when the row
				    has a navigation target the user doesn't want to follow. */}
				{!row.read && (
					<ActionIcon
						data-testid="notification-row-item-mark-as-read-e-stop-propagation-button"
						variant="subtle"
						color="gray"
						aria-label={t`Mark as read`}
						onClick={(e) => {
							e.stopPropagation();
							onMarkRead();
						}}
						style={{
							position: "absolute",
							right: 0,
							top: 0,
						}}
					>
						<CheckIcon size={20} />
					</ActionIcon>
				)}
				{row.actor_user_id ? (
					<Avatar src={avatarUrl(row.actor_avatar, 48)} size="sm" radius="xl">
						{(row.actor_name || "?").slice(0, 2).toUpperCase()}
					</Avatar>
				) : (
					<Avatar size="sm" color={isDestructive ? "red" : "gray"}>
						<BellIcon size={16} />
					</Avatar>
				)}

				<Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
					<Group gap="xs" align="center" wrap="nowrap">
						<Text size="sm" lineClamp={1}>
							{renderInlineMarkdown(row.title)}
						</Text>
						{!row.read && (
							<Box
								style={{
									background: isDestructive
										? "var(--app-danger)"
										: "var(--app-action)",
									borderRadius: "50%",
									flexShrink: 0,
									height: 8,
									width: 8,
								}}
								aria-label={t`Unread`}
							/>
						)}
						{important ? (
							<Badge
								size="xs"
								style={{
									background: "var(--app-surface)",
									color: roles.warning,
								}}
							>
								<Trans>Important</Trans>
							</Badge>
						) : (
							isActionRequired && (
								<Badge size="xs" color="yellow" variant="light">
									<Trans>Action needed</Trans>
								</Badge>
							)
						)}
					</Group>
					{row.scope && (
						<Text size="xs" c="dimmed" lineClamp={1}>
							{row.scope}
						</Text>
					)}
					{row.message && (
						<Text
							size="xs"
							c="dimmed"
							lineClamp={showMore ? undefined : 2}
							ref={messageRef}
						>
							{renderInlineMarkdown(row.message)}
						</Text>
					)}
					{(overflows || showMore) && (
						<Group>
							<Button
								variant="subtle"
								color="gray"
								size="xs"
								rightSection={
									showMore ? <CaretUp size={16} /> : <CaretDown size={16} />
								}
								// Reading on is neither opening the notice nor marking it read.
								onClick={(e) => {
									e.stopPropagation();
									setShowMore((v) => !v);
								}}
								{...testId("notification-show-more-button")}
							>
								{showMore ? <Trans>Show less</Trans> : <Trans>Show more</Trans>}
							</Button>
						</Group>
					)}
					{createdLabel && (
						<Text size="xs" c="dimmed">
							{createdLabel}
						</Text>
					)}
				</Stack>
			</Group>
		</UnstyledButton>
	);
}
