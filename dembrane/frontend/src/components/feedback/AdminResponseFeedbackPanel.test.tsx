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
	within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import type { AdminResponseFeedbackFilters } from "./hooks";

const rows = [
	{
		comment: null,
		context: { chat_mode: "overview", project_chat_id: "chat-1" },
		date_created: "2026-08-20T10:00:00Z",
		id: "fb-1",
		org_name: "City of Utrecht",
		project_id: "proj-1",
		project_name: "Community Workshop",
		rating: "up" as const,
		reasons: [] as string[],
		response_snapshot: "The answer was helpful.",
		target_id: "m-1",
		target_type: "chat_message" as const,
		user_email: "host@example.test",
		user_name: "Sam Host",
		workspace_id: "ws-1",
		workspace_name: "Civic Team",
	},
	{
		comment: "The dates are off",
		context: {
			chat_mode: "agentic",
			project_chat_id: "chat-2",
			prompt: "When did the forum take place?",
			session_replay_url: "https://eu.posthog.com/replay/abc",
		},
		date_created: "2026-08-21T10:00:00Z",
		id: "fb-2",
		org_name: null,
		project_id: "proj-2",
		project_name: "Civic Forum",
		rating: "down" as const,
		reasons: ["incorrect"],
		response_snapshot: "The response had wrong dates.",
		target_id: "m-2",
		target_type: "chat_message" as const,
		user_email: "participant@example.com",
		user_name: null,
		workspace_id: "ws-2",
		workspace_name: "Forum Team",
	},
];

let mockTotal = 243;
const hookCalls: AdminResponseFeedbackFilters[] = [];
const mockRefetch = vi.fn();

vi.mock("./hooks", async (importOriginal) => ({
	...(await importOriginal<typeof import("./hooks")>()),
	useAdminResponseFeedback: (filters: AdminResponseFeedbackFilters) => {
		hookCalls.push(filters);
		return {
			data: { items: rows, limit: 200, page: filters.page, total: mockTotal },
			isLoading: false,
			refetch: mockRefetch,
		};
	},
}));

import { AdminResponseFeedbackPanel } from "./AdminResponseFeedbackPanel";

const wrap = (ui: React.ReactElement) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<QueryClientProvider
					client={
						new QueryClient({
							defaultOptions: { queries: { retry: false } },
						})
					}
				>
					<MemoryRouter>{ui}</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);

const stubFetch = (
	triageStates: Record<
		string,
		{ linked_ticket_id: string | null; triage_status: string }
	> = {},
) => {
	const asked: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			asked.push(url);
			if (url.endsWith("/v2/me"))
				return Response.json({
					directus_user_id: "viewer",
					is_staff: true,
					staff_policies: ["staff:feedback", "staff:support"],
				});
			if (url.includes("/v2/admin/views")) {
				return new Response(JSON.stringify({ views: [] }), {
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/triage-states")) {
				return new Response(JSON.stringify(triageStates), {
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({}), {
				headers: { "Content-Type": "application/json" },
			});
		}),
	);
	return asked;
};

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");

	// MantineProvider reads the OS color scheme on mount; jsdom has no
	// matchMedia, so stub a minimal (always non-matching) implementation.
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

	window.ResizeObserver =
		window.ResizeObserver ||
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
});

beforeEach(() => {
	mockTotal = 243;
	hookCalls.length = 0;
	mockRefetch.mockClear();
	if (typeof window.localStorage?.clear === "function") {
		window.localStorage.clear();
	}
});

afterEach(() => {
	vi.unstubAllGlobals();
	cleanup();
});

