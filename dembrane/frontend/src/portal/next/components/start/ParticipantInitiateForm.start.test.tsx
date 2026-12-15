// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ParticipantInitiateForm } from "./ParticipantInitiateForm";

// Starting a conversation with the real mutation, navigation and router: only the request is
// faked, so these see how many conversations a participant ends up with.

const initiate = vi.hoisted(() => vi.fn());

vi.mock("posthog-js", () => ({ default: { capture: () => {} } }));
vi.mock("@/lib/api", () => ({ initiateConversation: initiate }));
vi.mock("@/components/common/Toaster", () => ({ toast: { error: vi.fn() } }));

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
	if (!globalThis.ResizeObserver) {
		globalThis.ResizeObserver = class {
			disconnect() {}
			observe() {}
			unobserve() {}
		};
	}
});

afterEach(() => {
	cleanup();
	initiate.mockReset();
});

const tags = [
	{ id: "t1", text: "Red" },
	{ id: "t2", text: "Blue" },
] as unknown as Project["tags"];

const start = (overrides: Partial<Project>, search = "") => {
	const project = {
		default_conversation_ask_for_participant_name: false,
		id: "p1",
		tags: [],
		...overrides,
	} as unknown as Project;
	const router = createMemoryRouter(
		[
			{
				element: <ParticipantInitiateForm project={project} />,
				path: "/:language/:projectId/start",
			},
			{ element: <p>recording screen</p>, path: "*" },
		],
		{ initialEntries: [`/en-US/p1/start${search}`] },
	);
	render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<RouterProvider router={router} />
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return router;
};

const settle = () => act(() => new Promise((done) => setTimeout(done, 100)));
const failed = { response: { data: { detail: "boom" }, status: 500 } };

it("asks once when an automatic start fails, then waits for the participant", async () => {
	initiate.mockRejectedValue(failed);
	start({});
	await screen.findByTestId("portal-initiate-error-alert");
	await settle();
	expect(initiate).toHaveBeenCalledTimes(1);

	initiate.mockResolvedValue({ id: "c1" });
	fireEvent.click(screen.getByTestId("portal-initiate-next-button"));
	await screen.findByText("recording screen");
	expect(initiate).toHaveBeenCalledTimes(2);
});

it("creates one conversation when Continue is pressed during an automatic start", async () => {
	let land: (conversation: { id: string }) => void = () => {};
	initiate.mockReturnValue(
		new Promise((resolve) => {
			land = resolve;
		}),
	);
	const router = start({ tags }, "?skipOnboarding=1");
	await waitFor(() => expect(initiate).toHaveBeenCalledTimes(1));

	const form = screen.getByTestId("portal-initiate-form");
	fireEvent.click(screen.getByTestId("portal-initiate-next-button"));
	fireEvent.submit(form);
	await settle();
	await act(async () => land({ id: "c1" }));

	await screen.findByText("recording screen");
	expect(initiate).toHaveBeenCalledTimes(1);
	expect(router.state.location.pathname).toBe("/en-US/p1/conversation/c1");
});

it("keeps the typed name when starting fails, and sends it on retry", async () => {
	initiate.mockRejectedValueOnce(failed).mockResolvedValue({ id: "c1" });
	start({ default_conversation_ask_for_participant_name: true });
	const name = screen.getByTestId<HTMLInputElement>(
		"portal-initiate-name-input",
	);
	fireEvent.change(name, { target: { value: "Table 4" } });
	fireEvent.click(screen.getByTestId("portal-initiate-next-button"));
	await screen.findByTestId("portal-initiate-error-alert");
	await settle();

	expect(name.value).toBe("Table 4");
	fireEvent.click(screen.getByTestId("portal-initiate-next-button"));
	await screen.findByText("recording screen");
	expect(initiate.mock.lastCall?.[0]).toMatchObject({ name: "Table 4" });
});

it("shows the tags the link preselected", () => {
	start({ tags }, "?tags=red");
	expect(
		document.querySelector(".mantine-MultiSelect-pill")?.textContent,
	).toContain("Red");
});
