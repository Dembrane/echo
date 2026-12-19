// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	clearAllParticipantTokens,
	getParticipantToken,
	PARTICIPANT_TOKEN_HEADER,
	setParticipantToken,
} from "@/lib/participantToken";
import { PortalFrame } from "../../frame/PortalFrame";
import {
	ExploreToTalk,
	ParticipantConversationAudioContent,
} from "./ParticipantConversationAudioContent";

const state = vi.hoisted(() => ({
	anonymized: false,
	chatOptions: undefined as
		| {
				headers?: Record<string, string>;
				experimental_prepareRequestBody?: () => Record<string, unknown>;
				onFinish?: (message: {
					id: string;
					role: string;
					content: string;
				}) => void;
				onError?: (error: Error) => void;
		  }
		| undefined,
	chunks: [] as unknown[],
	echoError: undefined as Error | undefined,
	finishRecording: vi.fn(),
	flushAudio: vi.fn(),
	handleSubmit: vi.fn(),
	messages: [] as { id: string; role: string; content: string }[],
	project: {} as Record<string, unknown>,
	projectLoading: false,
	replies: { data: [] as unknown[], isFetching: false },
	status: "ready",
	stop: vi.fn(),
}));

vi.mock("@ai-sdk/react", () => ({
	useChat: (options: {
		initialMessages?: typeof state.messages;
		headers?: Record<string, string>;
		onError?: (error: Error) => void;
	}) => {
		state.chatOptions = options;
		return {
			data: undefined,
			error: state.echoError,
			handleSubmit: state.handleSubmit,
			isLoading: false,
			messages: state.messages.length
				? state.messages
				: (options.initialMessages ?? []),
			status: state.echoError ? "error" : state.status,
			stop: state.stop,
		};
	},
}));
vi.mock("@/portal/components/conversation/queries", () => ({
	useConversationChunksQuery: () => ({ data: state.chunks }),
	useConversationQuery: () => ({
		data: { is_anonymized: state.anonymized },
	}),
	useConversationRepliesQuery: () => state.replies,
}));
vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: state.projectLoading
			? undefined
			: { id: "p-1", is_get_reply_enabled: true, ...state.project },
	}),
}));
vi.mock("../../verify/VerifiedArtefactsList", () => ({
	VerifiedArtefactsList: () => <div data-testid="verified-list" />,
}));
vi.mock("@/hooks/useLoadNotification", () => ({
	useLoadNotification: vi.fn(),
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ iso639_1: "en" }),
}));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
});

afterEach(() => {
	cleanup();
	sessionStorage.clear();
	localStorage.clear();
	clearAllParticipantTokens();
	state.anonymized = false;
	state.chatOptions = undefined;
	state.chunks = [];
	state.echoError = undefined;
	state.finishRecording.mockReset();
	state.handleSubmit.mockReset();
	state.stop.mockReset();
	state.flushAudio.mockReset();
	state.messages = [];
	state.project = {};
	state.projectLoading = false;
	state.replies = { data: [], isFetching: false };
	state.status = "ready";
});

const Where = () => {
	const { pathname, search } = useLocation();
	return <div data-testid="where">{pathname + search}</div>;
};

// As the routes have it: Talk on the index, the old Explore address sent there, inside the
// recording screen's frame.
const page = (path: string, chunksLanded = 0, isRecording = true) => (
	<I18nProvider i18n={i18n}>
		<MantineProvider>
			<MemoryRouter initialEntries={[path]}>
				<Routes>
					<Route
						path="/:projectId/conversation/:conversationId"
						element={
							<PortalFrame channel={null}>
								<Outlet
									context={{
										chunksLanded,
										finishRecording: state.finishRecording,
										flushAudio: state.flushAudio,
										isRecording,
									}}
								/>
								<Where />
							</PortalFrame>
						}
					>
						<Route index element={<ParticipantConversationAudioContent />} />
						<Route path="explore" element={<ExploreToTalk />} />
						<Route path="verify" element={null} />
					</Route>
				</Routes>
			</MemoryRouter>
		</MantineProvider>
	</I18nProvider>
);

const TALK = "/p-1/conversation/c-1";
// The deck loads lazily, so each test waits for it.
const renderTalk = async (
	chunksLanded = 0,
	path = TALK,
	isRecording = true,
) => {
	const view = render(page(path, chunksLanded, isRecording));
	await screen.findByTestId("portal-explore-messages-container");
	return view;
};
const deckButton = (id: string) =>
	screen.getByTestId(`portal-explore-${id}-button`) as HTMLButtonElement;
const question = () =>
	screen.getByTestId("portal-explore-question").textContent;
