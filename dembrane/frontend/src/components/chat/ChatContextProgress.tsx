import { t } from "@lingui/core/macro";
import { Plural } from "@lingui/react/macro";
import { Box, Progress, Skeleton, Text, Tooltip } from "@mantine/core";
import { testId } from "@/lib/testUtils";
import { capitalize } from "@/lib/utils";
import { useProjectChatContext } from "./hooks";

export const ChatContextProgress = ({ chatId }: { chatId: string }) => {
	const chatContextQuery = useProjectChatContext(chatId);

	if (chatContextQuery.isLoading) {
		return (
			<Skeleton
				height={8}
				style={{
					width: "100%",
				}}
			/>
		);
	}

	const conversationsAlreadyAdded = chatContextQuery.data?.conversations
		.filter((c) => c.locked)
		.sort((a, b) => b.token_usage - a.token_usage);

	const conversationsToBeAdded = chatContextQuery.data?.conversations
		.filter((c) => !c.locked)
		.sort((a, b) => b.token_usage - a.token_usage);

	// Dark teal for locked conversations, lighter for new/to be added
	const lockedColor = "primary.5";
	const newColor = "primary.3";
	// A conversation a reply reads as its summary takes little room: marked, so the bar
	// being full is not mistaken for every transcript being read.
	const summaryColor = "yellow.5";
	const summarized = new Set(
		chatContextQuery.data?.summarized_conversation_ids ?? [],
	);
	const omittedCount =
		chatContextQuery.data?.omitted_conversation_ids?.length ?? 0;
	const labelOf = (m: {
		conversation_id: string;
		conversation_participant_name?: string;
		token_usage: number;
	}) =>
		summarized.has(m.conversation_id)
			? t`${m.conversation_participant_name ?? ""} - read as a summary`
			: `${m.conversation_participant_name} - ${Math.ceil(m.token_usage * 100)}%`;

	return (
		<Box>
			<Progress.Root size={8}>
				{conversationsAlreadyAdded?.map((m) => (
					<Tooltip key={m.conversation_id} label={labelOf(m)}>
						<Progress.Section
							value={m.token_usage * 100}
							color={
								summarized.has(m.conversation_id) ? summaryColor : lockedColor
							}
							mr="1px"
						/>
					</Tooltip>
				))}

				{conversationsToBeAdded?.map((m) => (
					<Tooltip key={m.conversation_id} label={labelOf(m)}>
						<Progress.Section
							value={m.token_usage * 100}
							color={
								summarized.has(m.conversation_id) ? summaryColor : newColor
							}
							mr="1px"
						/>
					</Tooltip>
				))}

				{chatContextQuery.data?.messages.map((m, idx) => (
					<Tooltip
						key={`message-${m.role}-${idx}`}
						label={t`Messages from ${capitalize(m.role)} - ${Math.ceil(m.token_usage * 100)}%`}
					>
						<Progress.Section value={m.token_usage * 100} color="gray.5" />
					</Tooltip>
				))}
			</Progress.Root>
			{summarized.size > 0 && (
				<Text
					size="xs"
					c="dimmed"
					mt={4}
					{...testId("chat-context-summarized")}
				>
					<Plural
						value={summarized.size}
						one="# conversation will be read as a summary, without its exact words."
						other="# conversations will be read as summaries, without their exact words."
					/>
				</Text>
			)}
			{omittedCount > 0 && (
				<Text size="xs" c="dimmed" mt={4} {...testId("chat-context-omitted")}>
					<Plural
						value={omittedCount}
						one="# conversation will be left out."
						other="# conversations will be left out."
					/>
				</Text>
			)}
		</Box>
	);
};
