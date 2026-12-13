// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ComplianceGovernancePanel } from "@/features/staff/governance/ComplianceGovernancePanel";
import { theme } from "@/theme";
import { AccessWorkflowView } from "./AccessWorkflowView";
import { AccountingWorkflowView } from "./AccountingWorkflowView";
import { RenewalsWorkflowView } from "./RenewalsWorkflowView";
import { SalesWorkflowView } from "./SalesWorkflowView";

beforeAll(() => {
	i18n.loadAndActivate({ locale: "en-US", messages: {} });
	window.matchMedia ||= (query: string) => ({
		addEventListener() {},
		addListener() {},
		dispatchEvent() {
			return false;
		},
		matches: false,
		media: query,
		onchange: null,
		removeEventListener() {},
		removeListener() {},
	});
	window.ResizeObserver ||= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function open(ui: ReactNode, policies: string[]) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	function simulate(grants: string[]) {
		qc.setQueryData(["v2", "me"], {
			directus_user_id: "test",
			is_staff: true,
			staff_policies: grants,
			staff_read_only: [],
		});
	}
	simulate(policies);
	const requests: string[] = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const url = String(input);
		requests.push(url);
		return Response.json({
			accounts: [],
			invoices: [],
			items: [],
			keys: [],
			policies: [],
			practitioners: [],
			principals: [],
			records: [],
			views: [],
		});
	});
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test" theme={theme}>
				<QueryClientProvider client={qc}>
					<MemoryRouter>{ui}</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
	return { requests, simulate };
}

describe("workflow permissions", () => {
	it("training only loads certificates, then switches to compliance after a grant change", async () => {
		const { requests, simulate } = open(<RenewalsWorkflowView />, [
			"staff:training",
		]);
		await waitFor(() =>
			expect(requests.some((url) => url.includes("/practitioners"))).toBe(true),
		);
		expect(
			screen
				.getByRole("tab", { name: /Certificates/ })
				.getAttribute("aria-selected"),
		).toBe("true");
		expect(screen.queryByRole("tab", { name: /Trials/ })).toBeNull();
		expect(requests.some((url) => /compliance|billing-rollup/.test(url))).toBe(
			false,
		);
		await act(async () => simulate(["staff:accounts"]));
		await waitFor(() =>
			expect(
				screen
					.getByRole("tab", { name: /Compliance/ })
					.getAttribute("aria-selected"),
			).toBe("true"),
		);
		expect(screen.queryByRole("tab", { name: /Certificates/ })).toBeNull();
		expect(requests.some((url) => url.includes("billing-rollup"))).toBe(false);
	});
	it("billing alone does not request or count partner commissions", async () => {
		const { requests } = open(<AccountingWorkflowView />, ["staff:billing"]);
		await waitFor(() =>
			expect(requests.some((url) => url.includes("billing-rollup"))).toBe(true),
		);
		expect(requests.some((url) => url.includes("commissions"))).toBe(false);
		expect(screen.queryByText(/Commissions awaiting payout/)).toBeNull();
		expect(screen.queryByRole("tab", { name: /commissions/i })).toBeNull();
	});
	it("grant administration alone does not query support visits or audit history", async () => {
		const { requests } = open(<AccessWorkflowView />, ["staff:grant"]);
		await waitFor(() =>
			expect(requests.some((url) => url.includes("/access/matrix"))).toBe(true),
		);
		expect(
			screen.queryByRole("tab", { name: /Active support sessions|Audit log/ }),
		).toBeNull();
		expect(requests.some((url) => /staff-roster|audit-events/.test(url))).toBe(
			false,
		);
	});
	it("accounts can inspect compliance without an audit or privacy grant", async () => {
		const { requests } = open(<ComplianceGovernancePanel />, [
			"staff:accounts",
		]);
		await waitFor(() =>
			expect(requests.some((url) => url.includes("/compliance"))).toBe(true),
		);
		expect(requests.some((url) => /audit-events|staff-roster/.test(url))).toBe(
			false,
		);
		expect(screen.queryByRole("tab", { name: /audit log|GDPR/i })).toBeNull();
	});
	it("a sales workflow without automation permission offers no automations tab", async () => {
		const { requests } = open(<SalesWorkflowView />, ["staff:accounts"]);
		await waitFor(() => expect(requests.length).toBeGreaterThan(0));
		expect(screen.queryByRole("tab", { name: "Automations" })).toBeNull();
		expect(requests.some((url) => url.includes("automations"))).toBe(false);
	});
});
