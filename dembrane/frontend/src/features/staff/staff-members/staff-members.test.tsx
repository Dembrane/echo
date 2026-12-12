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
	within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { toast } from "@/components/common/Toaster";
import { theme } from "@/theme";
import { isValidHttpsUrl, type StaffMemberRecord } from "./api";
import { StaffMembersPage } from "./StaffMembersPage";

const STAFF_FIXTURES: StaffMemberRecord[] = [
	{
		active_account_manager: true,
		app_user_id: "staff-1",
		bio: "Leads municipal customer onboarding across the Netherlands.",
		cal_booking_url: "https://cal.com/jorim/intro",
		directus_user_id: "dir-1",
		display_name: "Jorim",
		email: "jorim@dembrane.com",
		job_title: "Founder & account lead",
		managed_orgs: [
			{ id: "org-utrecht", name: "Gemeente Utrecht", stage: "negotiation" },
			{ id: "org-eindhoven", name: "Gemeente Eindhoven", stage: "customer" },
		],
		phone_number: "+31 6 4120 8891",
		policies: ["staff:accounts", "staff:grant"],
		updated_at: "2026-12-08T10:00:00Z",
	},
	{
		active_account_manager: false,
		app_user_id: "staff-2",
		bio: null,
		cal_booking_url: null,
		directus_user_id: "dir-2",
		display_name: "Sanne de Vries",
		email: "sanne@dembrane.com",
		job_title: "Support engineer",
		managed_orgs: [],
		phone_number: null,
		policies: ["staff:support"],
		updated_at: "2026-12-07T09:00:00Z",
	},
];

