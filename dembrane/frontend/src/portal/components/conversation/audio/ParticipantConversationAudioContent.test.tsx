// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
		data: { id: "p-1", is_get_reply_enabled: true, ...state.project },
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
const renderExplore = (chunksLanded = 0) =>
	renderPage("/p-1/conversation/c-1/explore", chunksLanded);
const askButton = () =>
	screen.getByTestId("portal-explore-ask-button") as HTMLButtonElement;
const aReply = { content: "A question", id: "1", role: "assistant" };

it("shows what was said on Listen, with no Explore button", () => {
	renderPage();
	expect(screen.getByTestId("verified-list")).toBeTruthy();
	expect(screen.queryByTestId("portal-explore-ask-button")).toBeNull();
	expect(screen.queryByTestId("portal-explore-messages-container")).toBeNull();
});

it("shows the replies and the ask button on Explore", () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	renderExplore();
	expect(screen.getByTestId("portal-explore-messages-container")).toBeTruthy();
	expect(screen.queryByTestId("verified-list")).toBeNull();
	expect(askButton().textContent).toBe("Ask for another angle");
});

it("asks for another reply and starts the cooldown", () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	renderExplore();
	fireEvent.click(askButton());
	expect(state.handleSubmit).toHaveBeenCalledTimes(1);
	expect(localStorage.getItem("cooldown_c-1_echo")).not.toBeNull();
});

it("holds the ask button while a reply streams", () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	state.status = "streaming";
	renderExplore();
	expect(askButton().disabled).toBe(true);
});

it("holds the ask button during the cooldown and says when it is back", () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	localStorage.setItem("cooldown_c-1_echo", String(Date.now()));
	renderExplore();
	expect(askButton().disabled).toBe(true);
	expect(screen.getByText(/Available in 2:00/)).toBeTruthy();
});

it("asks for the first reply by itself on opening Explore with audio on the server", () => {
	state.chunks = [{ id: "ch-1" }];
	const { rerender } = renderExplore();
	expect(state.handleSubmit).toHaveBeenCalledTimes(1);
	expect(localStorage.getItem("cooldown_c-1_echo")).not.toBeNull();
	rerender(page("/p-1/conversation/c-1/explore"));
	expect(state.handleSubmit).toHaveBeenCalledTimes(1);
});

it("waits for the first audio, then asks by itself", () => {
	const { rerender } = renderExplore(0);
	expect(screen.getByTestId("portal-explore-needs-audio")).toBeTruthy();
	expect(askButton().textContent).toBe("Get a question to go deeper");
	expect(askButton().disabled).toBe(true);
	expect(state.handleSubmit).not.toHaveBeenCalled();

	rerender(page("/p-1/conversation/c-1/explore", 1));
	expect(state.handleSubmit).toHaveBeenCalledTimes(1);
});

it("does not ask by itself while the stored replies are being fetched again", () => {
	state.chunks = [{ id: "ch-1" }];
	state.replies = { data: [], isFetching: true };
	renderExplore();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("does not ask by itself when a reply is already stored", () => {
	state.chunks = [{ id: "ch-1" }];
	state.replies = {
		data: [{ content_text: "Saved", id: 1, type: "assistant_reply" }],
		isFetching: false,
	};
	renderExplore();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("does not ask by itself on Listen", () => {
	state.chunks = [{ id: "ch-1" }];
	renderPage();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("shows the line in the Dock in place of the button when AI is not available", () => {
	state.chunks = [{ id: "ch-1" }];
	state.project = { is_ai_available: false };
	renderExplore();
	expect(screen.queryByTestId("portal-explore-ask-button")).toBeNull();
	expect(screen.getByText("Not available right now")).toBeTruthy();
	expect(state.handleSubmit).not.toHaveBeenCalled();
});

it("sends an old ?echo=1 link to Explore, which asks by itself", () => {
	state.chunks = [{ id: "ch-1" }];
	renderPage("/p-1/conversation/c-1?echo=1&tag=a");
	expect(screen.getByTestId("where").textContent).toBe(
		"/p-1/conversation/c-1/explore?tag=a",
	);
	expect(state.handleSubmit).toHaveBeenCalledTimes(1);
});

it("shows the line, not the generic error, when Explore is refused", () => {
	state.echoError = new Error(
		JSON.stringify({
			action: "none",
			code: "portal.ai_unavailable",
			detail: "Not available right now.",
		}),
	);
	renderExplore();
	expect(screen.getByText("Not available right now")).toBeTruthy();
	expect(screen.queryByText(/Something went wrong/)).toBeNull();
});

it("keeps the generic error for other Explore failures", () => {
	state.echoError = new Error("Internal Server Error");
	renderExplore();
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

it("pairs the next angle with Check receipt on Explore when Verify is on", () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	state.project = { is_verify_enabled: true };
	renderPage("/p-1/conversation/c-1/explore?tag=a");
	expect(askButton().textContent).toBe("Next angle");
	const verify = screen.getByTestId("portal-explore-verify-button");
	expect(verify.textContent).toContain("Check receipt");
	fireEvent.click(verify);
	expect(screen.getByTestId("where").textContent).toBe(
		"/p-1/conversation/c-1/verify?tag=a",
	);
});

it("says when the next angle is back, beside Check receipt", () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	state.project = { is_verify_enabled: true };
	localStorage.setItem("cooldown_c-1_echo", String(Date.now()));
	renderExplore();
	expect(askButton().disabled).toBe(true);
	expect(askButton().textContent).toBe("Next angle in 2:00");
	expect(screen.getByTestId("portal-explore-verify-button")).toBeTruthy();
});

it("has no Check receipt on Explore when Verify is off", () => {
	state.chunks = [{ id: "ch-1" }];
	state.messages = [aReply];
	renderExplore();
	expect(screen.queryByTestId("portal-explore-verify-button")).toBeNull();
});
