import { useAutoAnimate } from "@formkit/auto-animate/react";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Modal, Stack, Title } from "@mantine/core";

import { useDisclosure } from "@mantine/hooks";
import { CloudWarningIcon, WifiSlashIcon } from "@phosphor-icons/react";
import { type PropsWithChildren, useEffect, useMemo, useRef } from "react";
import { TipBanner } from "@/components/common/TipBanner";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { testId } from "@/lib/testUtils";
import {
	combineUserChunks,
	useConversationChunksQuery,
	useConversationRepliesQuery,
} from "@/portal/components/conversation/queries";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { EchoReplyMessage } from "./EchoReplyMessage";
import SystemMessage from "./SystemMessage";
import UserChunkMessage from "./UserChunkMessage";

export const ConversationMessages = ({
	projectId,
	conversationId,
	viewResponses = false,
	children,
	interleaveMessages = true,
	isAnonymized = false,
	connectionHealthy = true,
	mode = "audio",
}: PropsWithChildren<{
	projectId: string;
	conversationId: string;
	viewResponses?: boolean;
	interleaveMessages?: boolean;
	isAnonymized?: boolean;
	/** From the recording screen's liveness ping. */
	connectionHealthy?: boolean;
	mode?: "audio" | "text";
}>) => {
	const [ref] = useAutoAnimate();
	const [chatRef] = useAutoAnimate();
	const bottomRef = useRef<HTMLDivElement>(null);

	const projectQuery = useParticipantProjectById(projectId);
	const chunksQuery = useConversationChunksQuery(projectId, conversationId);
	const repliesQuery = useConversationRepliesQuery(projectId, conversationId);
	const isOnline = useOnlineStatus();
	// A single Talk card ends on `---` (talkCards.ts): no rule under it here.
	const description = (
		projectQuery.data?.default_conversation_description ?? ""
	)
		.trim()
		.replace(/\n[ \t]*---$/, "")
		.trim();

	const combinedMessages = useMemo(() => {
		const userChunks = (chunksQuery.data ?? []).map((chunk) => ({
			data: chunk,
			timestamp: new Date(chunk.timestamp),
			type: "user_chunk" as const,
		}));

		const replies = (repliesQuery.data ?? [])
			.filter((m) => ["assistant_reply"].includes(m.type ?? ""))
			.map((m) => ({
				data: m,
				timestamp: new Date(m.date_created ?? ""),
				type: "assistant_chunk" as const,
			}));

		const allMessages = [...userChunks, ...replies].sort(
			(a, b) => a.timestamp.getTime() - b.timestamp.getTime(),
		);

		const combinedResult = [];
		let currentUserChunks = [];

		for (let i = 0; i < allMessages.length; i++) {
			const message = allMessages[i];
			if (message.type === "user_chunk") {
				currentUserChunks.push(message);
			} else {
				if (currentUserChunks.length > 0) {
					if (currentUserChunks.length > 1) {
						combinedResult.push(combineUserChunks(currentUserChunks));
					} else {
						combinedResult.push(currentUserChunks[0]);
					}
					currentUserChunks = [];
				}
				combinedResult.push(message);
			}
		}
		if (currentUserChunks.length > 0) {
			if (currentUserChunks.length > 1) {
				combinedResult.push(combineUserChunks(currentUserChunks));
			} else {
				combinedResult.push(currentUserChunks[0]);
			}
		}

		return combinedResult;
	}, [chunksQuery.data, repliesQuery.data]);

	const [opened, { open, close }] = useDisclosure(false);

	useEffect(() => {
		if (interleaveMessages && bottomRef.current) {
			bottomRef.current.scrollIntoView();
		}
	}, [interleaveMessages]);

	return (
		<Stack ref={ref} className="max-h-full">
			{/* Always, so nothing above the conversation moves as recording
			    starts, pauses or resumes. */}
			<Title order={2} mt="sm" {...testId("portal-conversation-title")}>
				{projectQuery.data?.default_conversation_title?.trim() || (
					<Trans>Welcome</Trans>
				)}
			</Title>

			{/* Audio waits on this device until the server has it, so neither
			    being offline nor a server that stops answering is a reason to stop
			    or reload. Typed text isn't kept. Offline says it all; the server
			    line is only for when the device is online. */}
			{!isOnline ? (
				mode === "audio" ? (
					<TipBanner
						icon={WifiSlashIcon}
						message={t`You seem to be offline, but keep going: your audio is saved on this device and will send once you're back online.`}
						color="yellow"
					/>
				) : (
					<TipBanner
						icon={WifiSlashIcon}
						message={t`You seem to be offline, please check your internet connection`}
						tipLabel={t`Tip`}
						color="yellow"
					/>
				)
			) : (
				!connectionHealthy && (
					<TipBanner
						icon={CloudWarningIcon}
						message={t`We're having trouble reaching our server, but keep going: your audio is saved on this device and will send once we reconnect.`}
						color="yellow"
					/>
				)
			)}

			{projectQuery.data && (
				<Stack ref={chatRef} pt="xs" pb="xl">
					{/* The host's page content comes first; the recording guidance always follows,
					    so a participant knows to keep the screen on. StageScroll pads the sides,
					    so the messages do not. */}
					<div {...testId("portal-conversation-description")}>
						{description && (
							<SystemMessage markdown={description} className="px-0" />
						)}
						<SystemMessage
							markdown={
								mode === "text"
									? isAnonymized
										? t`Please type your response in the box below. You may also choose to record your response by clicking the microphone icon.
Incognito mode replaces detected personal details in the transcript.`
										: t`Please type your response in the box below. You may also choose to record your response by clicking the microphone icon.`
									: isAnonymized
										? t`Please record your response by clicking the "Record" button below. You may also choose to respond in text by clicking the text icon.
**Please keep this screen lit up**
(locked screen = not recording).
Incognito mode replaces detected personal details in the transcript. No one can listen back to the recording in dembrane.`
										: t`Please record your response by clicking the "Record" button below. You may also choose to respond in text by clicking the text icon.
**Please keep this screen lit up**
(locked screen = not recording)`
							}
							className="px-0"
						/>
					</div>

					{children}

					{interleaveMessages ? (
						<Stack gap="sm">
							{combinedMessages.map((message, index) => (
								<div key={message.data.id || `message-${index}`}>
									{message.type === "user_chunk" ? (
										<UserChunkMessage chunk={message.data} />
									) : (
										<EchoReplyMessage
											message={message.data as unknown as ConversationReply}
											className={
												index !== combinedMessages.length - 1 ? "border-b" : ""
											}
										/>
									)}
								</div>
							))}
						</Stack>
					) : viewResponses ? (
						<div
							className="flex justify-end"
							{...testId("portal-view-responses-inline")}
						>
							<Stack gap="sm">
								{chunksQuery.data
									?.sort(
										(a, b) =>
											new Date(a.timestamp).getTime() -
											new Date(b.timestamp).getTime(),
									)
									.map((chunk, index) => (
										<div
											key={chunk.id}
											{...testId(`portal-view-responses-chunk-${index}`)}
										>
											<UserChunkMessage chunk={chunk} />
										</div>
									))}
							</Stack>
						</div>
					) : (
						<>
							{chunksQuery.data && chunksQuery.data.length > 0 && (
								<div className="flex justify-end">
									<Button
										variant="transparent"
										onClick={open}
										{...testId("portal-view-responses-button")}
									>
										<Trans>View your responses</Trans>
									</Button>
								</div>
							)}
							<Modal
								opened={opened}
								onClose={close}
								size="lg"
								padding="xl"
								title={t`Your responses`}
								{...testId("portal-view-responses-modal")}
							>
								<div {...testId("portal-view-responses-modal-content")}>
									<Stack gap="sm">
										{chunksQuery.data
											?.sort(
												(a, b) =>
													new Date(a.timestamp).getTime() -
													new Date(b.timestamp).getTime(),
											)
											.map((chunk, index) => (
												<div
													key={chunk.id}
													{...testId(
														`portal-view-responses-modal-chunk-${index}`,
													)}
												>
													<UserChunkMessage chunk={chunk} />
												</div>
											))}
									</Stack>
								</div>
							</Modal>
						</>
					)}

					<div ref={bottomRef} className={viewResponses ? "" : "hidden"} />
				</Stack>
			)}
		</Stack>
	);
};
