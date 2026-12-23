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
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SetupLinkRoute } from "./LinkPage";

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
const OPEN = {
	expires_at: "2026-12-14T10:20:00.000Z",
	name: "Sanne de Wit",
	organisation: "Gemeente Voorbeeldstad",
	redirect_uri: "https://dashboard.example/api/auth/org-sign-in/callback",
	state: "open",
	tenant_id: TENANT,
};

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
const refused = (code: string, status = 400) =>
	json(status, { action: "fix_input", code, params: { tenant: TENANT } });

const Where = () => {
	const { pathname, hash } = useLocation();
	return <div data-testid="where">{`${pathname}${hash}`}</div>;
};

const show = (
	page: object,
	save: () => Response = () => json(200, { state: "saved" }),
	at = "/en-US/setup#tok",
) => {
	const calls: { path: string; init: RequestInit; body: unknown }[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
			const path = String(input).split("/sign-in-setup/")[1] ?? String(input);
			calls.push({
				body: init.body ? JSON.parse(String(init.body)) : undefined,
				init,
				path,
			});
			if (path === "open") return json(200, page);
			if (path === "save") return save();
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
					<MemoryRouter initialEntries={[at]}>
						<Routes>
							<Route
								path="/:language?/setup"
								element={
									<>
										<SetupLinkRoute />
										<Where />
									</>
								}
							/>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return calls;
};

const fill = async () => {
	const form = await screen.findByTestId("sso-app-form");
	const type = (label: string, value: string) =>
		fireEvent.change(screen.getByLabelText(label), { target: { value } });
	type("Application (client) ID", "33333333-3333-4333-8333-333333333333");
	type("Client secret value", "a-secret");
	type("Secret expiry date", "2028-12-04");
	fireEvent.submit(form);
};

describe("the page a setup link opens", () => {
	it("shows the steps, the redirect URI and the tenant, with no session", async () => {
		const calls = show(OPEN);
		await screen.findByText("Connect dembrane to Microsoft Entra");
		screen.getByText(
			/Sanne de Wit asks you to register an app for dembrane, so people at Gemeente Voorbeeldstad/,
		);
		expect(
			(screen.getByLabelText("Redirect URI") as HTMLInputElement).value,
		).toBe(OPEN.redirect_uri);
		expect(
			(screen.getByLabelText("Directory (tenant) ID") as HTMLInputElement)
				.value,
		).toBe(TENANT);
		expect(calls[0]).toMatchObject({ body: { token: "tok" }, path: "open" });
		expect(calls[0]?.init.credentials).toBe("omit");
	});

	it("saves, and says the details are saved", async () => {
		const calls = show(OPEN);
		await fill();
		await screen.findByText("The app details are saved");
		expect(calls.find((c) => c.path === "save")?.body).toEqual({
			client_id: "33333333-3333-4333-8333-333333333333",
			client_secret: "a-secret",
			secret_expires_on: "2028-12-04",
			token: "tok",
		});
	});

	it.each([
		[
			"sso.app_not_in_tenant",
			`This app is not in tenant ${TENANT}. Register it there, or ask Sanne de Wit to change the tenant.`,
		],
		[
			"sso.secret_refused",
			"Microsoft refused this secret. Copy the secret's Value, not its Secret ID.",
		],
	])("says why Save was refused: %s", async (code, words) => {
		show(OPEN, () => refused(code));
		await fill();
		await screen.findByText(words);
		screen.getByTestId("sso-app-form");
	});

	it("shows one page for a link that no longer works", async () => {
		show({ name: "Sanne de Wit", state: "closed" });
		await screen.findByText("This setup link no longer works");
		screen.getByText("Ask Sanne de Wit for a new one.");
		expect(screen.queryByTestId("sso-app-form")).toBeNull();
	});

	it("names nobody for a link it never made", async () => {
		show({ name: null, state: "closed" });
		await screen.findByText("This setup link no longer works");
		expect(screen.queryByText(/for a new one/)).toBeNull();
	});

	it("turns to the same page when the link closed before Save", async () => {
		show(OPEN, () => refused("sso.setup_link_closed", 404));
		await fill();
		await screen.findByText("This setup link no longer works");
	});

	it("posts the token from the fragment in the body, never in an address", async () => {
		const calls = show(OPEN);
		await fill();
		await screen.findByText("The app details are saved");
		for (const call of calls) {
			expect(call.path).toMatch(/^(open|save)$/);
			expect(call.body).toMatchObject({ token: "tok" });
		}
	});

	it("opens in the browser's language", async () => {
		vi.stubGlobal("navigator", { ...navigator, language: "nl-BE" });
		show(OPEN, undefined, "/setup#tok");
		await waitFor(() =>
			expect(screen.getByTestId("where").textContent).toBe("/nl-NL/setup#tok"),
		);
	});
});
