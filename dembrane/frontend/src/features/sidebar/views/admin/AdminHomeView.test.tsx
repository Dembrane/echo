// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import {
	STAFF_POLICIES,
	type StaffAccessSubject,
} from "@/features/staff/shell/navConfig";
import { RailProvider } from "../../shell/rail";

const mocks = vi.hoisted(() => ({
	me: {
		is_staff: true,
	} as StaffAccessSubject | null,
	openTriage: 0,
	requests: [] as string[],
}));

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));

vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({ data: mocks.me }),
}));

vi.mock("@/lib/apiJson", () => ({
	apiJson: async (url: string) => {
		mocks.requests.push(url);
		return { total_open: mocks.openTriage };
	},
}));

const { AdminHomeView } = await import("./AdminHomeView");

const LocationProbe = () => {
	const { pathname, search } = useLocation();
	return (
		<output data-testid="location">
			{pathname}
			{search}
		</output>
	);
};

const ProgrammaticNav = () => {
	const navigate = useNavigate();
	return (
		<div>
			<button
				type="button"
				data-testid="jump-automation-runs"
				onClick={() => navigate("/en-US/staff/objects/automation-runs")}
			>
				Jump automation runs
			</button>
			<button
				type="button"
				data-testid="jump-support-ticket"
				onClick={() => navigate("/en-US/staff/support/ticket-9")}
			>
				Jump support ticket
			</button>
			<button
				type="button"
				data-testid="jump-overview"
				onClick={() => navigate("/en-US/staff/overview")}
			>
				Jump overview
			</button>
		</div>
	);
};

function renderAdminSidebar({
	inRail = false,
	url = "/en-US/staff/overview",
}: {
	inRail?: boolean;
	url?: string;
} = {}) {
	const client = new QueryClient();
	return render(
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider env="test">
					<MemoryRouter initialEntries={[url]}>
						<RailProvider inRail={inRail}>
							<AdminHomeView />
						</RailProvider>
						<LocationProbe />
						<ProgrammaticNav />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
}

const currentLocation = () => screen.getByTestId("location").textContent;

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	globalThis.ResizeObserver ||= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver;
});

