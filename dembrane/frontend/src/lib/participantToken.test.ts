// @vitest-environment jsdom
import axios, { type AxiosAdapter } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	apiNoAuth,
	checkS3Connectivity,
	confirmConversationChunkUpload,
	deleteParticipantConversationChunk,
	finishConversation,
	generateVerificationArtefact,
	getParticipantConversationById,
	getParticipantConversationChunks,
	getParticipantConversationReplies,
	getParticipantProjectById,
	getVerificationArtefactById,
	getVerificationArtefacts,
	initiateConversation,
	pingConversation,
	pingConversationLeft,
	submitNotificationParticipant,
	updateVerificationArtefact,
	uploadConversationChunkWithPresignedUrl,
	uploadConversationText,
} from "./api";
import {
	clearParticipantToken,
	clearParticipantTokensInMemory,
	getParticipantToken,
	PARTICIPANT_TOKEN_HEADER,
	participantTokenKey,
	setParticipantToken,
} from "./participantToken";

vi.mock("@/components/common/Toaster", () => ({
	toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}));

const originalAdapter = apiNoAuth.defaults.adapter;

beforeEach(() => {
	localStorage.clear();
	clearParticipantTokensInMemory();
});

afterEach(() => {
	apiNoAuth.defaults.adapter = originalAdapter;
	localStorage.clear();
	clearParticipantTokensInMemory();
	vi.restoreAllMocks();
});

describe("participantToken storage", () => {
	it("stores and reads tokens in localStorage under portal:token:<conversationId>", () => {
		setParticipantToken("conv-1", "p1.body.sig");
		expect(localStorage.getItem("portal:token:conv-1")).toBe("p1.body.sig");
		expect(getParticipantToken("conv-1")).toBe("p1.body.sig");

		clearParticipantToken("conv-1");
		expect(localStorage.getItem("portal:token:conv-1")).toBeNull();
		expect(getParticipantToken("conv-1")).toBeNull();
	});

	it("falls back to in-memory storage when localStorage throws in private browsing", () => {
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new DOMException("QuotaExceededError");
		});
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new DOMException("SecurityError");
		});

		setParticipantToken("conv-private", "p1.private.sig");
		expect(getParticipantToken("conv-private")).toBe("p1.private.sig");
		expect(getParticipantToken("conv-other")).toBeNull();
	});
});

