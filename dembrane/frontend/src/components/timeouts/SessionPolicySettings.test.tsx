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
import { SessionPolicySettings } from "./SessionPolicySettings";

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
	Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
	cleanup();
	sessionStorage.clear();
	vi.unstubAllGlobals();
});

const ORG = "Gemeente Voorbeeldstad";
const json = (body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
	});

/** The settings over a server that holds these limits. */
const show = (idle: number | null, absolute: number | null) => {
	const saved: unknown[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			if (String(input).endsWith("/me/session"))
				return json({ email: "ada@example.org", recent_sign_in: true });
			if (init?.method === "PUT") {
				const body = JSON.parse(String(init.body));
				saved.push(body);
				return json(body);
			}
			return json({
				absolute_minutes: absolute,
				confirm_word: ORG,
				idle_minutes: idle,
			});
		}),
	);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter>
						<SessionPolicySettings orgId="o1" />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return saved;
};

const choose = async (field: string, option: string) => {
	fireEvent.click(await screen.findByRole("textbox", { name: field }));
	fireEvent.click(await screen.findByRole("option", { name: option }));
};
const save = () => fireEvent.click(screen.getByTestId("session-policy-save"));

describe("the session timeout", () => {
	const signsOut = () => screen.queryByText(/is signed out at once/);

	it("shortens in one step", async () => {
		const saved = show(60, 480);
		await choose("Idle timeout", "15 minutes");
		expect(signsOut()).not.toBeNull();
		save();
		await waitFor(() =>
			expect(saved).toEqual([{ absolute_minutes: 480, idle_minutes: 15 }]),
		);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it.each([
		[
			"lengthened",
			"1 hour",
			480,
			"Lengthen the session timeout?",
			"stays logged in longer.",
		],
		[
			"turned off",
			"Off",
			null,
			"Turn off the session timeout?",
			"stays logged in until they log out.",
		],
	])(
		"asks for the organisation's name when %s",
		async (_, option, absolute, title, said) => {
			const saved = show(30, absolute);
			await choose("Idle timeout", option);
			// Nobody is past a longer limit.
			expect(signsOut()).toBeNull();
			save();
			const typed = await screen.findByTestId("risky-typed");
			const dialog = screen.getByRole("dialog");
			expect(dialog.textContent).toContain(title);
			expect(dialog.textContent).toContain(said);
			expect(saved).toEqual([]);
			fireEvent.change(typed, { target: { value: ORG } });
			fireEvent.click(screen.getByTestId("risky-confirm"));
			await waitFor(() => expect(saved).toHaveLength(1));
			expect(saved[0]).toMatchObject({ confirm: ORG });
		},
	);
});
