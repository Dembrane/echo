// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	clearAllParticipantTokens,
	getParticipantToken,
	setParticipantToken,
} from "@/lib/participantToken";
import { ParticipantStartRoute } from "./ParticipantStart";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/hooks/useVisitorBeacon", () => ({ useVisitorBeacon: vi.fn() }));
vi.mock("@/components/common/Logo", () => ({
	Logo: () => <div data-testid="logo" />,
}));
vi.mock("@/portal/components/start/InAppBrowserNotice", () => ({
	InAppBrowserNotice: () => null,
}));
vi.mock("@/portal/next/components/start/ParticipantOnboardingCards", () => ({
	default: () => <div data-testid="onboarding" />,
}));
const project = vi.hoisted(() => ({
	current: { id: "p-1", is_ai_available: true, is_taking_recordings: false },
	error: null as unknown,
}));
vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: project.error ? undefined : project.current,
		error: project.error,
		isLoading: false,
	}),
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
	project.error = null;
	project.current = {
		id: "p-1",
		is_ai_available: true,
		is_taking_recordings: false,
	};
});

const renderStart = (path = "/p-1/start") =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={[path]}>
					<Routes>
						<Route
							path="/:projectId/start"
							element={<ParticipantStartRoute />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

it("lets typed text start while only recording is closed", () => {
	renderStart("/p-1/start?mode=text");
	expect(screen.getByTestId("onboarding")).toBeTruthy();
	expect(screen.queryByTestId("portal-not-taking-recordings")).toBeNull();
});

it("shows typed text the same not-taking-recordings page once AI is unavailable", () => {
	project.current = {
		id: "p-1",
		is_ai_available: false,
		is_taking_recordings: false,
	};
	renderStart("/p-1/start?mode=text");
	// Text mode records nothing, so it says responses; no plan or budget words.
	expect(screen.getByTestId("portal-not-taking-recordings").textContent).toBe(
		"This project isn't taking responses right now.",
	);
	expect(screen.queryByTestId("onboarding")).toBeNull();
});

it("shows the not-taking-recordings page under the portal logo", () => {
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/p-1/start"]}>
					<Routes>
						<Route
							path="/:projectId/start"
							element={<ParticipantStartRoute />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);
	expect(screen.getByTestId("portal-not-taking-recordings").textContent).toBe(
		"This project isn't taking recordings right now.",
	);
	const header = screen.getByTestId("portal-header");
	expect(header.className).toContain("mx-auto");
	expect(header.contains(screen.getByTestId("logo"))).toBe(true);
	expect(screen.queryByTestId("onboarding")).toBeNull();
});

it("clears leftover participant tokens when starting a new session", () => {
	setParticipantToken("c-previous", "p1.old.sig");
	renderStart("/p-1/start?mode=text");
	expect(getParticipantToken("c-previous")).toBeNull();
});

const apiError = (code: string) =>
	Object.assign(new Error("Forbidden"), {
		isAxiosError: true,
		response: { data: { code }, status: 403 },
	});

it("tells participants a held link is not open yet, under the portal logo", async () => {
	project.error = apiError("share_gate.awaiting_organiser");
	renderStart();
	expect(
		(await screen.findByTestId("portal-not-open-yet")).textContent,
	).toContain(
		"This link is not open yet. The organiser is still setting it up.",
	);
	expect(screen.getByTestId("logo")).toBeTruthy();
	expect(screen.queryByTestId("portal-error-alert")).toBeNull();
});

it("keeps the support message for other load errors", async () => {
	project.error = apiError("project.not_found");
	renderStart();
	expect(await screen.findByTestId("portal-error-alert")).toBeTruthy();
	expect(screen.queryByTestId("portal-not-open-yet")).toBeNull();
});
