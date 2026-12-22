import { beforeEach, expect, it, vi } from "vitest";
import { outboxApi } from "./outboxApi";
import type { ChunkItem } from "./outboxStore";

const upload = vi.fn();
const confirm = vi.fn();
vi.mock("@/lib/api", () => ({
	confirmConversationChunkUpload: (...a: unknown[]) => confirm(...a),
	uploadConversationChunk: (...a: unknown[]) => upload(...a),
}));

const item: ChunkItem = {
	attempts: 0,
	audio: new Uint8Array([1]).buffer,
	conversationId: "conv-1",
	createdAt: 0,
	kind: "chunk",
	mimeType: "audio/webm",
	participantToken: "p1.conv1.sig",
	seq: 1,
	source: "PORTAL_AUDIO",
	timestamp: "2026-10-14T10:00:00.000Z",
};

beforeEach(() => {
	upload.mockResolvedValue({ chunk_id: "c1", file_url: "https://s3/c1" });
	confirm.mockResolvedValue({});
});

it("sends the participant token saved with the chunk", async () => {
	const uploaded = await outboxApi.upload(item);
	await outboxApi.confirm(item, uploaded);

	expect(upload).toHaveBeenCalledWith(
		expect.objectContaining({ participantToken: "p1.conv1.sig" }),
	);
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({ participantToken: "p1.conv1.sig" }),
	);
});
