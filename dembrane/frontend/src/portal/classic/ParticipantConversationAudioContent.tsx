import { useChat } from "@ai-sdk/react";
import { Trans } from "@lingui/react/macro";
import { Box, Group, Paper, Text } from "@mantine/core";
import { useLocalStorage } from "@mantine/hooks";
import { SealCheckIcon } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import {
	Link,
	useOutletContext,
	useParams,
	useSearchParams,
} from "react-router";
import { API_BASE_URL } from "@/config";
import { useLanguage } from "@/hooks/useLanguage";
import { useLoadNotification } from "@/hooks/useLoadNotification";
import {
	clearParticipantToken,
	isParticipantTokenRejection,
	participantTokenHeaders,
} from "@/lib/participantToken";
import { AiUnavailableText } from "@/portal/components/AiUnavailable";
import {
	useConversationQuery,
	useConversationRepliesQuery,
} from "@/portal/components/conversation/queries";
import { useConversationArtefacts } from "@/portal/components/verify/hooks";
import { VerifiedArtefactsList } from "@/portal/components/verify/VerifiedArtefactsList";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { ConversationMessages } from "./ConversationMessages";
import { ParticipantEchoMessages } from "./ParticipantEchoMessages";

const VERIFICATION_BANNER_THRESHOLD_SECONDS = 60;

type OutletContextType = {
	/** From the recording screen's liveness ping. */
	connectionHealthy?: boolean;
	recordingTime: number;
};

export const ParticipantConversationAudioContent = () => {
	const echoRef = useRef(false);
	const scrollTargetRef = useRef<HTMLDivElement>(null);
	const { iso639_1 } = useLanguage();

	const { projectId, conversationId } = useParams();
	const [searchParams, setSearchParams] = useSearchParams();
	const { connectionHealthy, recordingTime } =
		useOutletContext<OutletContextType>();
	const projectQuery = useParticipantProjectById(projectId ?? "");
	const conversationQuery = useConversationQuery(projectId, conversationId);
	const [_isRefineDisabled, _setIsRefineDisabled, removeValue] =
		useLocalStorage({
			defaultValue: false,
			key: `refine_disabled_${conversationId}`,
		});

	const artefactsQuery = useConversationArtefacts(conversationId);
	const hasApprovedArtefacts = (artefactsQuery.data?.length ?? 0) > 0;
	const showVerificationBanner =
		!!projectQuery.data?.is_verify_on_finish_enabled &&
		!!projectQuery.data?.is_verify_enabled &&
		!hasApprovedArtefacts &&
		recordingTime >= VERIFICATION_BANNER_THRESHOLD_SECONDS;

	const aiUnavailable = projectQuery.data?.is_ai_available === false;

	const hasEchoParam = searchParams.get("echo") === "1";

	const repliesQuery = useConversationRepliesQuery(projectId, conversationId);

	const {
		messages: echoMessages,
		isLoading: echoIsLoading,
		status: echoStatus,
		error: echoError,
		handleSubmit,
		data: echoData,
	} = useChat({
		api: `${API_BASE_URL}/conversations/${conversationId}/get-reply`,
		body: { language: iso639_1 },
		experimental_prepareRequestBody() {
			return {
				language: iso639_1,
			};
		},
		headers: participantTokenHeaders(conversationId),
		initialMessages:
			repliesQuery.data?.map((msg) => ({
				content: msg.content_text ?? "",
				id: String(msg.id),
				role: msg.type === "assistant_reply" ? "assistant" : "user",
			})) ?? [],
		onError: (error) => {
			if (isParticipantTokenRejection(error)) {
				clearParticipantToken(conversationId);
			}
			console.error("onError", error);
			removeValue();
		},
		onFinish: () => {
			removeValue();
		},
	});

	// Handle load status notifications (shows toast when backend reports high load)
	const hasEchoContent =
		echoMessages.length > 0 &&
		echoMessages[echoMessages.length - 1]?.content?.length > 0;
	useLoadNotification({
		data: echoData,
		hasContent: hasEchoContent,
		isLoading: echoIsLoading,
	});

	const handleReply = async (e: React.MouseEvent<HTMLButtonElement>) => {
		try {
			setTimeout(() => {
				if (scrollTargetRef.current) {
					scrollTargetRef.current.scrollIntoView({ behavior: "smooth" });
				}
			}, 0);
			handleSubmit(e, { allowEmptySubmit: true });
		} catch (error) {
			console.error("Error during echo:", error);
		}
	};
	// end

	// Runs whenever ?echo=1 appears, not only on landing: with Explore on and Verify off the
	// button navigates to this same page, which stays mounted, so a landing-only effect never
	// sent the request and left the button disabled. The ref stops a double send before the
	// param is removed, and resets once it is gone so a later tap works.
	// biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the param only
	useEffect(() => {
		if (!hasEchoParam) {
			echoRef.current = false;
			return;
		}
		if (!echoRef.current) {
			echoRef.current = true;
			setTimeout(() => {
				const syntheticEvent = new MouseEvent(
					"click",
				) as unknown as React.MouseEvent<HTMLButtonElement>;

				handleReply(syntheticEvent);
			}, 100);
			// Remove the echo parameter from URL
			const newSearchParams = new URLSearchParams(searchParams);
			newSearchParams.delete("echo");
			setSearchParams(newSearchParams, { replace: true });
		}
	}, [hasEchoParam]);

	return (
		<>
			{projectQuery.data && conversationQuery.data && (
				<ConversationMessages
					interleaveMessages={false}
					projectId={projectId ?? ""}
					conversationId={conversationId ?? ""}
					isAnonymized={conversationQuery.data?.is_anonymized ?? false}
					connectionHealthy={connectionHealthy}
				/>
			)}

			<VerifiedArtefactsList
				conversationId={conversationId ?? ""}
				projectId={projectId ?? ""}
				projectLanguage={projectQuery.data?.language}
			/>

			{showVerificationBanner && !aiUnavailable && (
				<Box className="flex justify-end">
					<Paper
						component={Link}
						to="verify"
						p="md"
						my="md"
						style={{ textDecoration: "none" }}
					>
						<Group gap="sm" wrap="nowrap">
							<Text size="md">
								<Trans id="participant.banner.verification_required">
									Verification required
								</Trans>
							</Text>
							<SealCheckIcon size={16} />
						</Group>
					</Paper>
				</Box>
			)}

			{showVerificationBanner && aiUnavailable && (
				<Box className="flex justify-end">
					<Paper p="md" my="md">
						<AiUnavailableText />
					</Paper>
				</Box>
			)}

			<ParticipantEchoMessages
				echoMessages={echoMessages}
				isLoading={echoIsLoading}
				status={echoStatus}
				error={echoError}
			/>

			<div ref={scrollTargetRef} />
		</>
	);
};
