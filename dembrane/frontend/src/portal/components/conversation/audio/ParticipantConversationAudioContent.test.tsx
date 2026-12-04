// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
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
import { ParticipantConversationAudioContent } from "./ParticipantConversationAudioContent";

const state = vi.hoisted(() => ({
	chatOptions: undefined as
		| {
				headers?: Record<string, string>;
				onError?: (error: Error) => void;
		  }
		| undefined,
	chunks: [] as unknown[],
	echoError: undefined as Error | undefined,
	handleSubmit: vi.fn(),
	messages: [] as { id: string; role: string; content: string }[],
	project: {} as Record<string, unknown>,
	projectLoading: false,
	replies: { data: [] as unknown[], isFetching: false },
	status: "ready",
}));

vi.mock("@ai-sdk/react", () => ({
	useChat: (options: {
		headers?: Record<string, string>;
		onError?: (error: Error) => void;
	}) => {
		state.chatOptions = options;
		return {
			data: undefined,
			error: state.echoError,
			handleSubmit: state.handleSubmit,
			isLoading: false,
			messages: state.messages,
			status: state.echoError ? "error" : state.status,
		};
	},
}));
vi.mock("@/portal/components/conversation/queries", () => ({
	useConversationChunksQuery: () => ({ data: state.chunks }),
	useConversationQuery: () => ({ data: undefined }),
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
vi.mock("@/hooks/useElementOnScreen", () => ({
	useElementOnScreen: () => [{ current: null }, true],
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
	state.chatOptions = undefined;
	state.chunks = [];
	state.echoError = undefined;
	state.handleSubmit.mockReset();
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

// As the routes have it: a pathless parent over the Listen and Explore children, inside
// the recording screen's frame.
const page = (path: string, chunksLanded = 0) => (
	<I18nProvider i18n={i18n}>
		<MantineProvider>
			<MemoryRouter initialEntries={[path]}>
				<Routes>
					<Route
						path="/:projectId/conversation/:conversationId"
						element={
							<PortalFrame channel={null}>
								<Outlet context={{ chunksLanded, isRecording: true }} />
								<Where />
							</PortalFrame>
						}
					>
						<Route element={<ParticipantConversationAudioContent />}>
							<Route index element={null} />
							<Route path="explore" element={null} />
						</Route>
						<Route path="verify" element={null} />
					</Route>
				</Routes>
			</MemoryRouter>
		</MantineProvider>
	</I18nProvider>
);

const renderPage = (path = "/p-1/conversation/c-1", chunksLanded = 0) =>
	render(page(path, chunksLanded));
// The deck loads lazily, so each Explore test waits for it.
const renderExplore = async (
	chunksLanded = 0,
	path = "/p-1/conversation/c-1/explore",
) => {
	const view = renderPage(path, chunksLanded);
	await screen.findByTestId("portal-explore-messages-container");
	return view;
};
const deckButton = (id: string) =>
	screen.getByTestId(`portal-explore-${id}-button`) as HTMLButtonElement;
const aReply = { content: "A question", id: "1", role: "assistant" };

it("shows what was said on Listen, with no Explore button", () => {
	renderPage();
	expect(screen.getByTestId("verified-list")).toBeTruthy();
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	expect(screen.queryByTestId("portal-explore-messages-container")).toBeNull();
});

it("shows the follow-up question on Explore, rated in words", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	state.status = "streaming";
	await renderExplore();
	expect(screen.getByTestId("portal-explore-question").textContent).toBe(
		"A question",
	);
	expect(screen.queryByTestId("verified-list")).toBeNull();
	expect(deckButton("bad").textContent).toBe("Not helpful");
	expect(deckButton("good").textContent).toBe("Good question");
	expect(document.body.textContent).not.toContain("Go deeper");
});

it("queues the next follow-up behind the last card and starts the 10-second cooldown", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	await renderExplore();
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
	expect(localStorage.getItem("cooldown_c-1_echo")).not.toBeNull();
	fireEvent.click(deckButton("good"));
	expect(screen.getByTestId("portal-explore-thinking").textContent).toBe(
		"Finding the next question...",
	);
	expect(screen.getByTestId("portal-explore-cooldown").textContent).toBe(
		"Next question in 0:10",
	);
	expect(state.handleSubmit).toHaveBeenCalledTimes(1);
});

it("does not queue another follow-up while one streams", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	state.status = "streaming";
	await renderExplore();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("queues the next follow-up once the 10-second cooldown is over", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	localStorage.setItem("cooldown_c-1_echo", String(Date.now() - 9_000));
	await renderExplore();
	expect(state.handleSubmit).not.toHaveBeenCalled();
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1), {
		timeout: 3000,
	});
});

it("asks for the first follow-up by itself on opening Explore with audio on the server", async () => {
	state.chunks = [{ id: "ch-1" }];
	const { rerender } = await renderExplore();
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
	expect(localStorage.getItem("cooldown_c-1_echo")).not.toBeNull();
	rerender(page("/p-1/conversation/c-1/explore"));
	expect(state.handleSubmit).toHaveBeenCalledTimes(1);
});

it("opens on the host's starter questions, and asks for a follow-up on the last one", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.project = {
		default_conversation_description:
			"Welcome.\n1. What brought you here?\n2. What would you change?",
	};
	await renderExplore();
	expect(screen.getByTestId("portal-explore-question").textContent).toBe(
		"What brought you here?",
	);
	expect(state.handleSubmit).not.toHaveBeenCalled();
	expect(localStorage.getItem("cooldown_c-1_echo")).toBeNull();
	fireEvent.click(deckButton("bad"));
	expect(screen.getByTestId("portal-explore-question").textContent).toBe(
		"What would you change?",
	);
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
});

it("does not ask by itself before the project, and its starter questions, have loaded", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.projectLoading = true;
	await renderExplore();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("waits for the first audio, then asks by itself", async () => {
	const { rerender } = await renderExplore(0);
	expect(screen.getByTestId("portal-explore-needs-audio")).toBeTruthy();
	expect(state.handleSubmit).not.toHaveBeenCalled();

	rerender(page("/p-1/conversation/c-1/explore", 1));
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
});

it("does not ask by itself while the stored replies are being fetched again", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.replies = { data: [], isFetching: true };
	await renderExplore();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("does not ask by itself on Listen", () => {
	state.chunks = [{ id: "ch-1" }];
	renderPage();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("shows the line in the Dock in place of the button when AI is not available", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.project = { is_ai_available: false };
	await renderExplore();
	expect(screen.queryByTestId("portal-explore-good-button")).toBeNull();
	expect(screen.getByText("Not available right now")).toBeTruthy();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("sends an old ?echo=1 link to Explore, which asks by itself", async () => {
	state.chunks = [{ id: "ch-1" }];
	renderPage("/p-1/conversation/c-1?echo=1&tag=a");
	expect(screen.getByTestId("where").textContent).toBe(
		"/p-1/conversation/c-1/explore?tag=a",
	);
	await waitFor(() => expect(state.handleSubmit).toHaveBeenCalledTimes(1));
});

it("shows the line, not the generic error, when Explore is refused", async () => {
	state.echoError = new Error(
		JSON.stringify({
			action: "none",
			code: "portal.ai_unavailable",
			detail: "Not available right now.",
		}),
	);
	await renderExplore();
	expect(screen.getByText("Not available right now")).toBeTruthy();
	expect(screen.queryByText(/Something went wrong/)).toBeNull();
});

it("keeps the generic error for other Explore failures", async () => {
	state.echoError = new Error("Internal Server Error");
	await renderExplore();
	expect(screen.getByText(/Something went wrong/)).toBeTruthy();
	expect(screen.queryByText("Not available right now")).toBeNull();
});

it("attaches X-Participant-Token to Explore replies when stored for the conversation", () => {
	setParticipantToken("c-1", "p1.explore.sig");
	renderPage();
	expect(state.chatOptions?.headers).toEqual({
		[PARTICIPANT_TOKEN_HEADER]: "p1.explore.sig",
	});
});

it("omits X-Participant-Token from Explore replies when no token is stored", () => {
	renderPage();
	expect(state.chatOptions?.headers).toEqual({});
});

it("clears the stored token when Explore fails with participant.token_invalid", () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	setParticipantToken("c-1", "p1.rotated.sig");
	renderPage();
	state.chatOptions?.onError?.(
		new Error(JSON.stringify({ code: "participant.token_invalid" })),
	);
	expect(getParticipantToken("c-1")).toBeNull();
});

it("keeps Check receipt one tap away on Explore when Verify is on", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	state.project = { is_verify_enabled: true };
	localStorage.setItem("cooldown_c-1_echo", String(Date.now()));
	await renderExplore(0, "/p-1/conversation/c-1/explore?tag=a");
	const verify = deckButton("check-receipt");
	expect(verify.textContent).toContain("Check receipt");
	expect(verify.disabled).toBe(false);
	fireEvent.click(verify);
	expect(screen.getByTestId("where").textContent).toBe(
		"/p-1/conversation/c-1/verify?tag=a",
	);
});

it("has no Check receipt on Explore when Verify is off", async () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	await renderExplore();
	expect(
		screen.queryByTestId("portal-explore-check-receipt-button"),
	).toBeNull();
});
