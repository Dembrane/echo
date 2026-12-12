// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import * as fx from "../contract/fixtures.gen";

const ORG = fx.accountCard.organisation.id;

vi.mock("../api/client", async (importOriginal) => ({
	...(await importOriginal<typeof import("../api/client")>()),
	call: vi.fn(async (name: string) => {
		if (name === "listAccounts")
			return {
				...fx.accountList,
				accounts: fx.accountList.accounts.map((a) => ({
					...a,
					open_tickets: 3,
				})),
			};
		if (name === "listDemos") return { demos: [] };
		if (name === "accountCard")
			return { ...fx.accountCard, open_tickets: 2, total_tickets: 9 };
		return {};
	}),
}));
vi.mock("../i18n", () => ({
	AccountsI18n: ({ children }: { children: React.ReactNode }) => children,
	useAccountsCatalog: () => true,
}));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({
		data: {
			directus_user_id: "staff",
			is_staff: true,
			staff_policies: ["staff:accounts"],
		},
		isLoading: false,
	}),
}));
vi.mock("@/hooks/useI18nNavigate", () => ({ useI18nNavigate: () => vi.fn() }));
vi.mock("@posthog/react", () => ({ usePostHog: () => undefined }));

const { AccountsPanel } = await import("./AccountsPanel");
const { AccountCardRoute } = await import("./AccountCardRoute");

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia ??= ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
	globalThis.ResizeObserver ??= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver;
	Element.prototype.scrollIntoView ??= () => {};
});
afterEach(cleanup);

const open = (url: string, path: string, element: React.ReactNode) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<QueryClientProvider
					client={
						new QueryClient({ defaultOptions: { queries: { retry: false } } })
					}
				>
					<MemoryRouter initialEntries={[url]}>
						<Routes>
							<Route path={path} element={element} />
						</Routes>
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);

it("the accounts list shows each organisation's open tickets", async () => {
	open("/en-US/staff/accounts", "/:language/staff/accounts", <AccountsPanel />);
	const [row] = await screen.findAllByTestId("account-row");
	expect(screen.getByRole("columnheader", { name: "Tickets" })).toBeTruthy();
	expect(within(row).getByTestId("account-open-tickets").textContent).toBe("3");
});

it("the card counts open and total tickets and links to the inbox filtered to the organisation", async () => {
	open(
		`/en-US/staff/accounts/${ORG}`,
		"/:language/staff/accounts/:orgId",
		<AccountCardRoute />,
	);
	const link = await screen.findByTestId("account-ticket-counts");
	expect(link.textContent).toBe("All support tickets: 2 open · 9 total");
	expect(link.getAttribute("href")).toBe(`/en-US/staff/support?org=${ORG}`);
});
