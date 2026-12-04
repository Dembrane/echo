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
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SignInState } from "@/components/organisation/microsoft/useSignIn";
import type { AccessRow } from "@/components/roles/api";
import { OrgSecurityRoute } from "./OrgSecurityRoute";

vi.mock("@posthog/react", () => ({ usePostHog: () => null }));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/components/settings/hooks", () => ({
	useAuditLogMetadata: () => ({ data: undefined }),
	useAuditLogsExport: () => ({ isPending: false }),
	useAuditLogsQuery: () => ({
		data: {
			items: [
				{
					action_label: "Change project",
					actor: { email: "ada@harbour.example", kind: "user" },
					id: 1,
					result: "denied",
					timestamp: "2026-12-01T09:00:00Z",
				},
			],
		},
	}),
	useAuditRetention: () => ({
		data: { hold_months: 84, hold_until: null, months: 18 },
	}),
	useSetAuditRetention: () => ({}),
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

const signIn = (secret_state: "ok" | "expiring" = "ok"): SignInState => ({
	connection: {
		client_id: "c1",
		enforced: true,
		last_error: null,
		last_tested_at: "2026-12-01T09:00:00.000Z",
		last_tested_by: "Ada Owner",
		owners_keep_password: true,
		secret_expires_on: "2026-12-30",
		secret_last4: "7Q2x",
		secret_state,
		status: "ok",
		tenant_id: "t1",
	},
	domains: [
		{
			domain: "harbour.example",
			id: "d1",
			last_checked_at: null,
			record_name: "",
			record_value: "",
			verified: true,
		},
	],
	enforce: { allowed: true, needs_domain: false, needs_test: false },
	redirect_uri: "",
});

const NOT_SET_UP: SignInState = {
	connection: null,
	domains: [],
	enforce: { allowed: false, needs_domain: true, needs_test: true },
	redirect_uri: "",
};

const row = (over: Partial<AccessRow>): AccessRow => ({
	access: "direct",
	covers_open_projects: true,
	custom_role: null,
	dembrane_support: false,
	email: "ada@harbour.example",
	expires_at: null,
	extra_permissions: [],
	granted_by: null,
	invitation_accepted_at: null,
	invited_by: null,
	last_sign_in_at: null,
	name: "Ada Owner",
	project_id: null,
	project_name: null,
	role: "owner",
	since: null,
	two_step_sign_in: true,
	user_id: "u1",
	workspace_id: "w1",
	workspace_name: "Quay",
	...over,
});

const PEOPLE = [
	row({}),
	row({
		email: "noor@agency.example",
		name: "Noor Outside",
		role: "external",
		user_id: "u2",
	}),
	row({
		access: "support",
		dembrane_support: true,
		email: "",
		expires_at: "2026-12-31T00:00:00Z",
		name: "Mees Support",
		role: "admin",
		two_step_sign_in: null,
		user_id: "u3",
	}),
];

const DELETED = {
	deleted_at: "2026-12-01T12:00:00Z",
	deleted_by_name: "Ada Owner",
	destroy_after: "2026-12-08T12:00:00Z",
	destroying: false,
	id: "w9",
	name: "Pilot 2025",
	type: "workspace",
};

const Where = () => {
	const { pathname, search } = useLocation();
	return <div data-testid="where">{`${pathname}${search}`}</div>;
};

const show = ({
	state = signIn(),
	deleted = [DELETED] as (typeof DELETED)[],
	destroyed = 8,
} = {}) => {
	const asked: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const path = String(input).split("/v2/orgs/o1/")[1]?.split("?")[0] ?? "";
			asked.push(path);
			const answers: Record<string, unknown> = {
				"access-report": {
					matrix: { permissions: [], roles: [] },
					people: PEOPLE,
				},
				"deletion/log": {
					page: 1,
					page_size: 50,
					records: [],
					total: destroyed,
				},
				"deletion/settings": { grace_days: 7, mode: "execute" },
				"deletion/workspaces": {
					grace_days: 7,
					items: deleted,
					mode: "execute",
				},
				roles: { roles: [{ id: "r1", name: "Archivist" }] },
				"session-policy": { absolute_minutes: 720, idle_minutes: 30 },
				"sign-in": state,
			};
			return new Response(JSON.stringify(answers[path] ?? {}), {
				headers: { "Content-Type": "application/json" },
				status: path in answers ? 200 : 404,
			});
		}),
	);
	render(
		<QueryClientProvider
			client={
				new QueryClient({ defaultOptions: { queries: { retry: false } } })
			}
		>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={["/o/o1/settings/security/overview"]}>
						<Where />
						<OrgSecurityRoute orgId="o1" orgName="Harbour" tab="overview" />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return asked;
};

const area = (tab: string) => screen.getByTestId(`security-area-${tab}`);

/** The value beside a name in an area's list. */
const value = (tab: string, name: string) =>
	within(area(tab)).getByText(name).nextElementSibling?.textContent;