describe("apiNoAuth participant token plumbing", () => {
	it("stores X-Participant-Token from initiate and attaches it to subsequent participant requests", async () => {
		const seenHeaders = new Map<string, string | undefined>();

		const adapter = vi.fn<AxiosAdapter>(async (config) => {
			const method = (config.method ?? "get").toUpperCase();
			const key = `${method} ${config.url}`;
			seenHeaders.set(
				key,
				config.headers.get(PARTICIPANT_TOKEN_HEADER)?.toString(),
			);

			if (config.url === "/participant/projects/p-1/conversations/initiate") {
				return {
					config,
					data: { id: "c-1", project_id: "p-1" },
					headers: { "x-participant-token": "p1.c1.sig" },
					status: 200,
					statusText: "OK",
				};
			}
			if (config.url === "/participant/conversations/c-1/get-upload-url") {
				return {
					config,
					data: {
						chunk_id: "chunk-1",
						fields: {},
						file_url: "https://storage.example/chunk-1.webm",
						upload_url: "https://storage.example/upload",
					},
					headers: {},
					status: 200,
					statusText: "OK",
				};
			}
			if (config.url === "/participant/conversations/c-1/check-s3") {
				return {
					config,
					data: { probe_url: "https://storage.example/probe" },
					headers: {},
					status: 200,
					statusText: "OK",
				};
			}
			if (config.url === "/verify/generate") {
				return {
					config,
					data: { artifact_list: [] },
					headers: {},
					status: 200,
					statusText: "OK",
				};
			}
			return {
				config,
				data: {},
				headers: {},
				status: 200,
				statusText: "OK",
			};
		});
		apiNoAuth.defaults.adapter = adapter;

		vi.spyOn(axios, "post").mockResolvedValue({});
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(new Response(null, { status: 200 }));
		vi.spyOn(console, "log").mockImplementation(() => {});

		const conversation = await initiateConversation({
			name: "Alex",
			pin: "1234",
			projectId: "p-1",
			source: "PORTAL_AUDIO",
			tagIdList: [],
		});
		expect(conversation.id).toBe("c-1");
		expect(localStorage.getItem(participantTokenKey("c-1"))).toBe("p1.c1.sig");
		expect(
			seenHeaders.get("POST /participant/projects/p-1/conversations/initiate"),
		).toBeUndefined();

		const upload = await uploadConversationChunkWithPresignedUrl({
			chunk: new File(["audio"], "part1.webm", { type: "audio/webm" }),
			conversationId: "c-1",
			source: "PORTAL_AUDIO",
			timestamp: new Date("2026-11-30T10:00:00Z"),
		});
		await confirmConversationChunkUpload(upload);
		await uploadConversationText({
			content: "Typed note",
			conversationId: "c-1",
			source: "PORTAL_TEXT",
			timestamp: new Date("2026-11-30T10:01:00Z"),
		});
		await finishConversation("c-1");
		await getParticipantConversationById("p-1", "c-1");
		await getParticipantConversationChunks("p-1", "c-1");
		await getParticipantConversationReplies("p-1", "c-1");
		await deleteParticipantConversationChunk("p-1", "c-1", "chunk-1");
		await checkS3Connectivity("c-1");
		await pingConversation("c-1", { state: "recording" });
		pingConversationLeft("c-1", "p-1");
		await submitNotificationParticipant(["a@example.com"], "p-1", "c-1");
		await generateVerificationArtefact({
			conversationId: "c-1",
			topicList: ["summary"],
		});
		await getVerificationArtefacts("c-1");
		await getVerificationArtefactById("art-1", "c-1");
		await updateVerificationArtefact({
			approvedAt: "2026-11-30T10:05:00Z",
			artifactId: "art-1",
			content: "Approved summary",
			conversationId: "c-1",
		});
		await getParticipantProjectById("p-1");
		await finishConversation("c-other");

		const expectedWithToken = [
			"POST /participant/conversations/c-1/get-upload-url",
			"POST /participant/conversations/c-1/confirm-upload",
			"POST /participant/conversations/c-1/upload-text",
			"POST /participant/conversations/c-1/finish",
			"GET /participant/projects/p-1/conversations/c-1",
			"GET participant/projects/p-1/conversations/c-1/chunks",
			"GET /participant/projects/p-1/conversations/c-1/replies",
			"DELETE /participant/projects/p-1/conversations/c-1/chunks/chunk-1",
			"POST /participant/conversations/c-1/check-s3",
			"POST /participant/conversations/c-1/ping",
			"POST /participant/report/subscribe",
			"POST /verify/generate",
			"GET /verify/artifacts/c-1",
			"GET /verify/artifact/art-1",
			"PUT /verify/artifact/art-1",
		];

		for (const key of expectedWithToken) {
			expect(seenHeaders.get(key), key).toBe("p1.c1.sig");
		}

		// Project-level call and another conversation without a stored token send no token.
		expect(seenHeaders.get("GET /participant/projects/p-1")).toBeUndefined();
		expect(
			seenHeaders.get("POST /participant/conversations/c-other/finish"),
		).toBeUndefined();

		// Keepalive beacon sent the token too.
		const pingLeftCall = fetchSpy.mock.calls.find(
			([url]) =>
				typeof url === "string" &&
				url.endsWith("/participant/conversations/c-1/ping"),
		);
		expect(pingLeftCall).toBeTruthy();
		expect(
			(pingLeftCall?.[1]?.headers as Record<string, string>)?.[
				PARTICIPANT_TOKEN_HEADER
			],
		).toBe("p1.c1.sig");
	});
});
