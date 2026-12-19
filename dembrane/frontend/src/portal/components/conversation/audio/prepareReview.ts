import { generateReceiptBlock, startReceipt } from "@/lib/api";
import { flushVisits } from "@/portal/hooks/visitQueue";

// Preparation never shows a card or records a decision. A real Verify entry
// reconciles each draft against the latest clips, even after a failed warmup.
const starting = new Map<string, ReturnType<typeof startReceipt>>();
export async function prepareReview(
	conversationId: string,
	block: string,
	signal: AbortSignal,
) {
	if (signal.aborted || !(await flushVisits(conversationId)) || signal.aborted)
		return;
	let request = starting.get(conversationId);
	if (!request) {
		request = startReceipt(conversationId, true).finally(() =>
			starting.delete(conversationId),
		);
		starting.set(conversationId, request);
	}
	const view = await request;
	if (!view.preparing || signal.aborted) return;
	const blocks = block === "overview" ? ["title", "summary"] : [block];
	await Promise.allSettled(
		blocks
			.filter((id) => view.plan.some((entry) => entry.id === id))
			.map((id) => generateReceiptBlock(conversationId, id, true)),
	);
}