const count = () => screen.getByTestId("portal-explore-count").textContent;
const aReply = { content: "A question", id: "1", role: "assistant" };
const HOST_CARDS = "What brought you here?\n---\nTell us about your street.";

it("opens idle on Card 1, the welcome and how to record, with the host's cards waiting", async () => {
	state.project = {
		default_conversation_description: HOST_CARDS,
		default_conversation_title: "Our street",
	};
	await renderTalk(0, TALK, false);
	expect(screen.getByTestId("portal-talk-welcome")).toBeTruthy();
	expect(screen.getByTestId("portal-conversation-title").textContent).toBe(
		"Our street",
	);
	expect(document.body.textContent).toContain(
		'Please record your response by clicking the "Record" button below.',
	);
	expect(document.body.textContent).toContain("Please keep this screen lit up");
	expect(screen.getByTestId("verified-list")).toBeTruthy();
	// The welcome and the host's two cards; a follow-up slot shows once one is on its way.
	expect(count()).toBe("Title");
	// Idle, the Dock is Record's (the recording screen's), not the deck's.
	expect(screen.queryByTestId("portal-explore-next-button")).toBeNull();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("says Welcome without a title, and that the transcript is anonymized when it is", async () => {
	state.anonymized = true;
	await renderTalk(0, TALK, false);
	expect(screen.getByTestId("portal-conversation-title").textContent).toBe(
		"Welcome",
	);
	expect(document.body.textContent).toContain(
		"Incognito mode replaces detected personal details",
	);
});

it("moves on to Card 2 the moment recording starts, and Previous goes back to Card 1", async () => {
	state.project = { default_conversation_description: HOST_CARDS };
	const { rerender } = await renderTalk(0, TALK, false);
	expect(screen.getByTestId("portal-talk-welcome")).toBeTruthy();

	rerender(page(TALK, 0, true));
	expect(question()).toBe("What brought you here?");
	expect(count()).toBe("Host question");

	await act(async () => {
		fireEvent.click(deckButton("previous"));
	});
	expect(screen.getByTestId("portal-talk-welcome")).toBeTruthy();
	await act(async () => {
		fireEvent.click(deckButton("next"));
	});
	expect(question()).toBe("What brought you here?");
});

it("offers the recorder's finish action after the last host prompt with Explore and Verify off", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.project = {
		default_conversation_description: HOST_CARDS,
		is_get_reply_enabled: false,
	};
	await renderTalk();
	expect(question()).toBe("What brought you here?");
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	await act(async () => {
		fireEvent.click(deckButton("next"));
	});
	expect(question()).toBe("Tell us about your street.");
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	expect(state.finishRecording).not.toHaveBeenCalled();
	expect(screen.queryByTestId("portal-explore-next-button")).toBeNull();
	fireEvent.click(deckButton("finish"));
	expect(state.finishRecording).toHaveBeenCalledTimes(1);
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("stays on Card 1 while recording with no host cards and Explore off, with Check receipt in the Dock", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.project = { is_get_reply_enabled: false, is_verify_enabled: true };
	await renderTalk(0, `${TALK}?tag=a`);
	expect(screen.getByTestId("portal-talk-welcome")).toBeTruthy();
	expect(screen.queryByTestId("portal-explore-rail")).toBeNull();
	expect(screen.queryByTestId("portal-explore-next-button")).toBeNull();
	const verify = deckButton("check-receipt");
	expect(verify.textContent).toContain("Did we hear you right?");
	fireEvent.click(verify);
	expect(screen.getByTestId("where").textContent).toBe(
		"/p-1/conversation/c-1/verify?tag=a",
	);
});

it("has no Check receipt when Verify is off", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	await renderTalk();
	expect(
		screen.queryByTestId("portal-explore-check-receipt-button"),
	).toBeNull();
});

it("goes from Card 1 to the first follow-up with Explore on and no host cards, once there is audio", async () => {
	const { rerender } = await renderTalk(0);
	expect(screen.getByTestId("portal-explore-needs-audio")).toBeTruthy();
	expect(state.handleSubmit).not.toHaveBeenCalled();

	rerender(page(TALK, 1));
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
	expect(localStorage.getItem("cooldown_c-1_echo")).not.toBeNull();
});

it("keeps ratings and swipe tips off streaming and complete questions", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	state.status = "streaming";
	const { rerender } = await renderTalk();
	expect(question()).toBe("A question");
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	expect(screen.queryByText(/Swipe right/)).toBeNull();
	state.status = "ready";
	rerender(page(TALK, 1));
	expect(screen.queryByText("Good question")).toBeNull();
	expect(screen.queryByText(/Swipe right/)).toBeNull();
});

