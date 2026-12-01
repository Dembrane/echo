// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	clearAllParticipantTokens,
	getParticipantToken,
	setParticipantToken,
} from "@/lib/participantToken";
import { ParticipantPostConversation } from "./ParticipantPostConversation";

const projectState = vi.hoisted(() => ({
	data: {
		default_conversation_ask_for_participant_email: false,
		default_conversation_finish_text: null,
		id: "p-1",
		is_dembrane_event_cta_enabled: false,
		is_project_notification_subscription_allowed: false,
	},
}));

vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: projectState.data,
		isLoading: false,
	}),
}));

vi.mock("@/portal/routes/useSubmitNotificationParticipant", () => ({
	useSubmitNotificationParticipant: () => ({
		isPending: false,
		mutate: vi.fn(),
	}),
}));

vi.mock("@/portal/components/ParticipantShareModal", () => ({
	ParticipantShareModal: () => null,
}));

vi.mock("@/portal/components/finish/DembraneEventCta", () => ({
	DembraneEventCta: () => null,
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
	projectState.data = {
		default_conversation_ask_for_participant_email: false,
		default_conversation_finish_text: null,
		id: "p-1",
		is_dembrane_event_cta_enabled: false,
		is_project_notification_subscription_allowed: false,
	};
});

const renderFinish = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/p-1/conversation/c-1/finish"]}>
					<Routes>
						<Route
							path="/:projectId/conversation/:conversationId/finish"
							element={<ParticipantPostConversation />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

it("clears the participant token on finish when no email subscription form is shown", () => {
	setParticipantToken("c-1", "p1.done.sig");
	renderFinish();
	expect(getParticipantToken("c-1")).toBeNull();
});

it("keeps the token while the finish email form is open and clears it on exit", () => {
	projectState.data.default_conversation_ask_for_participant_email = true;
	setParticipantToken("c-1", "p1.email.sig");
	const view = renderFinish();
	expect(getParticipantToken("c-1")).toBe("p1.email.sig");

	view.unmount();
	expect(getParticipantToken("c-1")).toBeNull();
});
