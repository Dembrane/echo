// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
	MemoryRouter,
	type NavigateFunction,
	Outlet,
	Route,
	Routes,
	useNavigate,
} from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	clearAllParticipantTokens,
	getParticipantToken,
	PARTICIPANT_TOKEN_HEADER,
	setParticipantToken,
} from "@/lib/participantToken";
import { ParticipantConversationAudioContent } from "./ParticipantConversationAudioContent";

const state = vi.hoisted(() => ({
	chatOptions: undefined as
		| {
				headers?: Record<string, string>;
				onError?: (error: Error) => void;
		  }
		| undefined,
	echoError: undefined as Error | undefined,
	handleSubmit: vi.fn(),
	navigate: undefined as NavigateFunction | undefined,
	project: {} as Record<string, unknown>,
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
			messages: [],
			status: state.echoError ? "error" : "ready",
		};
	},
}));
vi.mock("@/portal/components/conversation/queries", () => ({
	useConversationQuery: () => ({ data: undefined }),
	useConversationRepliesQuery: () => ({ data: [] }),
}));
vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: {
			id: "p-1",
			is_verify_enabled: true,
			is_verify_on_finish_enabled: true,
			...state.project,
		},
	}),
}));
vi.mock("../../verify/hooks", () => ({
	useConversationArtefacts: () => ({ data: [] }),
}));
vi.mock("../../verify/VerifiedArtefactsList", () => ({
	VerifiedArtefactsList: () => null,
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
	Element.prototype.scrollIntoView = () => {};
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
	clearAllParticipantTokens();
	state.chatOptions = undefined;
	state.echoError = undefined;
	state.handleSubmit.mockClear();
	state.navigate = undefined;
	state.project = {};
});

const CaptureNavigate = () => {
	state.navigate = useNavigate();
	return <Outlet context={{ isRecording: true, recordingTime: 120 }} />;
};

const renderPage = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/p-1/conversation/c-1"]}>
					<Routes>
						<Route
							path="/:projectId/conversation/:conversationId"
							element={<CaptureNavigate />}
						>
							<Route index element={<ParticipantConversationAudioContent />} />
						</Route>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

it("links the verification banner while AI is available", () => {
	renderPage();
	expect(screen.getByText("Verification required").closest("a")).toBeTruthy();
	expect(screen.queryByText("Not available right now")).toBeNull();
});

it("replaces the verification banner's link with the line when AI is not available", () => {
	state.project = { is_ai_available: false };
	renderPage();
	expect(screen.getByText("Not available right now")).toBeTruthy();
	expect(screen.queryByRole("link")).toBeNull();
});

// useChat puts the refused response's body in the error message.
it("shows the line, not the generic error, when Explore is refused", () => {
	state.echoError = new Error(
		JSON.stringify({
			action: "none",
			code: "portal.ai_unavailable",
			detail: "Not available right now.",
		}),
	);
	renderPage();
	expect(screen.getByText("Not available right now")).toBeTruthy();
	expect(screen.queryByText(/Something went wrong/)).toBeNull();
});

it("keeps the generic error for other Explore failures", () => {
	state.echoError = new Error("Internal Server Error");
	renderPage();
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

it("asks for an Explore reply when ?echo=1 is added while the page is already open", async () => {
	// Explore on and Verify off: the recorder's button navigates to this same page.
	vi.useFakeTimers();
	try {
		renderPage();
		expect(state.handleSubmit).not.toHaveBeenCalled();
		await act(async () => {
			state.navigate?.("/p-1/conversation/c-1?echo=1");
		});
		await act(async () => {
			vi.advanceTimersByTime(150);
		});
		expect(state.handleSubmit).toHaveBeenCalledTimes(1);

		// A second tap later in the same recording works too.
		await act(async () => {
			state.navigate?.("/p-1/conversation/c-1?echo=1");
		});
		await act(async () => {
			vi.advanceTimersByTime(150);
		});
		expect(state.handleSubmit).toHaveBeenCalledTimes(2);
	} finally {
		vi.useRealTimers();
	}
});
