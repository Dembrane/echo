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
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type {
	SignInConnection,
	SignInDomain,
	SignInSetup,
	SignInState,
} from "../useSignIn";
import { SetupPage } from "./SetupPage";

vi.mock("@posthog/react", () => ({ usePostHog: () => null }));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
	if (!globalThis.ResizeObserver) {
		globalThis.ResizeObserver = class {
			disconnect() {}
			observe() {}
			unobserve() {}
		} as unknown as typeof ResizeObserver;
	}
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const TENANT = "11111111-1111-4111-8111-111111111111";

const setup = (link: SignInSetup["link"] = null): SignInSetup => ({
	link,
	started_at: "2026-12-04T10:00:00.000Z",
	started_by: "Sanne de Wit",
	tenant_id: TENANT,
});

const link = (
	state: "open" | "used" | "revoked" | "expired",
): SignInSetup["link"] => ({
	expires_at: "2026-12-14T10:20:00.000Z",
	made_at: "2026-12-07T10:20:00.000Z",
	made_by: "Sanne de Wit",
	state,
});

const domain = (over: Partial<SignInDomain> = {}): SignInDomain => ({
	check_stopped: false,
	check_until: "2026-12-14T10:00:00.000Z",
	domain: "example.org",
	id: "d1",
	last_checked_at: "2026-12-07T10:42:00.000Z",
	record_name: "_dembrane.example.org",
	record_value: "dembrane-verification=abc",
	verified: false,
	...over,
});

const connection = (
	over: Partial<SignInConnection> = {},
): SignInConnection => ({
	client_id: "33333333-3333-4333-8333-333333333333",
	enforced: false,
	entered_by_link_at: null,
	last_error: null,
	last_tested_at: null,
	last_tested_by: null,
	owners_keep_password: true,
	secret_expires_on: "2028-12-04",
	secret_last4: "7Q2x",
	secret_state: "ok",
	status: "untested",
	tenant_id: TENANT,
	...over,
});

const state = (over: Partial<SignInState> = {}): SignInState => ({
	confirm_word: null,
	connection: null,
	domains: [domain()],
	enforce: { allowed: false, needs_domain: true, needs_test: true },
	redirect_uri: "https://dashboard.example/api/auth/org-sign-in/callback",
	setup: setup(),
	...over,
});

const nothing = () => state({ domains: [], setup: null });

/** A verified domain and saved details: what step 3 needs. */
const saved = (
	over: Partial<SignInConnection> = {},
	needsTest = true,
): SignInState =>
	state({
		connection: connection(over),
		domains: [domain({ verified: true })],
		enforce: {
			allowed: !needsTest,
			needs_domain: false,
			needs_test: needsTest,
		},
	});

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
const refused = (code: string, params: object = {}, status = 400) =>
	json(status, { action: "fix_input", code, params });

type Call = { method: string; path: string; body: unknown };
type Answer = (call: Call) => Response | undefined;

const Where = () => {
	const { pathname, search } = useLocation();
	return <div data-testid="where">{`${pathname}${search}`}</div>;
};

const show = (
	current: SignInState,
	answer: Answer = () => undefined,
	search = "",
) => {
	const calls: Call[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const call = {
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
				method: init?.method ?? "GET",
				path: String(input).split("/orgs/o1/sign-in")[1] ?? String(input),
			};
			calls.push(call);
			const answered = answer(call);
			if (answered) return answered;
			if (call.method === "GET" && call.path === "") return json(200, current);
			return json(404, {});
		}),
	);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter
						initialEntries={[`/o/o1/settings/security/sign-in/setup${search}`]}
					>
						<Routes>
							<Route
								path="/o/o1/settings/security/sign-in/setup"
								element={<SetupPage orgId="o1" />}
							/>
							<Route path="*" element={<Where />} />
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return calls;
};

const step = async (n: number) =>
	within(await screen.findByTestId(`sso-step-${n}`));
const textOf = async (n: number) =>
	(await screen.findByTestId(`sso-step-${n}`)).textContent;
const type = (label: string | RegExp, value: string) =>
	fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) =>
	fireEvent.click(screen.getByRole("button", { name }));

