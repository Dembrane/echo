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
import { ParticipantConversationAudioContent } from "./ParticipantConversationAudioContent";

const state = vi.hoisted(() => ({
	artefacts: [] as { key: string }[],
	chatOptions: undefined as
		| {
				headers?: Record<string, string>;
				onError?: (error: Error) => void;
		  }
		| undefined,
	echoError: undefined as Error | undefined,
	project: {} as Record<string, unknown>,
	receipt: null as { finish_unlocked: boolean } | null,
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
			handleSubmit: vi.fn(),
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
	useConversationArtefacts: () => ({ data: state.artefacts }),
	useReceipt: () => ({ data: state.receipt }),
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
	state.project = {};
	state.artefacts = [];
	state.receipt = null;
});

const VerifyStub = () => (
	<div data-testid="verify-state">{JSON.stringify(useLocation().state)}</div>
);

const renderPage = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/p-1/conversation/c-1"]}>
					<Routes>
						<Route
							path="/:projectId/conversation/:conversationId"
							element={
								<Outlet context={{ isRecording: true, recordingTime: 120 }} />
							}
						>
							<Route index element={<ParticipantConversationAudioContent />} />
							<Route path="verify" element={<VerifyStub />} />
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

it("opens Verify fresh from the banner", () => {
	renderPage();
	fireEvent.click(screen.getByText("Verification required"));
	expect(screen.getByTestId("verify-state").textContent).toBe(
		JSON.stringify({ fresh: true }),
	);
});

it("keeps the banner while the receipt has not unlocked finishing", () => {
	state.artefacts = [{ key: "receipt" }];
	state.receipt = { finish_unlocked: false };
	renderPage();
	expect(screen.getByText("Verification required")).toBeTruthy();
});

it("drops the banner once the receipt unlocks finishing", () => {
	state.artefacts = [{ key: "receipt" }];
	state.receipt = { finish_unlocked: true };
	renderPage();
	expect(screen.queryByText("Verification required")).toBeNull();
});

it("drops the banner when an approved outcome exists", () => {
	state.artefacts = [{ key: "topic-1" }];
	renderPage();
	expect(screen.queryByText("Verification required")).toBeNull();
});