it("records host questions, revisits and complete AI questions, never the prefetched question", async () => {
	const writes: { event_id: string; data: Record<string, string> }[] = [];
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async (_url, init) => {
			const headers = init?.headers as Record<string, string>;
			if (headers[PARTICIPANT_TOKEN_HEADER] === "p1.visit.sig")
				writes.push(JSON.parse(String(init?.body)));
			return new Response(null, { status: 204 });
		});
	try {
		setParticipantToken("c-1", "p1.visit.sig");
		state.chunks = [{ id: "ch-1" }];
		state.project = { default_conversation_description: "Who can join?" };
		state.status = "streaming";
		state.messages = [aReply];
		const { rerender } = await renderTalk();
		expect(question()).toBe("Who can join?");
		await waitFor(() => expect(writes).toHaveLength(1));
		await act(async () => {
			fireEvent.click(deckButton("next"));
		});
		await waitFor(() => expect(writes).toHaveLength(2));
		expect(writes[1].data).toEqual({ type: "left", visit: writes[0].event_id });
		state.status = "ready";
		rerender(page(TALK, 1));
		await waitFor(() => expect(writes).toHaveLength(3));
		expect(writes[2].data).toMatchObject({
			feedback_disclosed: true,
			source: "ai",
			type: "explore",
		});
		expect(writes[2].data.fingerprint ?? writes[2].data.text).toBeTruthy();
		await act(async () => {
			fireEvent.click(deckButton("previous"));
		});
		await waitFor(() => expect(writes).toHaveLength(5));
		expect(writes[3].data).toEqual({ type: "left", visit: writes[2].event_id });
		expect(writes[4].data).toEqual(writes[0].data);
		expect(writes[4].event_id).not.toEqual(writes[0].event_id);
		cleanup();
		await waitFor(() => expect(writes).toHaveLength(6));
		expect(writes[5].data).toEqual({ type: "left", visit: writes[4].event_id });
	} finally {
		send.mockRestore();
	}
});

it("asks for a new follow-up only after moving past the last generated card and starts the 10-second cooldown", async () => {
	state.project = { explore_card_positions: [0, 0] };
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	await renderTalk();
	// Do not generate prematurely before the participant has answered the current generated card.
	expect(state.handleSubmit).not.toHaveBeenCalled();
	await act(async () => {
		fireEvent.click(deckButton("next"));
	});
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Finding the next question...",
	);
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
	expect(localStorage.getItem("cooldown_c-1_echo")).not.toBeNull();
	expect(screen.getByTestId("portal-explore-cooldown").textContent).toBe(
		"Next question in 0:10",
	);
});

it("includes the answer to the last host card before buying the first follow-up", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.project = { default_conversation_description: HOST_CARDS };
	await renderTalk();
	expect(question()).toBe("What brought you here?");
	expect(state.handleSubmit).not.toHaveBeenCalled();
	await act(async () => {
		fireEvent.click(deckButton("next"));
	});
	expect(question()).toBe("Tell us about your street.");
	expect(state.handleSubmit).not.toHaveBeenCalled();
	await act(async () => {
		fireEvent.click(deckButton("next"));
	});
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
});

it("does not queue another follow-up while one streams", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	state.status = "streaming";
	await renderTalk();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("queues the next follow-up once the 10-second cooldown is over after advancing past a generated card", async () => {
	state.project = { explore_card_positions: [0, 0] };
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	localStorage.setItem("cooldown_c-1_echo", String(Date.now() - 9_000));
	await renderTalk();
	await act(async () => {
		fireEvent.click(deckButton("next"));
	});
	expect(state.handleSubmit).not.toHaveBeenCalled();
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1), {
		timeout: 3000,
	});
});