describe("step 1, the email domain", () => {
	it("starts with the domain, and the later steps say what they wait for", async () => {
		show(nothing());
		await step(1);
		screen.getByRole("button", { name: "Add domain" });
		expect(await textOf(2)).toContain("First add your email domain.");
		expect(await textOf(3)).toContain(
			"First verify a domain and save the app details.",
		);
		expect(await textOf(4)).toContain("First test the sign-in yourself.");
		expect(screen.queryByRole("button", { name: "Stop setup" })).toBeNull();
	});

	it("shows the tenant Microsoft names, and Add domain confirms it", async () => {
		const calls = show(nothing(), (call) => {
			if (call.path === "/lookup")
				return json(200, {
					domain: "example.org",
					tenant: "found",
					tenant_id: TENANT,
				});
			if (call.path === "/setup") return json(200, state());
			return undefined;
		});
		await step(1);
		type("Email domain", "example.org");
		click("Add domain");
		await screen.findByText(/Found at Microsoft for example.org\./);
		expect(
			(screen.getByLabelText("Directory (tenant) ID") as HTMLInputElement)
				.value,
		).toBe(TENANT);
		click("Add domain");
		// The record is in view right after adding.
		await screen.findByLabelText("Record name");
		expect(calls.find((c) => c.path === "/setup")?.body).toEqual({
			domain: "example.org",
			tenant_id: TENANT,
		});
	});

	it.each([
		["none", null, null],
		[
			"personal",
			"9188040d-6c67-4c5b-b112-36a304b66dad",
			/Personal Microsoft accounts cannot be used\./,
		],
	])(
		"asks for the tenant by hand when the answer is %s",
		async (tenant, tenant_id, problem) => {
			show(nothing(), (call) =>
				call.path === "/lookup"
					? json(200, { domain: "example.org", tenant, tenant_id })
					: undefined,
			);
			await step(1);
			type("Email domain", "example.org");
			click("Add domain");
			await screen.findByText(
				/Microsoft has no organisation for this domain\./,
			);
			screen.getByLabelText("Directory (tenant) ID");
			if (problem) screen.getByText(problem);
		},
	);

	it.each([
		["sso.domain_public", /Public email services cannot be used\./],
		["sso.domain_claimed", /Another organisation has already verified/],
		["sso.microsoft_unreachable", /Microsoft did not respond\./],
	])("says why Add domain was refused: %s", async (code, words) => {
		show(nothing(), (call) =>
			call.path === "/lookup" ? refused(code) : undefined,
		);
		await step(1);
		type("Email domain", "gmail.com");
		click("Add domain");
		await waitFor(async () => expect(await textOf(1)).toMatch(words));
		expect(screen.queryByLabelText("Directory (tenant) ID")).toBeNull();
		if (code === "sso.domain_claimed")
			expect(
				screen
					.getByRole("link", { name: "Contact support" })
					.getAttribute("href"),
			).toContain("mailto:");
	});

	it("waits for DNS in a few lines, with the record one click away", async () => {
		show(state());
		const one = await step(1);
		one.getByText("Waiting for DNS");
		expect(await textOf(1)).toContain(
			"We check every 15 minutes until Dec 14, 2026.",
		);
		expect(await textOf(1)).toContain("Last checked at");
		expect(screen.queryByLabelText("Record name")).toBeNull();
		click("Show record");
		expect(
			(screen.getByLabelText("Record value") as HTMLInputElement).value,
		).toBe("dembrane-verification=abc");
		screen.getByRole("button", { name: "Copy instructions" });
		click("Change");
		expect(
			(screen.getByLabelText("Directory (tenant) ID") as HTMLInputElement)
				.value,
		).toBe(TENANT);
	});

	it.each([
		["record_not_found", /We could not find the record yet\./],
		["dns_unavailable", /We could not look up the domain's DNS\./],
	])("says what a check by hand found: %s", async (result, words) => {
		show(state(), (call) =>
			call.path === "/domains/d1/verify"
				? json(200, { ...state(), check: { domain_id: "d1", result } })
				: undefined,
		);
		await step(1);
		click("Check DNS record");
		await waitFor(() =>
			expect(screen.getByTestId("sso-domain-result").textContent).toMatch(
				words,
			),
		);
		screen.getByLabelText("Record name");
	});

	it("says when checking stopped", async () => {
		show(state({ domains: [domain({ check_stopped: true })] }));
		const one = await step(1);
		one.getByText("Record not found");
		one.getByText(/Not found in 7 days of checking\./);
		expect(screen.queryByText(/We check every 15 minutes/)).toBeNull();
		one.getByRole("button", { name: "Check DNS record" });
	});

	it("shows a verified domain as done", async () => {
		show(state({ domains: [domain({ verified: true })] }));
		const one = await step(1);
		one.getByText("Verified");
		expect(one.queryByRole("button", { name: "Check DNS record" })).toBeNull();
		expect(await textOf(3)).toContain("First save the app details.");
	});
});

describe("step 2, the app in Microsoft Entra", () => {
	it("makes a setup link and shows it this once", async () => {
		const url = "https://dashboard.example/setup/abc123";
		show(state(), (call) =>
			call.path === "/setup/link" && call.method === "POST"
				? json(200, {
						...state({ setup: setup(link("open")) }),
						link_url: url,
					})
				: undefined,
		);
		const two = await step(2);
		two.getByText(/It works once, for 7 days\./);
		click("Make setup link");
		await screen.findByLabelText("Setup link");
		expect(
			(screen.getByLabelText("Setup link") as HTMLInputElement).value,
		).toBe(url);
		expect(await textOf(2)).toContain("Copy it now. It is not shown again.");
		expect(await textOf(2)).toContain("Waiting for Entra admin");
		screen.getByRole("button", { name: "Revoke link" });
	});

	it("says who made a link that is out, without showing it", async () => {
		const calls = show(state({ setup: setup(link("open")) }), (call) =>
			call.method === "DELETE"
				? json(200, state({ setup: setup(link("revoked")) }))
				: undefined,
		);
		await step(2);
		expect(await textOf(2)).toContain(
			"Setup link made by Sanne de Wit on Dec 7, 2026, expires Dec 14, 2026.",
		);
		expect(screen.queryByLabelText("Setup link")).toBeNull();
		click("Revoke link");
		await screen.findByText("Setup link revoked.");
		expect(calls.some((c) => c.path === "/setup/link")).toBe(true);
	});

	it("offers a new link once one expired", async () => {
		show(state({ setup: setup(link("expired")) }));
		const two = await step(2);
		two.getByText("The setup link expired on Dec 14, 2026.");
		two.getByRole("button", { name: "Make a new link" });
		two.getByRole("button", { name: "Enter the details yourself" });
	});

	it.each([
		[
			"sso.app_not_in_tenant",
			`This app is not in tenant ${TENANT}. Register it there, or change the tenant in step 1.`,
		],
		[
			"sso.secret_refused",
			"Microsoft refused this secret. Copy the secret's Value, not its Secret ID.",
		],
		[
			"sso.client_id_invalid",
			"That is not a client ID. Copy the Application (client) ID from the app registration.",
		],
	])("takes the details by hand and says %s", async (code, words) => {
		const calls = show(state(), (call) =>
			call.method === "PUT" && call.path === ""
				? refused(code, { tenant: TENANT })
				: undefined,
		);
		await step(2);
		click("Enter the details yourself");
		type("Application (client) ID", "app");
		type("Client secret value", "secret");
		type("Secret expiry date", "2028-12-04");
		fireEvent.submit(screen.getByTestId("sso-app-form"));
		await screen.findByText(words);
		expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
			client_id: "app",
			client_secret: "secret",
			secret_expires_on: "2028-12-04",
			tenant_id: TENANT,
		});
	});

	it("sums up saved details, and where they came from", async () => {
		show(saved({ entered_by_link_at: "2026-12-08T09:00:00.000Z" }));
		await step(2);
		expect(await textOf(2)).toContain(
			"Client secret ends in 7Q2x, expires Dec 4, 2028",
		);
		expect(await textOf(2)).toContain(
			"Entered through the setup link on Dec 8, 2026",
		);
		fireEvent.click((await step(2)).getByRole("button", { name: "Change" }));
		screen.getByTestId("sso-app-form");
	});
});

