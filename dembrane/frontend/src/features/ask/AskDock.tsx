import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Button, Group, Text, Tooltip } from "@mantine/core";
import {
	ArrowLeftIcon,
	ChatCircleDotsIcon,
	ClockCounterClockwiseIcon,
	PlusIcon,
	XIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import {
	NewChat,
	ProjectChatsSection,
} from "@/routes/project/chat/NewChatRoute";
import classes from "./AskDock.module.css";
import { selectionAttachment } from "./attachment";
import { useProjectAsk } from "./ProjectAsk";

const Thread = lazy(() =>
	import("@/components/chat/AgenticChatPanel").then((module) => ({
		default: module.AgenticChatPanel,
	})),
);

export default function AskDock({
	projectId,
	visible,
}: {
	projectId: string;
	visible: boolean;
}) {
	const { workspaceId = "" } = useParams();
	const { pathname } = useLocation();
	const ask = useProjectAsk();
	const [thread, setThread] = useState<{
		id: string;
		initialMessage?: string;
	} | null>(null);
	const [history, setHistory] = useState(false);
	const client = useQueryClient();
	const { selection, forget } = ask;
	const attachment = useMemo(
		() =>
			selection
				? selectionAttachment(projectId, selection, forget, client)
				: undefined,
		[projectId, selection, forget, client],
	);
	useEffect(() => {
		if (selection) setHistory(false);
	}, [selection]);
	const root = useRef<HTMLElement>(null);
	const close = useRef<HTMLButtonElement>(null);
	const onMap = pathname.endsWith("/present/map");
	const inReport = pathname.endsWith("/report/map");
	const section = <div ref={ask.mount} className={classes.context} />;
	const open = (id: string, initialMessage?: string) => {
		setThread({ id, initialMessage });
		setHistory(false);
	};
	useEffect(() => {
		if (!visible) return;
		const origin = document.activeElement;
		close.current?.focus({ preventScroll: true });
		return () => {
			if (
				origin instanceof HTMLElement &&
				origin.isConnected &&
				root.current?.contains(document.activeElement)
			)
				origin.focus({ preventScroll: true });
		};
	}, [visible]);
	return (
		<aside
			className={classes.root}
			ref={root}
			aria-label={t`Ask`}
			onKeyDown={(event) => {
				if (
					event.key === "Escape" &&
					!event.defaultPrevented &&
					!event.nativeEvent.isComposing &&
					event.currentTarget.contains(event.target as Node)
				) {
					event.stopPropagation();
					if (history) setHistory(false);
					else ask.close();
				}
			}}
		>
			<header className={classes.top}>
				<Group gap="xs" wrap="nowrap">
					<ChatCircleDotsIcon size={20} aria-hidden />
					<Text size="lg">
						<Trans>Ask</Trans>
					</Text>
				</Group>
				<Group gap={4} wrap="nowrap">
					{history ? (
						<Button
							leftSection={<ArrowLeftIcon aria-hidden size={16} />}
							size="xs"
							color="gray"
							variant="subtle"
							onClick={() => setHistory(false)}
						>
							<Trans>Back</Trans>
						</Button>
					) : (
						<Button
							leftSection={<ClockCounterClockwiseIcon aria-hidden size={16} />}
							size="xs"
							color="gray"
							variant="subtle"
							onClick={() => setHistory(true)}
						>
							<Trans>History</Trans>
						</Button>
					)}
					{(thread || history) && (
						<Tooltip label={t`New chat`}>
							<ActionIcon
								size="lg"
								variant="subtle"
								color="gray"
								aria-label={t`New chat`}
								onClick={() => {
									if (selection) forget(selection);
									setThread(null);
									setHistory(false);
								}}
							>
								<PlusIcon aria-hidden size={18} />
							</ActionIcon>
						</Tooltip>
					)}
					<Tooltip label={t`Close Ask`}>
						<ActionIcon
							size="lg"
							variant="subtle"
							color="gray"
							ref={close}
							aria-label={t`Close Ask`}
							onClick={ask.close}
						>
							<XIcon aria-hidden size={18} />
						</ActionIcon>
					</Tooltip>
				</Group>
			</header>
			<div
				hidden={history}
				className={classes.body}
				data-thread={!!thread || undefined}
			>
				{thread ? (
					<>
						<div className={classes.thread}>
							<Suspense fallback={<BeautifulLoading />}>
								<Thread
									projectId={projectId}
									chatId={thread.id}
									dock={{ ...thread, attachment }}
									key={thread.id}
								/>
							</Suspense>
						</div>
						{(onMap || inReport) && (
							<details className={classes.inThread}>
								<summary>
									<Trans>Explore this Map</Trans>
								</summary>
								{section}
							</details>
						)}
					</>
				) : (
					<NewChat
						dock={{
							attachment,
							context: section,
							onOpen: open,
							showActions: !onMap,
						}}
					/>
				)}
			</div>
			{history && (
				<div className={classes.body}>
					<ProjectChatsSection
						projectId={projectId}
						workspaceId={workspaceId}
						onAgenticChat={(id) => {
							if (selection) forget(selection);
							open(id);
						}}
					/>
				</div>
			)}
		</aside>
	);
}
