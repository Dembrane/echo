// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AccessReportPanel } from "./AccessReportPanel";

const markReviewed = vi.fn(async () => {});
let last: { by: string; at: string } | null = null;

vi.mock("./i18n", () => ({ useRolesCatalog: () => true }));
vi.mock("./api", () => ({
	downloadReportCsv: async () => {},
	markReviewed: () => markReviewed(),
	useAccessReport: () => ({
		data: {
			agents: [
				{
					agent: "Research helper",
					connected_at: "2026-12-01T10:00:00Z",
					dembrane_support: false,
					email: "rita@example.test",
					expires_at: "2027-01-01T10:00:00Z",
					last_used_at: null,
					name: "Rita",
					user_id: "u1",
				},
			],
			invitations: [
				{
					email: "new@example.test",
					expires_at: "2027-01-01T10:00:00Z",
					invited_at: "2026-12-01T10:00:00Z",
					invited_by: "Alice",
					project_name: null,
					role: "member",
					workspace_name: null,
				},
			],
			last_review: last,
			people: [],
			webhooks: [],
		},
		isLoading: false,
	}),
}));

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia = ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
});

afterEach(() => {
	cleanup();
	last = null;
});

const panel = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<QueryClientProvider client={new QueryClient()}>
					<AccessReportPanel orgId="o1" />
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);

describe("AccessReportPanel", () => {
	it("lists open invitations and connected agents, and says when a list is empty", () => {
		panel();
		expect(screen.getByText("new@example.test")).toBeDefined();
		expect(screen.getByText("Research helper")).toBeDefined();
		expect(screen.getByText("Acts as Rita · rita@example.test")).toBeDefined();
		expect(screen.getByText("No webhooks are set up.")).toBeDefined();
	});

	it("counts no support visits in the plural, with a search hint that fits a phone", () => {
		panel();
		expect(screen.getByText("dembrane support visits")).toBeDefined();
		expect(
			screen
				.getByLabelText("Search people, workspaces or projects")
				.getAttribute("placeholder"),
		).toBe("Search");
	});

	it("records a review and shows the last one", async () => {
		panel();
		expect(screen.getByText("Not reviewed yet")).toBeDefined();
		fireEvent.click(screen.getByRole("button", { name: "Mark as reviewed" }));
		await vi.waitFor(() => expect(markReviewed).toHaveBeenCalled());
		cleanup();
		last = { at: "2026-12-12T10:00:00Z", by: "Erin Admin" };
		panel();
		expect(screen.getByTestId("access-last-review").textContent).toMatch(
			/^Last reviewed on .*2026.* by Erin Admin$/,
		);
	});
});