it("does not ask by itself while idle, with Explore off, before the project loads, or while replies refetch", async () => {
	state.chunks = [{ id: "ch-1" }];
	const idle = await renderTalk(0, TALK, false);
	idle.unmount();

	state.project = { is_get_reply_enabled: false };
	const off = await renderTalk();
	off.unmount();

	state.project = {};
	state.projectLoading = true;
	const loading = await renderTalk();
	loading.unmount();

	state.projectLoading = false;
	state.replies = { data: [], isFetching: true };
	await renderTalk();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("shows the line in the Dock in place of a question when AI is not available", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.project = { is_ai_available: false };
	await renderTalk();
	expect(screen.getByTestId("portal-talk-welcome")).toBeTruthy();
	expect(screen.getByText("Not available right now")).toBeTruthy();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("drops ?echo=1 from an old link and stays on Talk", async () => {
	state.chunks = [{ id: "ch-1" }];
	render(page(`${TALK}?echo=1&tag=a`));
	await waitFor(() =>
		expect(screen.getByTestId("where").textContent).toBe(`${TALK}?tag=a`),
	);
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
});

it("sends an old Explore link to Talk with its query string", async () => {
	await renderTalk(0, `${TALK}/explore?tag=a`);
	expect(screen.getByTestId("where").textContent).toBe(`${TALK}?tag=a`);
	expect(screen.getByTestId("portal-explore-messages-container")).toBeTruthy();
});

it("shows the line, not the generic error, when Explore is refused", async () => {
	state.echoError = new Error(
		JSON.stringify({
			action: "none",
			code: "portal.ai_unavailable",
			detail: "Not available right now.",
		}),
	);
	await renderTalk();
	expect(screen.getByText("Not available right now")).toBeTruthy();
	expect(screen.queryByText(/Something went wrong/)).toBeNull();
});

it("keeps the generic error for other Explore failures", async () => {
	state.echoError = new Error("Internal Server Error");
	await renderTalk();
	expect(screen.getByText(/The next question didn’t load/)).toBeTruthy();
	expect(screen.queryByText("Not available right now")).toBeNull();
});

it("attaches X-Participant-Token to Explore replies when stored for the conversation", () => {
	setParticipantToken("c-1", "p1.explore.sig");
	render(page(TALK));
	expect(state.chatOptions?.headers).toEqual({
		[PARTICIPANT_TOKEN_HEADER]: "p1.explore.sig",
	});
});

it("omits X-Participant-Token from Explore replies when no token is stored", () => {
	render(page(TALK));
	expect(state.chatOptions?.headers).toEqual({});
});

it("clears the stored token when Explore fails with participant.token_invalid", () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	setParticipantToken("c-1", "p1.rotated.sig");
	render(page(TALK));
	state.chatOptions?.onError?.(
		new Error(JSON.stringify({ code: "participant.token_invalid" })),
	);
	expect(getParticipantToken("c-1")).toBeNull();
});

it("never asks from stale audio when the latest response fails to upload", async () => {
	state.chunks = [{ id: "initial" }];
	state.flushAudio.mockRejectedValueOnce(new Error("not uploaded"));
	await renderTalk();
	expect(await screen.findByTestId("portal-explore-retry")).toBeTruthy();
	expect(state.handleSubmit).not.toHaveBeenCalled();
	fireEvent.click(screen.getByTestId("portal-explore-retry"));
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
});
it("never buys a follow-up when leaving Talk while an upload is in flight", async () => {
	state.chunks = [{ id: "initial" }];
	let land = () => {};
	const landed = new Promise<void>((resolve) => {
		land = resolve;
	});
	state.flushAudio.mockResolvedValue({ landed });
	const { unmount } = await renderTalk();
	await waitFor(() => expect(state.flushAudio).toHaveBeenCalledTimes(1));
	unmount();
	land();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("cancels the stream when the participant leaves Talk", async () => {
	state.status = "streaming";
	state.chunks = [{ id: "initial" }];
	state.messages = [aReply];
	const { unmount } = await renderTalk();
	expect(state.stop).not.toHaveBeenCalled();
	unmount();
	expect(state.stop).toHaveBeenCalledTimes(1);
});

it("restores past Explore slots after a history refetch without asking again", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.project = {
		default_conversation_description: "A host card",
		explore_card_positions: [0, 1],
	};
	state.replies = { data: [], isFetching: true };
	const view = await renderTalk();
	expect(state.handleSubmit).not.toHaveBeenCalled();
	state.replies = {
		data: [
			{ content_text: "First saved question?", id: 1, type: "assistant_reply" },
			{
				content_text: "Second saved question?",
				id: 2,
				type: "assistant_reply",
			},
		],
		isFetching: false,
	};
	view.rerender(page(TALK, 1));
	expect(question()).toBe("First saved question?");
	await act(async () => {
		fireEvent.click(deckButton("next"));
	});
	expect(question()).toBe("A host card");
	await act(async () => {
		fireEvent.click(deckButton("next"));
	});
	expect(question()).toBe("Second saved question?");
	expect(deckButton("finish")).toBeTruthy();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("requests only the card ID and round, then displays the completed reply", async () => {
	const id = "17e18f72-47ae-4844-bdb7-443b75467684";
	state.project = {
		explore_card_positions: [0],
		portal_card_plan: {
			explore: [{ endsAt: null, id, rounds: 3 }],
			hostImages: [],
		},
	};
	state.chunks = [{ id: "first" }];
	await renderTalk();
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledOnce());
	expect(state.chatOptions?.experimental_prepareRequestBody?.()).toEqual({
		explore_card_id: id,
		explore_round: 1,
		language: "en",
	});
	act(() => {
		state.chatOptions?.onFinish?.({
			content: "Which bus do you take?",
			id: "message",
			role: "assistant",
		});
	});
	expect(screen.getByText("Which bus do you take?")).toBeTruthy();
	expect(count()).toBe("Explore");
});
