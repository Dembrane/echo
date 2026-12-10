// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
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
import type { StaffAccessSubject } from "@/features/staff/shell/navConfig";
import { RailProvider } from "../../shell/rail";

const mocks = vi.hoisted(() => ({
	me: {
		is_staff: true,
	} as StaffAccessSubject | null,
	openTriage: 0,
}));

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));

vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({ data: mocks.me }),
}));

vi.mock("@/features/staff/triage/api", () => ({
	useTriageQueue: () => ({
		data: {
			counts: {
				all: mocks.openTriage,
				feedback: 0,
				proposal: 0,
				signup: 0,
				snoozed: 0,
				support: 0,
				task: 0,
				training: 0,
			},
			items: [],
		},
	}),
}));

const { AdminHomeView } = await import("./AdminHomeView");

const LocationProbe = () => {
	const { pathname } = useLocation();
	return <output data-testid="location">{pathname}</output>;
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
	return render(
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
		</I18nProvider>,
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
	mocks.me = { is_staff: true };
	mocks.openTriage = 0;
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const FOLDERS = [
	"Accounts & CRM",
	"Billing",
	"Support",
	"Communications",
	"Content & training",
	"Trust & access",
	"Automations",
];

/** Folder rows carry no count badge: the accessible name is the folder title. */
const folderButton = (name: string) => screen.getByRole("button", { name });

describe("AdminHomeView root level", () => {
	it("shows Overview, Triage, Workflows and Objects on /staff/overview, with no Configuration", () => {
		renderAdminSidebar({ url: "/en-US/staff/overview" });

		const backLink = screen.getByRole("link", { name: "Staff dashboard" });
		expect(backLink.getAttribute("href")).toBe("/en-US/");

		const overviewLink = screen.getByRole("link", { name: "Overview" });
		expect(overviewLink.getAttribute("href")).toBe("/en-US/staff/overview");

		const triageLink = screen.getByRole("link", { name: "Triage" });
		expect(triageLink.getAttribute("href")).toBe("/en-US/staff/triage");

		const workflowsBtn = screen.getByRole("button", { name: "Workflows" });
		const objectsBtn = screen.getByRole("button", { name: "Objects" });
		for (const btn of [workflowsBtn, objectsBtn]) {
			// Leading Phosphor icon + trailing CaretRight push chevron
			expect(btn.querySelectorAll("svg")).toHaveLength(2);
		}
		expect(screen.queryByRole("button", { name: "Configuration" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Records" })).toBeNull();

		expect(screen.queryByRole("link", { name: "Support" })).toBeNull();
		expect(screen.queryByRole("link", { name: "Organisations" })).toBeNull();
	});

	it("shows the open triage badge only when count is greater than 0", () => {
		mocks.openTriage = 7;
		renderAdminSidebar({ url: "/en-US/staff/overview" });
		expect(screen.getByRole("link", { name: /Triage\s*7/ })).toBeTruthy();

		cleanup();
		mocks.openTriage = 0;
		renderAdminSidebar({ url: "/en-US/staff/overview" });
		const triageLink = screen.getByRole("link", { name: "Triage" });
		expect(triageLink.textContent).toBe("Triage");
	});

	it("shows root view on /staff/triage", () => {
		renderAdminSidebar({ url: "/en-US/staff/triage" });

		expect(screen.getByRole("link", { name: "Staff dashboard" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Workflows" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Objects" })).toBeTruthy();
	});

	it("hides drill-down groups and folders that have no visible items for the current staff policies", () => {
		mocks.me = {
			is_staff: true,
			staff_policies: ["staff:automations"],
		};
		renderAdminSidebar({ url: "/en-US/staff/overview" });

		expect(screen.getByRole("link", { name: "Overview" })).toBeTruthy();
		expect(screen.getByRole("link", { name: "Triage" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Workflows" })).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "Objects" }));
		expect(folderButton("Automations")).toBeTruthy();
		expect(screen.queryByRole("button", { name: /Billing/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Accounts & CRM/ })).toBeNull();
	});

	it("shows only permitted items inside a drilled-in group", () => {
		mocks.me = {
			is_staff: true,
			staff_policies: ["staff:support"],
		};
		renderAdminSidebar({ url: "/en-US/staff/overview" });

		fireEvent.click(screen.getByRole("button", { name: "Workflows" }));
		expect(screen.getByRole("link", { name: "Support" })).toBeTruthy();
		expect(screen.queryByRole("link", { name: "Sales" })).toBeNull();
		expect(screen.queryByRole("link", { name: "Accounting" })).toBeNull();
		expect(screen.queryByRole("link", { name: "Access" })).toBeNull();
	});
});

describe("AdminHomeView drill-down and back navigation", () => {
	it("drills into Workflows and returns to root without navigating", () => {
		renderAdminSidebar({ url: "/en-US/staff/overview" });

		fireEvent.click(screen.getByRole("button", { name: "Workflows" }));
		expect(currentLocation()).toBe("/en-US/staff/overview");
		expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
			"Support",
			"Sales",
			"Go-To-Market",
			"Communications",
			"Renewals",
			"Accounting",
			"Analytics",
			"Access",
		]);
		expect(
			screen.getByRole("link", { name: "Access" }).getAttribute("href"),
		).toBe("/en-US/staff/workflows/access");

		// Back returns to root without changing the URL
		fireEvent.click(screen.getByRole("button", { name: "Workflows" }));
		expect(currentLocation()).toBe("/en-US/staff/overview");
		expect(screen.getByRole("link", { name: "Overview" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Objects" })).toBeTruthy();
	});

	it("drills Objects into seven domain folders without counts, then into a folder and back", () => {
		renderAdminSidebar({ url: "/en-US/staff/overview" });

		fireEvent.click(screen.getByRole("button", { name: "Objects" }));
		expect(currentLocation()).toBe("/en-US/staff/overview");
		const folderNames = within(screen.getByRole("navigation"))
			.getAllByRole("button")
			.map((b) => b.textContent)
			.filter((text) => text !== "Objects");
		expect(folderNames).toEqual(FOLDERS);
		for (const name of FOLDERS) expect(folderButton(name)).toBeTruthy();
		// Folders list no tables until one is opened.
		expect(screen.queryByRole("link", { name: "Organisations" })).toBeNull();

		const tables = (folder: string) => {
			fireEvent.click(folderButton(folder));
			const links = screen.getAllByRole("link").map((a) => a.textContent);
			// The back button names the open folder; no subtitle repeats it.
			expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
			expect(screen.queryByRole("button", { name: "Objects" })).toBeNull();
			// Back to the folder list
			fireEvent.click(screen.getByRole("button", { name: folder }));
			expect(screen.getByRole("button", { name: "Objects" })).toBeTruthy();
			return links;
		};

		expect(tables("Accounts & CRM")).toEqual([
			"Organisations",
			"People",
			"Deals",
			"Quotes",
			"Partnerships",
		]);
		expect(tables("Billing")).toEqual([
			"Subscriptions",
			"Invoices",
			"Plans & limits",
		]);
		expect(tables("Support")).toEqual([
			"Tickets",
			"Support sessions",
			"Canned replies",
		]);
		expect(tables("Communications")).toEqual([
			"Campaigns",
			"In-app banners",
			"Email consent",
			"Email suppressions",
		]);
		expect(tables("Content & training")).toEqual([
			"Shared workspaces",
			"Resources",
			"Certificates",
		]);
		expect(tables("Trust & access")).toEqual([
			"Staff",
			"Compliance",
			"Response feedback",
			"Policies",
			"Systems",
			"System access",
			"Staff API keys",
			"Audit log",
		]);
		expect(tables("Automations")).toEqual(["Automations", "Automation runs"]);

		// From the folder list, back goes to root.
		expect(folderButton("Billing")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Objects" }));
		expect(screen.getByRole("link", { name: "Overview" })).toBeTruthy();
		expect(currentLocation()).toBe("/en-US/staff/overview");
	});
});

describe("AdminHomeView URL synchronization", () => {
	it("opens the object's folder on a deep link and keeps the URL when clicking back", () => {
		renderAdminSidebar({ url: "/en-US/staff/organisations/org-42" });

		expect(screen.getByRole("button", { name: "Accounts & CRM" })).toBeTruthy();
		const orgLink = screen.getByRole("link", { name: "Organisations" });
		expect(orgLink.getAttribute("aria-current")).toBe("page");
		expect(screen.queryByRole("link", { name: "Overview" })).toBeNull();

		// Back goes to the folder list, then to root, without leaving the record.
		fireEvent.click(screen.getByRole("button", { name: "Accounts & CRM" }));
		expect(currentLocation()).toBe("/en-US/staff/organisations/org-42");
		expect(folderButton("Trust & access")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Objects" }));
		expect(screen.getByRole("link", { name: "Overview" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Workflows" })).toBeTruthy();
	});

	it("opens the Trust & access folder on a new object route", () => {
		renderAdminSidebar({ url: "/en-US/staff/objects/staff-api-keys" });
		expect(screen.getByRole("button", { name: "Trust & access" })).toBeTruthy();
		expect(
			screen
				.getByRole("link", { name: "Staff API keys" })
				.getAttribute("aria-current"),
		).toBe("page");
	});

	it("opens directly in Workflows on /staff/workflows/access", () => {
		renderAdminSidebar({ url: "/en-US/staff/workflows/access" });
		expect(screen.getByRole("button", { name: "Workflows" })).toBeTruthy();
		expect(
			screen.getByRole("link", { name: "Access" }).getAttribute("aria-current"),
		).toBe("page");
	});

	it("syncs the open folder when pathname changes via programmatic navigation", () => {
		renderAdminSidebar({ url: "/en-US/staff/overview" });
		expect(screen.getByRole("link", { name: "Overview" })).toBeTruthy();

		// Jump to an object route (e.g. via command palette)
		fireEvent.click(screen.getByTestId("jump-automation-runs"));
		expect(currentLocation()).toBe("/en-US/staff/objects/automation-runs");
		expect(screen.getByRole("button", { name: "Automations" })).toBeTruthy();
		expect(screen.getByRole("link", { name: "Automation runs" })).toBeTruthy();

		// Jump to a nested Workflows route
		fireEvent.click(screen.getByTestId("jump-support-ticket"));
		expect(currentLocation()).toBe("/en-US/staff/support/ticket-9");
		expect(screen.getByRole("button", { name: "Workflows" })).toBeTruthy();
		expect(screen.getByRole("link", { name: "Support" })).toBeTruthy();

		// Jump back to top-level Overview
		fireEvent.click(screen.getByTestId("jump-overview"));
		expect(currentLocation()).toBe("/en-US/staff/overview");
		expect(screen.getByRole("link", { name: "Overview" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Objects" })).toBeTruthy();
	});
});

describe("AdminHomeView collapsed rail support", () => {
	it("renders icons and tooltips for root rows, folders, and the sub-view back button", () => {
		mocks.openTriage = 3;
		renderAdminSidebar({ inRail: true, url: "/en-US/staff/overview" });

		const backLink = screen.getByRole("link", { name: "Staff dashboard" });
		const overview = screen.getByRole("link", { name: "Overview" });
		const triage = screen.getByRole("link", { name: /Triage\s*3/ });
		const workflows = screen.getByRole("button", { name: "Workflows" });
		const objects = screen.getByRole("button", { name: "Objects" });

		for (const el of [backLink, overview, triage, workflows, objects]) {
			expect(el.querySelector("svg")).not.toBeNull();
		}

		expect(screen.getByTestId("rail-badge-dot")).toBeTruthy();

		// Hovering a group button shows its tooltip
		fireEvent.mouseEnter(objects);
		expect(screen.getByRole("tooltip").textContent).toBe("Objects");
		fireEvent.mouseLeave(objects);

		// Drilling into Objects in rail mode shows an icon-only Back button with tooltip
		fireEvent.click(objects);
		const subBack = screen.getByRole("button", { name: "Objects" });
		expect(subBack.querySelector("svg")).not.toBeNull();
		expect(screen.getByText("Objects").className).toContain("sr-only");
		fireEvent.mouseEnter(subBack);
		expect(screen.getByRole("tooltip").textContent).toBe("Objects");
		fireEvent.mouseLeave(subBack);

		// Folders are icon buttons; counts never add a rail dot.
		const accounts = folderButton("Accounts & CRM");
		expect(accounts.querySelector("svg")).not.toBeNull();
		expect(screen.queryAllByTestId("rail-badge-dot")).toHaveLength(0);

		fireEvent.click(accounts);
		const orgLink = screen.getByRole("link", { name: "Organisations" });
		expect(orgLink.querySelector("svg")).not.toBeNull();
		// Folder labels collapse to icons only in the rail
		expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);

		// Back twice in rail mode returns to root without changing URL
		fireEvent.click(screen.getByRole("button", { name: "Accounts & CRM" }));
		fireEvent.click(screen.getByRole("button", { name: "Objects" }));
		expect(currentLocation()).toBe("/en-US/staff/overview");
		expect(screen.getByRole("link", { name: "Overview" })).toBeTruthy();
	});
});