const drawn = async () => {
	await within(await screen.findByTestId("security-area-sign-in")).findByText(
		"Longest time signed in",
	);
	await within(area("access")).findByText("Your roles");
	await within(area("deleted-data")).findByText("Time to restore");
	await within(area("audit-log")).findByText("Keep entries for");
};

describe("the Security and privacy overview", () => {
	it("names the page and its six tabs, in order", async () => {
		show();
		expect(
			(await screen.findAllByRole("tab")).map((tab) => tab.textContent),
		).toEqual([
			"Overview",
			"Sign-in",
			"Access report",
			"Roles",
			"Audit log",
			"Deleted data",
		]);
		expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
			"Security and privacy",
		);
		expect(screen.getByTestId("security-org").textContent).toBe("Harbour");
		expect(document.title).toBe("Security and privacy | dembrane");
	});

	it("moves to the tab that is pressed, and from an area's heading", async () => {
		show();
		fireEvent.click(await screen.findByRole("tab", { name: "Roles" }));
		expect(screen.getByTestId("where").textContent).toBe(
			"/en-US/o/o1/settings/security/roles",
		);
		expect(
			screen.getByRole("link", { name: "Deleted data" }).getAttribute("href"),
		).toBe("/en-US/o/o1/settings/security/deleted-data");
	});

	it("says what is set, with nothing to do when all is set up", async () => {
		show();
		await drawn();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(value("sign-in", "Microsoft sign-in")).toMatch(
			/^Test passedTested by Ada Owner on Dec 1, 2026$/,
		);
		expect(value("sign-in", "Require Microsoft sign-in")).toBe("On");
		expect(value("sign-in", "Email domains")).toBe("harbour.exampleVerified");
		expect(value("sign-in", "Sign out after inactivity")).toBe("30 minutes");
		expect(value("sign-in", "Longest time signed in")).toBe("12 hours");

		const fact = (key: string) => screen.getByTestId(`fact-${key}`).textContent;
		expect(fact("people")).toBe("People3");
		expect(fact("workspaces")).toBe("Workspaces1");
		expect(fact("external")).toBe("External1");
		expect(fact("support")).toBe("dembrane support visit1");
		expect(value("access", "Your roles")).toBe("Archivist");
		expect(
			within(area("access")).getByText("Noor Outside").parentElement
				?.textContent,
		).toBe("Noor OutsideQuay");
		expect(
			within(area("access")).getByText("Mees Support").parentElement
				?.textContent,
		).toBe("Mees SupportEnds Dec 31, 2026");

		expect(value("audit-log", "Keep entries for")).toBe("18 months");
		expect(within(area("audit-log")).getByText("Refused")).toBeDefined();

		expect(fact("recently-deleted")).toBe("Recently deleted1");
		expect(fact("deleted-permanently")).toBe("Deleted permanently8");
		expect(value("deleted-data", "Time to restore")).toBe("7 days");
		expect(within(area("deleted-data")).getByText("Pilot 2025")).toBeDefined();
		// Restoring is the Deleted data tab's; the overview only says.
		expect(within(area("deleted-data")).queryByRole("button")).toBeNull();
	});

	it("puts an expiring secret in the Sign-in area, with the way to its details", async () => {
		show({ state: signIn("expiring") });
		await drawn();
		const alert = within(area("sign-in")).getByRole("alert");
		expect(alert.textContent).toContain(
			"The client secret expires on Dec 30, 2026. Add a new one before then.",
		);
		expect(
			within(alert)
				.getByRole("link", { name: "Edit details" })
				.getAttribute("href"),
		).toBe("/en-US/o/o1/settings/security/sign-in?edit=connection");
		expect(screen.getAllByRole("alert")).toHaveLength(1);
	});

	it("says nothing is deleted with two zeros and the setting", async () => {
		show({ deleted: [], destroyed: 0 });
		await drawn();
		expect(screen.getByTestId("fact-recently-deleted").textContent).toBe(
			"Recently deleted0",
		);
		expect(screen.getByTestId("fact-deleted-permanently").textContent).toBe(
			"Deleted permanently0",
		);
		expect(value("deleted-data", "Time to restore")).toBe("7 days");
		expect(screen.queryByTestId("deleted-item")).toBeNull();
	});

	it("shows the one next step where Microsoft is not set up", async () => {
		show({ state: NOT_SET_UP });
		await drawn();
		const step = within(area("sign-in")).getByRole("alert");
		expect(step.textContent).toBe(
			"Let people log in with their work account from Microsoft Entra ID. How to set it up",
		);
		expect(
			within(step).getByRole("link", { name: "How to set it up" }),
		).toBeDefined();
		expect(
			within(area("sign-in")).queryByText("Require Microsoft sign-in"),
		).toBeNull();
		expect(value("sign-in", "Sign out after inactivity")).toBe("30 minutes");
	});

	it("reads only what the tabs read", async () => {
		const asked = show();
		await drawn();
		await waitFor(() =>
			expect([...new Set(asked)].sort()).toEqual([
				"access-report",
				"deletion/log",
				"deletion/settings",
				"deletion/workspaces",
				"roles",
				"session-policy",
				"sign-in",
			]),
		);
	});
});
