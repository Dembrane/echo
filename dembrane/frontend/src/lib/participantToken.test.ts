// @vitest-environment jsdom
import axios, { type AxiosAdapter, AxiosError } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	apiNoAuth,
	checkS3Connectivity,
	confirmConversationChunkUpload,
	deleteParticipantConversationChunk,
	finishConversation,
	generateConversationSummary,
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
	clearAllParticipantTokens,
	clearParticipantToken,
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
	sessionStorage.clear();
	localStorage.clear();
	clearAllParticipantTokens();
});

afterEach(() => {
	apiNoAuth.defaults.adapter = originalAdapter;
	sessionStorage.clear();
	localStorage.clear();
	clearAllParticipantTokens();
	vi.restoreAllMocks();
});

describe("participantToken storage", () => {
	it("stores and reads tokens in sessionStorage under portal:token:<conversationId>", () => {
		setParticipantToken("conv-1", "p1.body.sig");
		expect(sessionStorage.getItem("portal:token:conv-1")).toBe("p1.body.sig");
		expect(localStorage.getItem("portal:token:conv-1")).toBeNull();
		expect(getParticipantToken("conv-1")).toBe("p1.body.sig");

		clearParticipantToken("conv-1");
		expect(sessionStorage.getItem("portal:token:conv-1")).toBeNull();
		expect(getParticipantToken("conv-1")).toBeNull();
	});

	it("clears only participant token keys on clearAllParticipantTokens", () => {
		sessionStorage.setItem("unrelated-key", "keep");
		setParticipantToken("conv-1", "p1.one.sig");
		setParticipantToken("conv-2", "p1.two.sig");

		clearAllParticipantTokens();

		expect(getParticipantToken("conv-1")).toBeNull();
		expect(getParticipantToken("conv-2")).toBeNull();
		expect(sessionStorage.getItem("unrelated-key")).toBe("keep");
	});

	it("falls back to in-memory storage when sessionStorage throws in private browsing", () => {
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
		expect(sessionStorage.getItem(participantTokenKey("c-1"))).toBe(
			"p1.c1.sig",
		);
		expect(localStorage.getItem(participantTokenKey("c-1"))).toBeNull();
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
		await generateConversationSummary("c-1");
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
			"POST /conversations/c-1/summarize",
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

	it("sends a token saved with the audio when this tab has none", async () => {
		const seen: Record<string, string | undefined> = {};
		apiNoAuth.defaults.adapter = vi.fn<AxiosAdapter>(async (config) => {
			seen[config.url ?? ""] = config.headers
				.get(PARTICIPANT_TOKEN_HEADER)
				?.toString();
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
		});
		vi.spyOn(axios, "post").mockResolvedValue({});
		vi.spyOn(console, "log").mockImplementation(() => {});

		const upload = await uploadConversationChunkWithPresignedUrl({
			chunk: new File(["audio"], "part1.webm", { type: "audio/webm" }),
			conversationId: "c-1",
			participantToken: "p1.saved.sig",
			source: "PORTAL_AUDIO",
			timestamp: new Date("2026-11-30T10:00:00Z"),
		});
		await confirmConversationChunkUpload({
			...upload,
			participantToken: "p1.saved.sig",
		});

		expect(seen).toEqual({
			"/participant/conversations/c-1/confirm-upload": "p1.saved.sig",
			"/participant/conversations/c-1/get-upload-url": "p1.saved.sig",
		});
	});

	it("on participant.token_invalid clears the token and sends the call once more without it", async () => {
		setParticipantToken("c-stale", "p1.stale.sig");
		setParticipantToken("c-fresh", "p1.fresh.sig");

		const sentOnRetry: Array<string | undefined> = [];
		let attempt = 0;
		const adapter = vi.fn<AxiosAdapter>(async (config) => {
			attempt++;
			sentOnRetry.push(
				config.headers.get(PARTICIPANT_TOKEN_HEADER)?.toString(),
			);
			if (attempt === 1) {
				throw new AxiosError(
					"Forbidden",
					"ERR_BAD_REQUEST",
					config,
					{},
					{
						config,
						data: { code: "participant.token_invalid" },
						headers: {},
						status: 403,
						statusText: "Forbidden",
					},
				);
			}
			return {
				config,
				data: { id: "c-stale" },
				headers: {},
				status: 200,
				statusText: "OK",
			};
		});
		apiNoAuth.defaults.adapter = adapter;

		// The caller gets the answer of the retry, not the rejection.
		await expect(
			getParticipantConversationById("p-1", "c-stale"),
		).resolves.toEqual({ id: "c-stale" });
		expect(sentOnRetry).toEqual(["p1.stale.sig", undefined]);

		// Stale token was cleared; other conversations' tokens remain untouched.
		expect(getParticipantToken("c-stale")).toBeNull();
		expect(getParticipantToken("c-fresh")).toBe("p1.fresh.sig");
	});

	it("a chunk upload rejected for its token is not lost", async () => {
		setParticipantToken("c-1", "p1.rotated.sig");
		const calls: Array<string | undefined> = [];
		apiNoAuth.defaults.adapter = vi.fn<AxiosAdapter>(async (config) => {
			const token = config.headers.get(PARTICIPANT_TOKEN_HEADER)?.toString();
			calls.push(token);
			if (token) {
				throw new AxiosError(
					"Forbidden",
					"ERR_BAD_REQUEST",
					config,
					{},
					{
						config,
						data: { code: "participant.token_invalid" },
						headers: {},
						status: 403,
						statusText: "Forbidden",
					},
				);
			}
			return {
				config,
				data: { chunk_id: "chunk-1" },
				headers: {},
				status: 200,
				statusText: "OK",
			};
		});

		await expect(
			confirmConversationChunkUpload({
				chunk_id: "chunk-1",
				conversationId: "c-1",
				file_url: "https://s3/x",
				source: "PORTAL_AUDIO",
				timestamp: "2026-11-30T10:00:00Z",
			}),
		).resolves.toBeDefined();
		expect(calls).toEqual(["p1.rotated.sig", undefined]);
	});

	it("retries a token rejection only once", async () => {
		setParticipantToken("c-1", "p1.bad.sig");
		const adapter = vi.fn<AxiosAdapter>(async (config) => {
			throw new AxiosError(
				"Forbidden",
				"ERR_BAD_REQUEST",
				config,
				{},
				{
					config,
					data: { code: "participant.token_invalid" },
					headers: {},
					status: 403,
					statusText: "Forbidden",
				},
			);
		});
		apiNoAuth.defaults.adapter = adapter;

		await expect(
			getParticipantConversationById("p-1", "c-1"),
		).rejects.toThrow();
		expect(adapter).toHaveBeenCalledTimes(2);
	});

	it("keeps the token and does not retry on a 403 without a code", async () => {
		setParticipantToken("c-1", "p1.valid.sig");
		const adapter = vi.fn<AxiosAdapter>(async (config) => {
			throw new AxiosError(
				"Forbidden",
				"ERR_BAD_REQUEST",
				config,
				{},
				{
					config,
					data: "Forbidden",
					headers: {},
					status: 403,
					statusText: "Forbidden",
				},
			);
		});
		apiNoAuth.defaults.adapter = adapter;

		await expect(
			getParticipantConversationById("p-1", "c-1"),
		).rejects.toThrow();
		expect(adapter).toHaveBeenCalledTimes(1);
		expect(getParticipantToken("c-1")).toBe("p1.valid.sig");
	});

	it("keeps the stored token on unrelated 403 errors", async () => {
		setParticipantToken("c-1", "p1.valid.sig");

		apiNoAuth.defaults.adapter = vi.fn<AxiosAdapter>(async (config) => {
			throw new AxiosError(
				"Forbidden",
				"ERR_BAD_REQUEST",
				config,
				{},
				{
					config,
					data: { code: "billing.tier_required" },
					headers: {},
					status: 403,
					statusText: "Forbidden",
				},
			);
		});

		await expect(
			getParticipantConversationById("p-1", "c-1"),
		).rejects.toThrow();
		expect(getParticipantToken("c-1")).toBe("p1.valid.sig");
	});
});
