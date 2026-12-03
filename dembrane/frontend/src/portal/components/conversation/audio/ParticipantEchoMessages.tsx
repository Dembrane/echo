import type { Message } from "@ai-sdk/react";
import { t } from "@lingui/core/macro";
import { Stack, Text } from "@mantine/core";
import clsx from "clsx";
import { Markdown } from "@/components/common/Markdown";
import { testId } from "@/lib/testUtils";
import { EchoErrorAlert } from "./EchoErrorAlert";

type ParticipantEchoMessagesProps = {
	echoMessages: Message[];
	isLoading: boolean;
	status: string;
	error: Error | undefined;
};

/**
 * The Explore replies, set as open text on the Stage. The Channel already carries the
 * logo, so a reply has no mark of its own. The newest reply reads largest.
 */
export const ParticipantEchoMessages = ({
	echoMessages,
	isLoading,
	status,
	error,
}: ParticipantEchoMessagesProps) => {
	// User messages render nothing.
	const lastReplyIndex = echoMessages
		.map((m) => m.role)
		.lastIndexOf("assistant");
	const thinking = status !== "streaming" && status !== "ready" && !error;

	return (
		<Stack gap="xl" py="md" {...testId("portal-explore-messages-container")}>
			{echoMessages.map((message, index) =>
				message.role === "assistant" ? (
					<div
						key={message.id}
						className={clsx(
							"prose max-w-none",
							index === lastReplyIndex && !thinking
								? "prose-lg md:prose-xl"
								: "text-[var(--app-muted)]",
							index === echoMessages.length - 1 && isLoading && "animate-pulse",
						)}
						{...testId(`portal-explore-message-${index}`)}
					>
						<Markdown content={message.content} />
					</div>
				) : null,
			)}
			{echoMessages.length > 0 && thinking && (
				<Text
					size="lg"
					c="dimmed"
					className="animate-pulse"
					{...testId("portal-explore-thinking")}
				>
					{t`Thinking...`}
				</Text>
			)}

			{error && <EchoErrorAlert error={error} />}
		</Stack>
	);
};
