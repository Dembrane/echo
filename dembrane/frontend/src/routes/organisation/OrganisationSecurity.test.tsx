// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { OrganisationRoute } from "./OrganisationRoute";

vi.mock("@posthog/react", () => ({ usePostHog: () => null }));
vi.mock("@/components/security/OrgSecurityRoute", () => ({
	OrgSecurityRoute: ({ tab, orgName }: { tab: string; orgName: string }) => (
		<div data-testid="security">
			{orgName}: {tab}
		</div>
	),
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/hooks/useV2Me", () => ({ useV2Me: () => ({ data: undefined }) }));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({ setWorkspace: () => {}, workspaces: [] }),
}));
vi.mock("@/features/accounts/help/tasksSummary", () => ({
	useTasksSummary: () => ({ data: [] }),
}));
vi.mock("@/components/roles/api", () => ({
	useOrgRoles: () => ({ data: undefined }),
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
	window.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const Where = () => {
	const { pathname, search, hash } = useLocation();
	return <div data-testid="where">{`${pathname}${search}${hash}`}</div>;
};

const open = (path: string, role = "owner") => {
	vi.stubGlobal(
		"fetch",
		vi.fn(
			async (input: RequestInfo | URL) =>
				new Response(
					JSON.stringify(
						String(input).endsWith("/orgs/o1")
							? { id: "o1", name: "Harbour", role }
							: [],
					),
					{ headers: { "Content-Type": "application/json" } },
				),
		),
	);
	render(
		<QueryClientProvider
			client={
				new QueryClient({ defaultOptions: { queries: { retry: false } } })
			}
		>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={[path]}>
						<Where />
						<Routes>
							<Route
								path="/:language/o/:organisationId/*"
								element={<OrganisationRoute />}
							/>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
};

const where = () => screen.getByTestId("where").textContent;

describe("an organisation's Security and privacy", () => {
	it.each([
		["settings/roles", "roles"],
		["settings/access-report", "access"],
		["settings/deletion", "deleted-data"],
		["settings/security", "sign-in"],
	])("takes the old address %s to its tab", async (old, tab) => {
		open(`/en-US/o/o1/${old}`);
		expect((await screen.findByTestId("security")).textContent).toBe(
			`Harbour: ${tab}`,
		);
		expect(where()).toBe(`/en-US/o/o1/settings/security/${tab}`);
	});

	it("keeps what Microsoft sent back on the way to the Sign-in tab", async () => {
		open("/en-US/o/o1/settings/security?sso_test=ok#top");
		await screen.findByTestId("security");
		expect(where()).toBe(
			"/en-US/o/o1/settings/security/sign-in?sso_test=ok#top",
		);
	});

	it("opens a tab at its own address", async () => {
		open("/en-US/o/o1/settings/security/audit-log");
		expect((await screen.findByTestId("security")).textContent).toBe(
			"Harbour: audit-log",
		);
		expect(where()).toBe("/en-US/o/o1/settings/security/audit-log");
	});

	it("is not shown to a member", async () => {
		open("/en-US/o/o1/settings/security/overview", "member");
		await waitFor(() => expect(screen.getByText("Harbour")).toBeDefined());
		expect(screen.queryByTestId("security")).toBeNull();
	});
});