beforeEach(() => {
	vi.stubGlobal(
		"matchMedia",
		vi.fn().mockImplementation((media: string) => ({
			addEventListener: vi.fn(),
			addListener: vi.fn(),
			dispatchEvent: vi.fn(),
			matches: false,
			media,
			onchange: null,
			removeEventListener: vi.fn(),
			removeListener: vi.fn(),
		})),
	);
	mocks.me = { is_staff: true, staff_policies: STAFF_POLICIES };
	mocks.openTriage = 0;
	mocks.requests = [];
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const link = (name: string) => screen.getByRole("link", { name });
const button = (name: string) => screen.getByRole("button", { name });
const absent = (name: string) =>
	expect(screen.queryByRole("link", { name })).toBeNull();

describe("workflow navigation", () => {
	it("opens the eight workflows directly and keeps triage and home above them", async () => {
		mocks.openTriage = 7;
		renderAdminSidebar();
		expect(link("Staff dashboard").getAttribute("href")).toBe("/en-US/");
		expect(link("Overview").getAttribute("href")).toBe("/en-US/staff/overview");
		expect(
			await screen.findByRole("link", { name: /Triage\s*7/ }),
		).toBeTruthy();
		expect(mocks.requests).toEqual(["/v2/admin/triage/count"]);
		for (const name of [
			"Sales",
			"Support",
			"Go-To-Market",
			"Communications",
			"Accounting",
			"Renewals",
			"Analytics",
			"Access",
		]) {
			expect(link(name)).toBeTruthy();
		}
		expect(
			screen.queryByRole("button", { name: /^(Workflows|Objects)$/ }),
		).toBeNull();
		absent("Organisations");
	});
	it("does not fetch either queue or the badge without an inbox grant", () => {
		mocks.me = { is_staff: true, staff_policies: ["staff:billing"] };
		renderAdminSidebar({ url: "/en-US/staff/workflows/accounting" });
		expect(screen.queryByRole("link", { name: /^Triage/ })).toBeNull();
		expect(mocks.requests).toEqual([]);
	});
	it("keeps the canonical table and originating workflow, including after a refresh", () => {
		renderAdminSidebar();
		fireEvent.click(link("Sales"));
		expect(currentLocation()).toBe("/en-US/staff/workflows/sales");
		expect(link("Quotes")).toBeTruthy();
		absent("Invoices");
		fireEvent.click(link("Organisations"));
		const salesUrl = "/en-US/staff/organisations?workflow=sales";
		expect(currentLocation()).toBe(salesUrl);
		cleanup();
		renderAdminSidebar({ url: salesUrl });
		expect(link("Sales")).toBeTruthy();
		fireEvent.click(button("All workflows"));
		expect(currentLocation()).toBe(salesUrl);
		fireEvent.click(link("Go-To-Market"));
		expect(link("Organisations").getAttribute("href")).toBe(
			"/en-US/staff/organisations?workflow=gtm",
		);
		expect(link("Partnerships")).toBeTruthy();
		absent("Quotes");
	});
	it("resolves a record deep link and follows programmatic navigation", () => {
		renderAdminSidebar({ url: "/en-US/staff/deals/d1?workflow=sales" });
		expect(link("Quotes")).toBeTruthy();
		fireEvent.click(screen.getByTestId("jump-support-ticket"));
		expect(link("Tickets")).toBeTruthy();
		expect(link("Canned replies")).toBeTruthy();
		absent("Quotes");
		fireEvent.click(screen.getByTestId("jump-automation-runs"));
		expect(link("Automation runs")).toBeTruthy();
		fireEvent.click(screen.getByTestId("jump-overview"));
		expect(link("Triage").textContent).toBe("Triage");
		absent("Tickets");
	});
	it("finds junctions by either side and opens the live grants table", () => {
		renderAdminSidebar({ url: "/en-US/staff/workflows/access" });
		expect(link("Policies")).toBeTruthy();
		expect(link("Grants")).toBeTruthy();
		fireEvent.click(button("Find a table"));
		const input = screen.getByRole("searchbox");
		fireEvent.change(input, { target: { value: "nothing-here" } });
		expect(screen.getByText("No matching tables")).toBeTruthy();
		fireEvent.change(input, { target: { value: "staff policies" } });
		expect(link("Grants")).toBeTruthy();
		absent("Deals");
		fireEvent.click(link("Grants"));
		expect(currentLocation()).toBe(
			"/en-US/staff/objects/policy-grants?workflow=access",
		);
		expect(link("System access")).toBeTruthy();
	});
	it("does not reveal tables through back, search or a forged workflow hint", () => {
		mocks.me = { is_staff: true, staff_policies: ["staff:support"] };
		renderAdminSidebar({ url: "/en-US/staff/objects/tickets?workflow=access" });
		expect(link("Tickets")).toBeTruthy();
		absent("People");
		absent("Access");
		absent("Grants");
		absent("Support sessions");
		fireEvent.click(button("Find a table"));
		absent("People");
		absent("Grants");
		fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
		expect(link("Support")).toBeTruthy();
		fireEvent.click(button("All workflows"));
		expect(link("Triage")).toBeTruthy();
		absent("Overview");
		absent("Sales");
	});
	it("makes a permitted table reachable without granting its parent workflow", () => {
		mocks.me = { is_staff: true, staff_policies: ["staff:partners"] };
		renderAdminSidebar();
		expect(link("Partnerships").getAttribute("href")).toBe(
			"/en-US/staff/partners",
		);
		absent("Go-To-Market");
		absent("Accounting");
	});
	it.each([
		null,
		{ is_staff: true },
		{ is_staff: true, staff_policies: ["staff:support_open"] },
		{ is_staff: false, staff_policies: ["staff:support"] },
	])("does not infer read access for %j", (me) => {
		mocks.me = me;
		renderAdminSidebar({ url: "/en-US/staff/support" });
		absent("Triage");
		absent("Overview");
		absent("Tickets");
		absent("Support");
		expect(screen.queryByRole("button", { name: "Find a table" })).toBeNull();
	});
	it("keeps the compact rail navigable by name", () => {
		renderAdminSidebar({
			inRail: true,
			url: "/en-US/staff/workflows/accounting",
		});
		expect(link("Invoices")).toBeTruthy();
		fireEvent.click(button("All workflows"));
		fireEvent.click(link("Support"));
		expect(link("Tickets")).toBeTruthy();
	});
});