describe("AdminResponseFeedbackPanel", () => {
	it("lists compact rows and opens a drawer with the detail, without leaking emails in the list", async () => {
		stubFetch();
		wrap(<AdminResponseFeedbackPanel />);
		const table = within(screen.getByRole("table"));

		expect(hookCalls[0]).toMatchObject({
			limit: 200,
			page: 1,
		});
		expect(hookCalls[0]?.targetType).toBeUndefined();
		expect(hookCalls[0]?.rating).toBeUndefined();
		expect(hookCalls[0]?.reason).toBeUndefined();
		expect(hookCalls[0]?.chatMode).toBeUndefined();

		expect(screen.getByTestId("response-feedback-range").textContent).toBe(
			"Showing 1-200 of 243",
		);
		expect(table.getByText("Incorrect or made up")).toBeTruthy();
		expect(table.getByText("When did the forum take place?")).toBeTruthy();
		expect(table.getByText("City of Utrecht")).toBeTruthy();
		expect(table.getByText("Civic Team")).toBeTruthy();
		expect(table.getByText("Community Workshop")).toBeTruthy();
		expect(table.getByText("Forum Team")).toBeTruthy();
		expect(table.getByText("Civic Forum")).toBeTruthy();
		expect(table.getByText("Agentic")).toBeTruthy();
		expect(screen.queryByText("The dates are off")).toBeNull();
		expect(screen.queryByText("participant@example.com")).toBeNull();

		fireEvent.click(table.getByText("When did the forum take place?"));
		const drawer = within(
			await screen.findByTestId("response-feedback-drawer"),
		);
		expect(
			await drawer.findByText("The response had wrong dates."),
		).toBeTruthy();
		expect(drawer.getByText("The dates are off")).toBeTruthy();
		expect(drawer.getByText("Host's feedback")).toBeTruthy();
		expect(
			within(drawer.getByTestId("response-feedback-exchange")).getByText(
				"When did the forum take place?",
			),
		).toBeTruthy();
		expect(drawer.getByText("Agentic")).toBeTruthy();
		expect(drawer.getByText("participant@example.com")).toBeTruthy();
		expect(
			drawer.getByText("Open replay").closest("a")?.getAttribute("href"),
		).toBe("https://eu.posthog.com/replay/abc");

		// Previous steps to the first row; previous is then disabled at the start.
		fireEvent.click(drawer.getByTestId("response-feedback-previous"));
		expect(await drawer.findByText("The answer was helpful.")).toBeTruthy();
		expect(drawer.getByText("Sam Host")).toBeTruthy();
		expect(drawer.getByText("host@example.test")).toBeTruthy();
		expect(
			(drawer.getByTestId("response-feedback-previous") as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	it("hides pagination when total fits on a single page", () => {
		mockTotal = 2;
		stubFetch();
		wrap(<AdminResponseFeedbackPanel />);

		expect(screen.queryByTestId("response-feedback-range")).toBeNull();
	});

	it("filters client-side with presets and steps only over visible rows", async () => {
		stubFetch();
		wrap(<AdminResponseFeedbackPanel />);

		const presetGroup = within(
			screen.getByRole("group", { name: "Preset views" }),
		);
		fireEvent.click(presetGroup.getByRole("button", { name: /Thumbs down/ }));
		const table = within(screen.getByRole("table"));
		expect(table.getByText("When did the forum take place?")).toBeTruthy();
		expect(table.queryByText("City of Utrecht")).toBeNull();

		fireEvent.click(table.getByText("When did the forum take place?"));
		const drawer = within(
			await screen.findByTestId("response-feedback-drawer"),
		);
		expect(
			(drawer.getByTestId("response-feedback-previous") as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(drawer.getByTestId("response-feedback-next") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		fireEvent.click(presetGroup.getByRole("button", { name: /Thumbs up/ }));
		const upTable = within(screen.getByRole("table"));
		expect(upTable.getByText("City of Utrecht")).toBeTruthy();
		expect(upTable.queryByText("When did the forum take place?")).toBeNull();

		fireEvent.click(presetGroup.getByRole("button", { name: /With note/ }));
		const noteTable = within(screen.getByRole("table"));
		expect(noteTable.getByText("When did the forum take place?")).toBeTruthy();
		expect(noteTable.getByText("The dates are off")).toBeTruthy();
		expect(noteTable.queryByText("City of Utrecht")).toBeNull();
	});

	it("shows each row's triage with its ticket, and the follow-up bar in the drawer", async () => {
		const asked = stubFetch({
			"fb-2": { linked_ticket_id: "tk-1", triage_status: "ticket_opened" },
		});
		wrap(<AdminResponseFeedbackPanel />);
		const mark = await screen.findByTestId("response-feedback-triage");
		expect(mark.textContent).toContain("Ticket opened");
		expect(
			within(mark).getByText("Ticket").closest("a")?.getAttribute("href"),
		).toContain("/staff/support/tk-1");
		expect(screen.getAllByTestId("response-feedback-triage")).toHaveLength(1);
		expect(
			asked.some((url) => url.includes("/triage-states?ids=fb-1%2Cfb-2")),
		).toBe(true);

		const table = within(screen.getByRole("table"));
		fireEvent.click(table.getByText("When did the forum take place?"));
		const drawer = within(
			await screen.findByTestId("response-feedback-drawer"),
		);
		expect(
			(await drawer.findByTestId("feedback-triage-status")).textContent,
		).toBe("Ticket opened");
	});

	it("supports Refresh in primaryAction and filters untriaged negative rows with Needs follow-up", async () => {
		stubFetch();
		wrap(<AdminResponseFeedbackPanel />);

		fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
		expect(mockRefetch).toHaveBeenCalledTimes(1);

		// fb-2 is thumbs down and untriaged; fb-1 is thumbs up.
		fireEvent.click(screen.getByRole("button", { name: "Needs follow-up" }));
		const table = within(screen.getByRole("table"));
		expect(table.getByText("When did the forum take place?")).toBeTruthy();
		expect(table.queryByText("City of Utrecht")).toBeNull();
	});
});
