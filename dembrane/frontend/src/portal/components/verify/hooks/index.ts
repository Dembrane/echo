import { useQuery } from "@tanstack/react-query";
import { getVerificationArtefacts, getVerificationTopics } from "@/lib/api";

export const useVerificationTopics = (projectId: string | undefined) => {
	return useQuery({
		enabled: !!projectId,
		// biome-ignore lint/style/noNonNullAssertion: projectId is guaranteed to be defined
		queryFn: () => getVerificationTopics(projectId!),
		queryKey: ["verify", "topics", projectId],
	});
};

// Hook for fetching conversation artefacts
export const useConversationArtefacts = (
	conversationId: string | undefined,
) => {
	return useQuery({
		enabled: !!conversationId,
		// biome-ignore lint/style/noNonNullAssertion: conversationId is guaranteed to be undefined
		queryFn: () => getVerificationArtefacts(conversationId!),
		queryKey: ["verify", "conversation_artifacts", conversationId],
	});
};

// The recording screen is in the first load and reads only the receipt. The writes are
// imported from ./receipt by the screens that make them, which load later.
export { receiptQueryKey, useReceipt } from "./receipt";
