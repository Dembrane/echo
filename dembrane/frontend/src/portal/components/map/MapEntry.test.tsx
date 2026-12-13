// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import posthog from "posthog-js";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ADMIN_BASE_URL } from "@/config";
import { MapEntryButton, StartProjectLink } from "./MapEntry";

const state = vi.hoisted(() => ({
	offer: true as boolean | undefined,
	preview: false,
}));

vi.mock("@/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/config")>()),
	get IS_PORTAL_PREVIEW() {
		return state.preview;
	},
}));

vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: { id: "p-1", is_dembrane_event_cta_enabled: state.offer },
		isLoading: false,
	}),
}));

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const PROJECT = "0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c";
const TOKEN = `r1.${"A1b2-C3d4_".repeat(5)}xyz`;
const assign = vi.fn();
const realLocation = window.location;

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
	vi.mocked(posthog.capture).mockClear();
	assign.mockClear();
	state.offer = true;
	state.preview = false;
	Object.defineProperty(window, "location", {
		configurable: true,
		value: realLocation,
	});
});

/** Where a navigation lands, with what it carried. */
const Probe = () => {
	const location = useLocation();
	return (
		<div
			data-testid="probe"
			data-path={`${location.pathname}${location.search}`}
			data-own={String((location.state as { own?: boolean } | null)?.own)}
		/>
	);
};

const renderAt = (ui: ReactNode) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/here"]}>
					<Routes>
						<Route path="/here" element={ui} />
						<Route path="*" element={<Probe />} />
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

const stubAssign = () =>
	Object.defineProperty(window, "location", {
		configurable: true,
		value: { ...realLocation, assign },
	});

it("See the map is a button that navigates, carrying whether it is the participant's own", async () => {
	renderAt(<MapEntryButton to={`/${PROJECT}/receipt?k=x&view=map`} own />);
	const button = await screen.findByTestId("portal-map-entry-button");
	expect(button.tagName).toBe("BUTTON");
	expect(button.getAttribute("href")).toBeNull();
	expect(button.textContent).toBe("See the map");
	const notice = screen.getByText(
		"After you open the map, this receipt is read-only.",
	);
	expect(button.getAttribute("aria-describedby")).toBe(notice.id);
	expect(button.dataset.variant).toBe("filled");
	fireEvent.click(button);
	const probe = await screen.findByTestId("probe");
	expect(probe.dataset.path).toMatch(
		new RegExp(`/${PROJECT}/receipt\\?k=x&view=map$`),
	);
	expect(probe.dataset.own).toBe("true");
});

it("See the map from a shared receipt is not the reader's own", async () => {
	renderAt(<MapEntryButton to="/p/receipt?k=x&view=map" />);
	const button = await screen.findByTestId("portal-map-entry-button");
	expect(button.hasAttribute("aria-describedby")).toBe(false);
	expect(screen.queryByText(/this receipt is read-only/)).toBeNull();
	fireEvent.click(button);
	expect((await screen.findByTestId("probe")).dataset.own).toBe("false");
});

it("the start link reads Start your own project, for a participant and a reader alike", async () => {
	const own = renderAt(
		<StartProjectLink projectId={PROJECT} token={TOKEN} own />,
	);
	expect(
		(await screen.findByTestId("portal-start-project-link")).textContent,
	).toBe("Start your own project");
	own.unmount();
	renderAt(<StartProjectLink projectId={PROJECT} token={TOKEN} />);
	expect(
		(await screen.findByTestId("portal-start-project-link")).textContent,
	).toBe("Start your own project");
});

it("the start link is a button to the dashboard's /start/receipt, never an href", async () => {
	renderAt(<StartProjectLink projectId={PROJECT} token={TOKEN} own />);
	const link = await screen.findByTestId("portal-start-project-link");
	expect(link.tagName).toBe("BUTTON");
	expect(link.getAttribute("href")).toBeNull();
	stubAssign();
	fireEvent.click(link);
	expect(assign).toHaveBeenCalledTimes(1);
	const url = new URL(assign.mock.calls[0][0]);
	expect(url.origin).toBe(new URL(ADMIN_BASE_URL).origin);
	expect(url.pathname.endsWith("/start/receipt")).toBe(true);
	expect(url.searchParams.get("p")).toBe(PROJECT);
	expect(url.searchParams.get("k")).toBe(TOKEN);
	// Counts and ids only: never the token.
	expect(posthog.capture).toHaveBeenCalledWith("portal_start_project_clicked", {
		project_id: PROJECT,
		surface: "receipt",
	});
	expect(JSON.stringify(vi.mocked(posthog.capture).mock.calls)).not.toContain(
		"r1.",
	);
});

it("the start link is hidden when the host switched dembrane's offers off", async () => {
	state.offer = false;
	renderAt(<StartProjectLink projectId={PROJECT} token={TOKEN} own />);
	await new Promise((r) => setTimeout(r, 0));
	expect(screen.queryByTestId("portal-start-project-link")).toBeNull();
});

it("the start link does nothing in the host's preview", async () => {
	state.preview = true;
	renderAt(<StartProjectLink projectId={PROJECT} token={TOKEN} own />);
	const link = await screen.findByTestId("portal-start-project-link");
	stubAssign();
	fireEvent.click(link);
	expect(assign).not.toHaveBeenCalled();
	expect(posthog.capture).not.toHaveBeenCalled();
});
