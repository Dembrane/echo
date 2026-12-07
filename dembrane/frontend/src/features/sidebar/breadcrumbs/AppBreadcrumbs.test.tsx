// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveSidebarView } from "../hooks/useSidebarView";
import { AppBreadcrumbs } from "./AppBreadcrumbs";

// Mantine's hiddenFrom/visibleFrom read matchMedia, which jsdom lacks.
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
vi.mock("@/components/canvas/hooks", () => ({ useCanvas: () => ({}) }));
vi.mock("@/components/chat/hooks", () => ({ useChat: () => ({}) }));
vi.mock("@/components/conversation/hooks", () => ({
	useConversationById: () => ({}),
}));
vi.mock("@/components/project/hooks", () => ({ useProjectById: () => ({}) }));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({ workspaces: [] }),
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));

i18n.load("en-US", {});
i18n.activate("en-US");
afterEach(cleanup);

// The crumb reads the open ticket's number from the cache the ticket page fills.
const show = (path: string, seed?: (qc: QueryClient) => void) => {
	const qc = new QueryClient({
		defaultOptions: { queries: { gcTime: 0, retry: false } },
	});
	seed?.(qc);
	render(
		<QueryClientProvider client={qc}>
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<MemoryRouter initialEntries={[path]}>
						<AppBreadcrumbs />
					</MemoryRouter>
				</I18nProvider>
			</MantineProvider>
		</QueryClientProvider>,
	);
};

const crumbs = () =>
	screen
		.getByRole("navigation", { name: "Breadcrumb" })
		.textContent?.replace(/\s+/g, " ")
		.trim();

it.each(["/release-notes", "/en-US/release-notes?year=2025"])(
	"gives %s a global sidebar and a breadcrumb back to Home",
	(path) => {
		const [pathname, search] = path.split("?");
		expect(resolveSidebarView(pathname, search)).toMatchObject({
			params: {},
			scope: "user",
			view: "user-home",
		});
		show(path);
		expect(
			screen.getByRole("link", { name: "Home" }).getAttribute("href"),
		).toBe("/en-US/o");
		expect(screen.getByText("Release notes")).toBeTruthy();
	},
);

it("labels /w/new as Create workspace, matching the page heading", () => {
	show("/en-US/w/new?organisationId=org-1");
	expect(screen.getByText("Create workspace")).toBeTruthy();
	expect(screen.queryByText("Request workspace")).toBeNull();
});

const trail = (path: string) => {
	show(path);
	return screen.getByRole("navigation").textContent;
};

describe("the trail through Security and privacy", () => {
	it("ends at the area on its overview", () => {
		const text = trail("/en-US/o/org-1/settings/security/overview") ?? "";
		expect(text.endsWith("SettingsSecurity and privacy")).toBe(true);
		expect(screen.queryByText("Overview")).toBeNull();
	});

	it.each([
		["sign-in", "Sign-in"],
		["access", "Access report"],
		["roles", "Roles"],
		["audit-log", "Audit log"],
		["deleted-data", "Deleted data"],
	])("ends at the page's own name on %s", (section, name) => {
		const text = trail(`/en-US/o/org-1/settings/security/${section}`) ?? "";
		expect(text.endsWith(`Security and privacy${name}`)).toBe(true);
	});
});

it("names where in Support the page is, the open ticket by its number", () => {
	show("/en-US/support");
	expect(crumbs()).toBe("HomeSupport");
	cleanup();
	show("/en-US/support/new");
	expect(crumbs()).toBe("HomeSupportNew ticket");
	expect(
		screen.getByRole("link", { name: "Support" }).getAttribute("href"),
	).toBe("/en-US/support");
	cleanup();
	show("/en-US/support/t1", (qc) =>
		qc.setQueryData(["support", "tickets", "t1"], { id: "t1", number: 66 }),
	);
	expect(crumbs()).toBe("HomeSupport#66");
});

it("never reads the staff inbox as a customer's Support page, with or without a language", () => {
	for (const path of ["/admin/support/t1", "/en-US/admin/support/t1"]) {
		show(path, (qc) =>
			qc.setQueryData(["support", "tickets", "t1"], { id: "t1", number: 66 }),
		);
		expect(crumbs() ?? "").not.toContain("#66");
		cleanup();
	}
	show("/support/t1", (qc) =>
		qc.setQueryData(["support", "tickets", "t1"], { id: "t1", number: 66 }),
	);
	expect(crumbs()).toBe("HomeSupport#66");
});
