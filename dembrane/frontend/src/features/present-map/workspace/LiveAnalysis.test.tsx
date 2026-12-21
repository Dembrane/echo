// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { resetProcesses, trackProcess } from "@/features/processes/store";
import { bff } from "@/lib/bff";
import LiveAnalysis from "./LiveAnalysis";
import RoomSetup from "./PresentationSetup";
import { SessionTools } from "./SessionTools";

vi.mock("@/lib/bff", () => ({ bff: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/popcorn/AiBudgetNotice", () => ({
	AiBudgetNotice: () => null,
}));
vi.mock("@/components/workspace/AiBudgetWall", () => ({
	AiBudgetWall: () => null,
	useAiBudgetWall: () => ({ openFor: vi.fn() }),
}));
vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia = vi.fn().mockImplementation((media) => ({
		addEventListener() {},
		matches: false,
		media,
		removeEventListener() {},
	}));
});
afterEach(() => {
	cleanup();
	resetProcesses();
	vi.clearAllMocks();
});

it("keeps translation and reading progress with their units on the presentation editor", () => {
	const task = {
		href: "/present",
		projectId: "sample",
		tool: "present" as const,
	};
	trackProcess("translate", task, {
		detail: "0 of 49 texts translated",
		done: 0,
		total: 49,
	});
	trackProcess("read", task, {
		detail: "Reading 2 of 8 conversations…",
		done: 2,
		total: 8,
	});
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<MemoryRouter initialEntries={["/projects/sample"]}>
					<Routes>
						<Route
							path="/projects/:projectId"
							element={<SessionTools compact />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);
	expect(
		screen.queryByRole("link", { name: "Presentation editor" }),
	).toBeNull();
	const live = screen.getByRole("button", { name: "Live analysis" });
	expect(live.getAttribute("aria-description")).toBe(
		"0 of 49 texts translated · Reading 2 of 8 conversations…",
	);
	expect(bff.get).not.toHaveBeenCalled();
});

function open(
	session: object | null,
	canEdit = true,
	stakeholdersOnly = false,
) {
	vi.mocked(bff.get).mockResolvedValue({
		can_edit: canEdit,
		presentation: session,
	});
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<QueryClientProvider client={client}>
					<MemoryRouter>
						<LiveAnalysis
							projectId="sample"
							stakeholdersOnly={stakeholdersOnly}
						/>
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

const prepared = { id: "stage", settings: { public: true } };

it.each([
	{ canProject: true, offerSetup: true, session: null },
	{ canProject: false, offerSetup: false, session: null },
	{ canProject: true, offerSetup: false, session: prepared },
])(
	"offers a private preview from Present only on an unconfigured project with sharing enabled ($canProject, $offerSetup)",
	async ({ canProject, session, offerSetup }) => {
		vi.mocked(bff.get).mockImplementation(async (path) =>
			path.endsWith("/access")
				? { canProject, enabled: true }
				: { can_edit: true, presentation: session },
		);
		const client = new QueryClient();
		const invalidate = vi.spyOn(client, "invalidateQueries");
		render(
			<I18nProvider i18n={i18n}>
				<MantineProvider env="test">
					<QueryClientProvider client={client}>
						<MemoryRouter initialEntries={["/projects/sample"]}>
							<Routes>
								<Route
									path="/projects/:projectId"
									element={<RoomSetup enabled>Private selection</RoomSetup>}
								/>
							</Routes>
						</MemoryRouter>
					</QueryClientProvider>
				</MantineProvider>
			</I18nProvider>,
		);
		const options = { name: "Set up presentation" };
		if (!offerSetup) {
			expect(await screen.findByText("Private selection")).toBeTruthy();
			expect(screen.queryByRole("button", options)).toBeNull();
			expect(bff.get).toHaveBeenCalledTimes(canProject ? 2 : 1);
			expect(bff.post).not.toHaveBeenCalled();
			return;
		}
		const setup = await screen.findByRole("button", options);
		expect(bff.post).not.toHaveBeenCalled();
		vi.mocked(bff.post).mockResolvedValueOnce(prepared);
		fireEvent.click(setup);
		await waitFor(() =>
			expect(invalidate).toHaveBeenCalledWith({
				queryKey: ["project", "sample", "map-pilot", "host"],
			}),
		);
		expect(bff.post).toHaveBeenCalledExactlyOnceWith(
			"/present/projects/sample/default",
		);
	},
);

it("reads the current presentation without creating a session or running a model", async () => {
	open(null);
	const setup = await screen.findByRole("button", {
		name: "Set up presentation",
	});
	expect(bff.get).toHaveBeenCalledWith("/present/projects/sample");
	expect(bff.post).not.toHaveBeenCalled();
	vi.mocked(bff.post).mockResolvedValueOnce(prepared);
	fireEvent.click(setup);
	await screen.findByRole("button", { name: "Analyse once" });
	expect(bff.post).toHaveBeenCalledExactlyOnceWith(
		"/present/projects/sample/default",
	);
});
it("defaults to one read and warns when results may appear on a public screen", async () => {
	open(prepared);
	const once = await screen.findByRole("button", { name: "Analyse once" });
	expect(screen.getByText(/public presentation/)).toBeTruthy();
	expect(screen.getByText(/outside your current selection/)).toBeTruthy();
	expect(bff.post).not.toHaveBeenCalled();
	fireEvent.click(once);
	await waitFor(() =>
		expect(bff.post).toHaveBeenCalledWith("/popcorn/stage/refresh"),
	);
	expect(bff.post).toHaveBeenCalledTimes(1);
});
it("keeps the existing live session stoppable at the budget limit", async () => {
	open({ ...prepared, ai_budget: { exhausted: true }, loop: { mode: "live" } });
	fireEvent.click(await screen.findByRole("button", { name: "Stop live" }));
	await waitFor(() =>
		expect(bff.post).toHaveBeenCalledWith("/popcorn/stage/live/stop"),
	);
});
it("does not offer analysis to someone without permission to edit this presentation", async () => {
	open(prepared, false);
	await screen.findByText(/Only a project editor/);
	expect(screen.queryByRole("button")).toBeNull();
	expect(bff.post).not.toHaveBeenCalled();
});

it("offers only the missing project analysis, without enabling a public slide", async () => {
	open(prepared, true, true);
	const button = await screen.findByRole("button", {
		name: "Analyse stakeholders",
	});
	expect(screen.getByText(/across all project conversations/)).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Analyse once" })).toBeNull();
	expect(bff.post).not.toHaveBeenCalled();
	vi.mocked(bff.post).mockResolvedValueOnce({ status: "queued" });
	fireEvent.click(button);
	await screen.findByText(/Analysis requested/);
	expect(bff.post).toHaveBeenCalledExactlyOnceWith(
		"/present/projects/sample/map-pilot/stakeholders/prepare",
	);
});

it("leaves stakeholder analysis disabled when the allowance runs out", async () => {
	open({ ...prepared, ai_budget: { exhausted: true } }, true, true);
	const button = await screen.findByRole("button", {
		name: "Analyse stakeholders",
	});
	expect(button.hasAttribute("disabled")).toBe(true);
	expect(bff.post).not.toHaveBeenCalled();
});
