// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AccountCardT } from "@/features/accounts/contract/contract.gen";
import { V2_ME_KEY } from "@/hooks/useV2Me";
import { theme } from "@/theme";
import { staffBillingKeys } from "../billing/api";
import { gtmKeys } from "../gtm";
import { org360Keys } from "./api";
import { OrgFocusPanel } from "./OrgFocusPanel";

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia ||= ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as typeof window.matchMedia;
});
afterEach(cleanup);

const ORG = "org-1";
const inDays = (d: number) => new Date(Date.now() + d * 864e5).toISOString();
const card = (stage: string | null) =>
	({
		documents: [],
		organisation: { account_stage: stage, id: ORG, name: "Org" },
		tasks: [],
		usage: { projects: 1, workspaces: 1 },
	}) as unknown as AccountCardT;
const deal = (stage: string) => ({
	expected_close_date: null,
	expected_value_cents: null,
	id: `d-${stage}`,
	kind: "new_business",
	name: `Deal ${stage}`,
	org_id: ORG,
	owner_email: null,
	owner_name: null,
	stage,
});

function show(
	stage: string | null,
	deals: unknown[],
	expiresInDays: number | null,
	policies = ["staff:accounts", "staff:billing", "staff:gtm_signals"],
) {
	const qc = new QueryClient({
		defaultOptions: {
			queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
		},
	});
	qc.setQueryData(V2_ME_KEY, {
		directus_user_id: "viewer",
		is_staff: true,
		staff_policies: policies,
	});
	qc.setQueryData(org360Keys.deals(ORG), deals);
	qc.setQueryData(org360Keys.compliance(ORG), { documents: [], records: [] });
	qc.setQueryData(staffBillingKeys.orgSummary(ORG), {
		accounts:
			expiresInDays === null
				? []
				: [
						{
							active_workspace_count: 1,
							org_id: ORG,
							seat_count: 3,
							tier: "Pioneer",
							tier_expires_at: inDays(expiresInDays),
						},
					],
	});
	qc.setQueryData(gtmKeys.org(ORG), { links: [], node: null, week_starts: [] });
	render(
		<MantineProvider theme={theme}>
			<I18nProvider i18n={i18n}>
				<QueryClientProvider client={qc}>
					<MemoryRouter>
						<OrgFocusPanel orgId={ORG} card={card(stage)} />
					</MemoryRouter>
				</QueryClientProvider>
			</I18nProvider>
		</MantineProvider>,
	);
}
const cards = () =>
	["org-focus-renewal", "org-focus-sales", "org-focus-gtm"].filter((id) =>
		screen.queryByTestId(id),
	);

describe("OrgFocusPanel", () => {
	it("hides cached billing and network summaries without the corresponding grants", () => {
		show("prospect", [], 10, ["staff:accounts"]);
		expect(cards()).toEqual([]);
	});
	it("shows go-to-market for a prospect without an open deal", () => {
		show("prospect", [], null);
		expect(cards()).toEqual(["org-focus-gtm"]);
	});

	it("shows sales instead once a deal is open", () => {
		show("prospect", [deal("proposal")], null);
		expect(cards()).toEqual(["org-focus-sales"]);
	});

	it("shows the renewal when a subscription ends within 90 days, and nothing otherwise", () => {
		show("customer", [deal("won")], 30);
		expect(cards()).toEqual(["org-focus-renewal"]);
		cleanup();
		show("customer", [deal("won")], 200);
		expect(screen.queryByTestId("org-focus-panel")).toBeNull();
	});
});