function renderPage(ui: ReactElement) {
	const queryClient = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	queryClient.setQueryData(["v2", "me"], {
		directus_user_id: "dir-1",
		is_staff: true,
		staff_policies: [
			"staff:accounts",
			"staff:grant",
			"staff:audit",
			"staff:billing",
			"staff:support_open",
			"staff:automations",
		],
		staff_read_only: [],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme}>
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={["/en-US/staff/staff-members"]}>
						{ui}
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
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
	globalThis.ResizeObserver ??= class {
		disconnect() {}
		observe() {}
		unobserve() {}
	};
	Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("isValidHttpsUrl", () => {
	it("accepts https URLs and rejects http, javascript, and malformed values", () => {
		expect(isValidHttpsUrl("https://cal.com/jorim/intro")).toBe(true);
		expect(isValidHttpsUrl("http://cal.com/jorim/intro")).toBe(false);
		expect(isValidHttpsUrl("javascript:alert(1)")).toBe(false);
		expect(isValidHttpsUrl("not-a-url")).toBe(false);
		expect(isValidHttpsUrl("")).toBe(false);
		expect(isValidHttpsUrl(null)).toBe(false);
	});
});

describe("StaffMembersPage", () => {
	it("renders KPI summary, directory rows, tel: links, cal.com status, presets, and search", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/views")) {
				return new Response(JSON.stringify({ views: [] }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			}
			return new Response(JSON.stringify({ staff_members: STAFF_FIXTURES }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			});
		});

		renderPage(<StaffMembersPage />);

		expect(await screen.findByText("Jorim")).toBeTruthy();
		expect(screen.getByText("Sanne de Vries")).toBeTruthy();

		// KPI strip values
		const summary = screen.getByRole("region", {
			name: "Staff directory summary",
		});
		expect(summary.textContent).toContain("Total staff");
		expect(summary.textContent).toContain("With cal.com link");
		expect(summary.textContent).toContain("With phone number");
		expect(summary.textContent).toContain("Active account managers");

		// Phone link and cal.com Connected badge
		const phoneLink = screen.getByRole("link", { name: "+31 6 4120 8891" });
		expect(phoneLink.getAttribute("href")).toBe("tel:+31641208891");
		expect(screen.getByText("Connected")).toBeTruthy();
		const externalCalLink = screen.getByRole("link", {
			name: "Open cal.com link for Jorim",
		});
		expect(externalCalLink.getAttribute("href")).toBe(
			"https://cal.com/jorim/intro",
		);
		expect(externalCalLink.getAttribute("target")).toBe("_blank");

		// Preset: Account managers
		fireEvent.click(screen.getByRole("button", { name: /Account managers/ }));
		expect(screen.getByText("Jorim")).toBeTruthy();
		expect(screen.queryByText("Sanne de Vries")).toBeNull();

		// Preset: Missing booking link
		fireEvent.click(
			screen.getByRole("button", { name: /Missing booking link/ }),
		);
		expect(screen.queryByText("Jorim")).toBeNull();
		expect(screen.getByText("Sanne de Vries")).toBeTruthy();

		// Preset: All + search across all
		fireEvent.click(screen.getByRole("button", { name: /^All/ }));
		fireEvent.click(screen.getByRole("button", { name: "Search" }));
		fireEvent.change(
			screen.getByLabelText("Search by name, email, or job title"),
			{
				target: { value: "support" },
			},
		);
		expect(screen.queryByText("Jorim")).toBeNull();
		expect(screen.getByText("Sanne de Vries")).toBeTruthy();
	});

	it("opens the edit drawer, validates https:// cal.com URLs, lists managed organisations, and saves changes via PATCH", async () => {
		const toastSuccess = vi
			.spyOn(toast, "success")
			.mockImplementation(() => "");
		let capturedBody: Record<string, unknown> | null = null;
		let capturedUrl = "";
		let capturedMethod = "";

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (url.includes("/v2/admin/views")) {
				return new Response(JSON.stringify({ views: [] }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			}
			if (method === "PATCH") {
				capturedUrl = url;
				capturedMethod = method;
				capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
					string,
					unknown
				>;
				return new Response(
					JSON.stringify({
						staff_member: {
							...STAFF_FIXTURES[0],
							...capturedBody,
							updated_at: "2026-12-09T12:00:00Z",
						},
					}),
					{
						headers: { "Content-Type": "application/json" },
						status: 200,
					},
				);
			}
			return new Response(JSON.stringify({ staff_members: STAFF_FIXTURES }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			});
		});

		renderPage(<StaffMembersPage />);
		expect(await screen.findByText("Jorim")).toBeTruthy();

		const editButtons = screen.getAllByRole("button", { name: "Edit" });
		fireEvent.click(editButtons[0]);

		const drawer = await screen.findByTestId("split-drawer");
		expect(within(drawer).getByText("Managed organisations")).toBeTruthy();
		expect(within(drawer).getByText("Gemeente Utrecht")).toBeTruthy();

		const orgLinks = within(drawer).getAllByRole("link", { name: "Org 360" });
		expect(orgLinks[0].getAttribute("href")).toBe(
			"/en-US/staff/accounts/org-utrecht",
		);
		const roomLinks = within(drawer).getAllByRole("link", {
			name: "Sales data room",
		});
		expect(roomLinks[0].getAttribute("href")).toBe("/o/org-utrecht/room");

		// Invalid non-https cal.com URL shows validation error and disables save
		const calInput = within(drawer).getByLabelText("cal.com booking link");
		fireEvent.change(calInput, {
			target: { value: "http://cal.com/jorim/insecure" },
		});
		expect(
			within(drawer).getByText("Enter a valid https:// booking URL."),
		).toBeTruthy();
		expect(
			within(drawer).queryByRole("link", { name: "Open link ↗" }),
		).toBeNull();
		const saveBtn = within(drawer).getByRole("button", {
			name: "Save profile",
		}) as HTMLButtonElement;
		expect(saveBtn.disabled).toBe(true);

		// Valid https:// URL enables preview link and save
		fireEvent.change(calInput, {
			target: { value: "https://cal.com/jorim/30min" },
		});
		const previewLink = within(drawer).getByRole("link", {
			name: "Open link ↗",
		});
		expect(previewLink.getAttribute("href")).toBe(
			"https://cal.com/jorim/30min",
		);
		expect(saveBtn.disabled).toBe(false);

		fireEvent.change(within(drawer).getByLabelText("Phone number"), {
			target: { value: "+31 6 5555 1234" },
		});
		fireEvent.change(within(drawer).getByLabelText("Job title"), {
			target: { value: "Managing partner" },
		});

		fireEvent.click(saveBtn);

		await waitFor(() => {
			expect(capturedMethod).toBe("PATCH");
		});
		expect(capturedUrl).toContain("/v2/admin/staff-members/staff-1");
		expect(capturedBody).toEqual({
			active_account_manager: true,
			bio: "Leads municipal customer onboarding across the Netherlands.",
			cal_booking_url: "https://cal.com/jorim/30min",
			job_title: "Managing partner",
			phone_number: "+31 6 5555 1234",
		});
		expect(toastSuccess).toHaveBeenCalledWith("Staff member profile saved");
	});
});
