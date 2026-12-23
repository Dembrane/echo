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
import { SECURITY_TABS, type SecurityTab } from "./paths";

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
	useAuditRetentionPreview: () => ({}),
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
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const signIn = (secret_state: "ok" | "expiring" = "ok"): SignInState => ({
	confirm_word: "harbour.example",
	connection: {
		client_id: "c1",
		enforced: true,
		entered_by_link_at: null,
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
			check_stopped: false,
			check_until: null,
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
	setup: null,
});

const NOT_SET_UP: SignInState = {
	confirm_word: null,
	connection: null,
	domains: [],
	enforce: { allowed: false, needs_domain: true, needs_test: true },
	redirect_uri: "",
	setup: null,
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
	two_step_sign_in: "app",
	two_step_skips_left: null,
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
		two_step_skips_left: null,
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

const DESTROYED = {
	backup_expires_at: null,
	batch_id: "b1",
	executed_at: "2026-12-02T12:00:00Z",
	executed_by_name: "Ada Owner",
	executor: "user",
	id: "d1",
	metadata: null,
	object_id: "p1",
	object_type: "project",
	requested_by_name: "Ada Owner",
	status: "destroyed",
	workspace_name: "Quay",
};

const Where = () => {
	const { pathname, search } = useLocation();
	return <div data-testid="where">{`${pathname}${search}`}</div>;
};

const show = ({
	state = signIn(),
	deleted = [DELETED] as (typeof DELETED)[],
	destroyed = 8,
	records = [] as (typeof DESTROYED)[],
	tab = "overview" as SecurityTab,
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
					records,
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
				"two-step": {
					confirm_word: "Harbour",
					lacking: 1,
					me: { meets: true, set_up: true },
					members: [],
					providers: [{ only: true, provider: "microsoft" }],
					required: true,
					skips_allowed: 2,
				},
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
					<MemoryRouter initialEntries={[`/o/o1/settings/security/${tab}`]}>
						<Where />
						<OrgSecurityRoute orgId="o1" orgName="Harbour" tab={tab} />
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
		"Maximum session length",
	);
	await within(area("access")).findByText("Your roles");
	await within(area("deleted-data")).findByText("Time to restore");
	await within(area("audit-log")).findByText("Keep entries for");
};

describe("the Security and privacy overview", () => {
	it("names the area, with no tab row to split it", async () => {
		show();
		expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe(
			"Security and privacy",
		);
		expect(screen.queryByRole("tablist")).toBeNull();
		expect(screen.getByTestId("security-org").textContent).toBe("Harbour");
		expect(document.title).toBe("Security and privacy | dembrane");
	});

	it("moves to a page from its area's heading", async () => {
		show();
		const link = await screen.findByRole("link", { name: "Deleted data" });
		expect(link.getAttribute("href")).toBe(
			"/en-US/o/o1/settings/security/deleted-data",
		);
		fireEvent.click(link);
		expect(screen.getByTestId("where").textContent).toBe(
			"/en-US/o/o1/settings/security/deleted-data",
		);
	});

	it("says what is set, with nothing to do when all is set up", async () => {
		show();
		await drawn();
		expect(screen.queryByRole("alert")).toBeNull();
		expect(value("sign-in", "Microsoft sign-in")).toMatch(
			/^Test passedTested by Ada Owner on Dec 1, 2026$/,
		);
		// Microsoft only is how two-step is met: one line says both.
		expect(value("sign-in", "Two-step sign-in")).toBe(
			"Required, Microsoft only",
		);
		expect(screen.queryByText("Require Microsoft sign-in")).toBeNull();
		expect(value("sign-in", "Email domains")).toBe("harbour.exampleVerified");
		expect(value("sign-in", "Idle timeout")).toBe("30 minutes");
		expect(value("sign-in", "Maximum session length")).toBe("12 hours");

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
		expect(value("sign-in", "Idle timeout")).toBe("30 minutes");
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
				"two-step",
			]),
		);
	});
});

const NAMES: Record<SecurityTab, string> = {
	access: "Access report",
	"audit-log": "Audit log",
	"deleted-data": "Deleted data",
	overview: "Security and privacy",
	roles: "Roles",
	"sign-in": "Sign-in",
};

describe("what each page is called", () => {
	it.each(SECURITY_TABS)(
		"names %s by its own heading and browser tab",
		async (tab) => {
			show({ tab });
			expect(
				(await screen.findByRole("heading", { level: 1 })).textContent,
			).toBe(NAMES[tab]);
			expect(document.title).toBe(`${NAMES[tab]} | dembrane`);
			expect(screen.queryByRole("tablist")).toBeNull();
		},
	);
});

/**
 * A browser set to British English under the app's English: a date written any other way
 * than the audit log's comes out as "Dec 30, 2026" and gives itself away.
 */
const britishBrowser = () => {
	const Real = Intl.DateTimeFormat;
	// A class, because the formatter is called with `new`.
	class British {
		constructor(
			locales?: Intl.LocalesArgument,
			options?: Intl.DateTimeFormatOptions,
		) {
			// biome-ignore lint/correctness/noConstructorReturn: stands in for the real one
			return new Real(locales ?? "en-GB", options);
		}
	}
	vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
		British as unknown as typeof Intl.DateTimeFormat,
	);
};

const AMERICAN =
	/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}/;

describe("dates in the area", () => {
	it.each([
		[
			"overview",
			["expires on 30 Dec 2026", "on 1 Dec 2026", "Ends 31 Dec 2026"],
		],
		["sign-in", ["30 Dec 2026", "1 Dec 2026"]],
		["access", ["Ends 31 Dec 2026"]],
		["audit-log", ["1 Dec 2026"]],
		["deleted-data", ["1 Dec 2026", "8 Dec 2026", "2 Dec 2026"]],
	] as const)("are all written one way on %s", async (tab, dates) => {
		britishBrowser();
		show({ records: [DESTROYED], state: signIn("expiring"), tab });
		await waitFor(() => {
			for (const date of dates)
				expect(document.body.textContent).toContain(date);
		});
		expect(document.body.textContent).not.toMatch(AMERICAN);
	});

	it("follow the interface language", async () => {
		i18n.load("nl-NL", {});
		i18n.activate("nl-NL");
		try {
			show({ state: signIn("expiring") });
			await waitFor(() => {
				for (const date of ["30 dec 2026", "31 dec 2026", "1 dec 2026"])
					expect(document.body.textContent).toContain(date);
			});
			expect(document.body.textContent).not.toMatch(AMERICAN);
		} finally {
			i18n.activate("en-US");
		}
	});
});