describe("steps 3 and 4, testing and requiring", () => {
	it("offers the test once a domain is verified and the app saved", async () => {
		show(saved());
		const three = await step(3);
		three.getByText("Not tested");
		three.getByText(/Log in at Microsoft with your account on example\.org\./);
		three.getByRole("button", { name: "Test sign-in" });
		expect(await textOf(4)).toContain("First test the sign-in yourself.");
	});

	it("says why a test failed, with a way back to the app details", async () => {
		show(
			saved({ last_error: "misconfigured", status: "failed" }),
			undefined,
			"?sso_test=failed&sso_error=misconfigured",
		);
		const three = await step(3);
		three.getByText("Test failed");
		three.getByText(/Microsoft refused the connection\./);
		click("Edit app details");
		screen.getByTestId("sso-app-form");
	});

	it("asks for the admin's own test after a colleague's", async () => {
		show(
			saved({
				last_tested_at: "2026-12-07T09:00:00.000Z",
				last_tested_by: "Jan Bakker",
				status: "ok",
			}),
		);
		await step(3);
		expect(await textOf(3)).toContain("Tested by Jan Bakker on Dec 7, 2026");
		expect(await textOf(3)).toContain(
			"To make it required, test it yourself too.",
		);
		expect(screen.queryByTestId("sso-require")).toBeNull();
	});

	const tested = () =>
		saved(
			{
				last_tested_at: "2026-12-08T09:00:00.000Z",
				last_tested_by: "Sanne de Wit",
				status: "ok",
			},
			false,
		);

	it("requires after naming who it reaches, then lands on Sign-in", async () => {
		const calls = show(tested(), (call) => {
			if (call.path.endsWith("/auth/get-session"))
				return json(200, { session: {}, user: {} });
			if (call.path === "/impact")
				return json(200, {
					accounts: 214,
					domains: ["example.org"],
					outside_organisation: 3,
					you_keep_password: true,
				});
			if (call.path === "/enforce")
				return json(200, {
					...tested(),
					connection: connection({ enforced: true }),
					setup: null,
				});
			return undefined;
		});
		await step(4);
		fireEvent.click(screen.getByTestId("sso-require"));
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain("214 accounts");
		fireEvent.click(screen.getByTestId("sso-impact-confirm"));
		await waitFor(() =>
			expect(screen.getByTestId("where").textContent).toMatch(
				/\/settings\/security\/sign-in\?done=required$/,
			),
		);
		expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
			enforced: true,
		});
	});

	it("comes back from Microsoft to Sign-in when requiring ends the session", async () => {
		const assign = vi.fn();
		vi.stubGlobal("location", {
			assign,
			origin: "http://localhost:3000",
			pathname: "/nl-NL/o/o1/settings/security/sign-in/setup",
		});
		let required = false;
		const calls = show(tested(), (call) => {
			if (call.path.endsWith("/auth/get-session"))
				return json(
					200,
					required ? null : { user: { email: "a@example.org" } },
				);
			if (call.path.endsWith("/auth/org-sign-in/start"))
				return json(200, { url: "https://login.microsoftonline.com/x" });
			if (call.path === "/impact")
				return json(200, {
					accounts: 1,
					domains: ["example.org"],
					outside_organisation: 0,
					you_keep_password: false,
				});
			if (call.path === "/enforce") {
				required = true;
				return json(200, tested());
			}
			return undefined;
		});
		await step(4);
		fireEvent.click(screen.getByTestId("sso-require"));
		fireEvent.click(await screen.findByTestId("sso-impact-confirm"));
		await waitFor(() => expect(assign).toHaveBeenCalled());
		const started = calls.find((c) =>
			c.path.endsWith("/auth/org-sign-in/start"),
		)?.body as { callbackURL: string };
		expect(started.callbackURL).toBe(
			"http://localhost:3000/nl-NL/o/o1/settings/security/sign-in?done=required&sso_back=1",
		);
	});

	it("finishes without requiring", async () => {
		const done = { ...tested(), setup: null };
		let finished = false;
		show(tested(), (call) => {
			if (call.path === "/setup/finish") {
				finished = true;
				return json(200, done);
			}
			if (finished && call.method === "GET") return json(200, done);
			return undefined;
		});
		await step(4);
		click("Finish without requiring");
		await waitFor(() =>
			expect(screen.getByTestId("where").textContent).toMatch(
				/\/sign-in\?done=optional$/,
			),
		);
	});

	it("stops setup only after saying what goes", async () => {
		const calls = show(state(), (call) =>
			call.method === "DELETE" ? json(200, nothing()) : undefined,
		);
		await step(1);
		click("Stop setup");
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain(
			"The domain and the app details you entered are removed.",
		);
		expect(calls.some((c) => c.method === "DELETE")).toBe(false);
		fireEvent.click(screen.getByTestId("sso-stop-confirm"));
		await waitFor(() =>
			expect(screen.getByTestId("where").textContent).toMatch(
				/\/settings\/security\/sign-in$/,
			),
		);
		expect(calls.find((c) => c.method === "DELETE")?.path).toBe("/setup");
	});
});
