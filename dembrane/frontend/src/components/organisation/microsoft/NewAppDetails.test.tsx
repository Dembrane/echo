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
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SignInSettings } from "./SignInSettings";
import type { SignInState } from "./useSignIn";

vi.mock("@posthog/react", () => ({ usePostHog: () => null }));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "" }),
}));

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
	sessionStorage.clear();
	vi.unstubAllGlobals();
	recent = true;
});

const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT = "33333333-3333-4333-8333-333333333333";
const NEW_ID = "44444444-4444-4444-8444-444444444444";
const SECRET = "a-new-secret-value-0002";

const state = (enforced: boolean): SignInState => ({
	confirm_word: "example.org",
	connection: {
		client_id: CLIENT,
		enforced,
		entered_by_link_at: null,
		last_error: null,
		last_tested_at: null,
		last_tested_by: null,
		owners_keep_password: true,
		secret_expires_on: null,
		secret_last4: "0001",
		secret_state: "ok",
		status: "ok",
		tenant_id: TENANT,
	},
	domains: [
		{
			check_stopped: false,
			check_until: null,
			domain: "example.org",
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

const json = (body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
	});

/** Whether the server says the login is from the last 10 minutes. */
let recent = true;

const show = ({ enforced = true, at = "/" } = {}) => {
	const saved: Record<string, unknown>[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const path = String(input);
			if (init?.method === "PUT") saved.push(JSON.parse(String(init.body)));
			if (path.endsWith("/me/session"))
				return json({ email: "ada@example.org", recent_sign_in: recent });
			if (path.endsWith("/impact")) return json({ accounts: 214 });
			return json(state(enforced));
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
					<MemoryRouter initialEntries={[at]}>
						<SignInSettings orgId="o1" />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return saved;
};

const field = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const type = (name: RegExp, value: string) =>
	fireEvent.change(field(name), { target: { value } });

const change = async (name: RegExp, opened: () => void = () => {}) => {
	fireEvent.click(await screen.findByText("Edit details"));
	await screen.findByTestId("sso-connection-form");
	opened();
	type(name, NEW_ID);
	type(/^Client secret value/, SECRET);
	fireEvent.click(screen.getByRole("button", { name: "Save" }));
};

describe("new app details", () => {
	it.each([
		[
			/^Application \(client\) ID/,
			"Microsoft sign-in stops being required until you test the new app. 214 accounts",
		],
		[
			/^Directory \(tenant\) ID/,
			"Microsoft sign-in stops being required and each domain needs verifying again. 214 accounts",
		],
	] as const)(
		"wait behind the guard while Microsoft is required (%s)",
		async (name, says) => {
			const saved = show();
			await change(name);
			const typed = await screen.findByRole("textbox", { name: /to confirm/ });
			expect(screen.getByRole("dialog").textContent).toContain(
				"Save new app details?",
			);
			expect(screen.getByRole("dialog").textContent).toContain(says);
			expect(saved).toEqual([]);
			fireEvent.change(typed, { target: { value: "example.org" } });
			fireEvent.click(screen.getByRole("button", { name: "Save app details" }));
			await waitFor(() => expect(saved).toHaveLength(1));
			expect(saved[0]).toMatchObject({
				client_secret: SECRET,
				confirm: "example.org",
			});
		},
	);

	it("save in one step while nothing is required", async () => {
		const saved = show({ enforced: false });
		await change(/^Application \(client\) ID/);
		await waitFor(() => expect(saved).toHaveLength(1));
		expect(saved[0]).not.toHaveProperty("confirm");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("ask for the login before the form opens while Microsoft is required", async () => {
		recent = false;
		show();
		fireEvent.click(await screen.findByText("Edit details"));
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain(
			"This needs a login from the last 10 minutes.",
		);
		expect(screen.queryByTestId("sso-connection-form")).toBeNull();
		fireEvent.click(await screen.findByText("Log in again"));

		// Back with a new login, the form opens by itself.
		cleanup();
		recent = true;
		show();
		await screen.findByTestId("sso-connection-form");
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(sessionStorage.getItem("dembrane.risky")).toBeNull();
	});

	it("ask the same of someone the overview's Edit details led here", async () => {
		recent = false;
		show({ at: "/?edit=connection" });
		await screen.findByText("Log in again");
		expect(screen.queryByTestId("sso-connection-form")).toBeNull();
	});

	it("open straight away on an old login while nothing is required", async () => {
		recent = false;
		show({ enforced: false });
		fireEvent.click(await screen.findByText("Edit details"));
		await screen.findByTestId("sso-connection-form");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("come back after logging in again, with the secret never in storage", async () => {
		show();
		// The login grows old while the details are typed.
		await change(/^Application \(client\) ID/, () => {
			recent = false;
		});
		fireEvent.click(await screen.findByText("Log in again"));
		expect(sessionStorage.getItem("dembrane.risky")).toContain(NEW_ID);
		expect(JSON.stringify(sessionStorage)).not.toContain(SECRET);

		// Back on the page, the secret still in memory: the same dialog is open.
		cleanup();
		recent = true;
		show();
		await screen.findByRole("textbox", { name: /to confirm/ });
		expect(field(/^Client secret value/).value).toBe(SECRET);

		// Back from Microsoft, which reloads the page: the secret is pasted again.
		cleanup();
		show();
		await screen.findByTestId("sso-connection-form");
		expect(field(/^Application \(client\) ID/).value).toBe(NEW_ID);
		expect(field(/^Client secret value/).value).toBe("");
		expect(screen.queryByRole("dialog")).toBeNull();
	});
});
