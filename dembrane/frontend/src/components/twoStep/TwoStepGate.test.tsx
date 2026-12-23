// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { TwoStepOrg } from "./api";
import { TwoStepGate } from "./TwoStepGate";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({
		data: {
			is_staff: false,
			orgs: [
				{ id: "o1", name: "Harbour" },
				{ id: "o2", name: "Meadow" },
			],
		},
	}),
}));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({ workspaces: [{ id: "w1", org_id: "o1" }] }),
}));
vi.mock("@/components/common/QRCode", () => ({ QRCode: () => null }));
vi.mock("@/components/language/LanguagePicker", () => ({
	LanguagePicker: () => null,
}));
vi.mock("@/components/common/Logo", () => ({ Logo: () => null }));
vi.mock("@/components/common/Toaster", () => ({ Toaster: () => null }));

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
});

afterEach(() => {
	cleanup();
	sessionStorage.clear();
	vi.unstubAllGlobals();
});

const org = (over: Partial<TwoStepOrg> = {}): TwoStepOrg => ({
	name: "Harbour",
	org_id: "o1",
	provider: null,
	skips_allowed: 2,
	skips_left: 2,
	state: "setup",
	workspace_ids: ["w1"],
	...over,
});

const answer = (orgs: TwoStepOrg[], codesDue = false) =>
	new Response(
		JSON.stringify({
			account_set_up: false,
			codes_due: codesDue,
			has_password: true,
			orgs,
		}),
		{ headers: { "Content-Type": "application/json" } },
	);

/** The gate at a path, for someone who stands in Harbour as given. */
function show(
	path: string,
	asked: TwoStepOrg,
	codesDue = false,
	closed: TwoStepOrg[] = [],
) {
	const calls: string[] = [];
	const sent: unknown[] = [];
	let standing = asked;
	let due = codesDue;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.endsWith("/two-factor/enable"))
				return Response.json({
					backupCodes: ["abcde-fghij"],
					totpURI: "otpauth://totp/dembrane:a?secret=JBSWY3DPEHPK3PXP",
				});
			if (url.endsWith("/two-factor/verify-totp"))
				return Response.json({ status: true });
			if (url.endsWith("/two-factor/generate-backup-codes")) {
				sent.push(JSON.parse(String(init?.body)));
				return new Response(
					JSON.stringify({ backupCodes: ["abcde-fghij"], status: true }),
					{ headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.endsWith("/codes-seen")) due = false;
			calls.push(url.replace(/^.*\/v2\//, ""));
			if (url.endsWith("/skip"))
				standing = { ...asked, skips_left: 1, state: "skipped" };
			return answer([standing, ...closed], due);
		}),
	);
	render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={[path]}>
						<TwoStepGate>
							<p>the organisation</p>
						</TwoStepGate>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return Object.assign(calls, { sent });
}

describe("the two-step gate", () => {
	it("offers setup with the skips left, and a skip opens the organisation", async () => {
		const calls = show("/w/w1/home", org());
		expect(
			(await screen.findByTestId("two-step-skips-left")).textContent,
		).toContain("2 more times");
		expect(screen.queryByText("the organisation")).toBeNull();
		fireEvent.click(screen.getByTestId("two-step-skip"));
		await screen.findByText("the organisation");
		expect(calls).toContain("me/two-step/skip");
	});

	it("has no skip once they are used up, and leads to the other organisations", async () => {
		show("/o/o1/overview", org({ skips_left: 0 }));
		await screen.findByTestId("two-step-screen");
		expect(screen.queryByTestId("two-step-skip")).toBeNull();
		expect(screen.getByTestId("two-step-open-other").textContent).toBe(
			"Open Meadow",
		);
		expect(screen.getByTestId("two-step-account")).toBeTruthy();
		expect(screen.getByTestId("two-step-help")).toBeTruthy();
		expect(screen.queryByText("the organisation")).toBeNull();
	});

	it("offers the skip while one organisation allows it, and names the one that stays closed", async () => {
		const meadow = org({
			name: "Meadow",
			org_id: "o2",
			skips_left: 0,
			workspace_ids: [],
		});
		const calls = show("/", org(), false, [meadow]);
		expect(
			await screen.findByText("Harbour and Meadow require two-step sign-in."),
		).toBeTruthy();
		expect(
			(await screen.findByTestId("two-step-skips-left")).textContent,
		).toContain("2 more times");
		expect(screen.getByTestId("two-step-stays-closed").textContent).toBe(
			"Meadow stays closed until you set it up.",
		);
		fireEvent.click(screen.getByTestId("two-step-skip"));
		await screen.findByText("the organisation");
		expect(calls).toContain("me/two-step/skip");
	});

	it("copies the key, and stops talking about skipping once the code is taken", async () => {
		const meadow = org({ name: "Meadow", org_id: "o2", skips_left: 0 });
		const copied: string[] = [];
		vi.stubGlobal("navigator", {
			clipboard: { writeText: async (text: string) => void copied.push(text) },
		});
		show("/o/o1/overview", org(), false, [meadow]);
		fireEvent.change(await screen.findByTestId("two-step-setup-password"), {
			target: { value: "a-long-enough-password" },
		});
		fireEvent.click(screen.getByTestId("two-step-setup-start"));
		fireEvent.click(await screen.findByTestId("two-step-setup-copy"));
		await vi.waitFor(() => expect(copied).toEqual(["JBSWY3DPEHPK3PXP"]));
		// Only where a finger can tap it.
		expect(screen.queryByTestId("two-step-tap-hint")).toBeNull();
		expect(screen.getByTestId("two-step-skip")).toBeTruthy();
		fireEvent.input(screen.getAllByRole("textbox")[0] as HTMLElement, {
			target: { value: "123456" },
		});
		fireEvent.click(screen.getByTestId("two-step-setup-verify"));
		await screen.findByText("abcde-fghij");
		for (const id of [
			"two-step-skips-left",
			"two-step-skip",
			"two-step-stays-closed",
		])
			expect(screen.queryByTestId(id)).toBeNull();
	});

	it("says on a phone that the QR code opens the authenticator app", async () => {
		const narrow = window.matchMedia;
		window.matchMedia = ((query: string) => ({
			...narrow(query),
			matches: query === "(pointer: coarse)",
		})) as typeof window.matchMedia;
		try {
			show("/o/o1/overview", org());
			fireEvent.change(await screen.findByTestId("two-step-setup-password"), {
				target: { value: "a-long-enough-password" },
			});
			fireEvent.click(screen.getByTestId("two-step-setup-start"));
			expect((await screen.findByTestId("two-step-tap-hint")).textContent).toBe(
				"Tap the QR code to open your authenticator app, then enter the 6-digit code it shows.",
			);
		} finally {
			window.matchMedia = narrow;
		}
	});

	it("says that Microsoft counts, where it does", async () => {
		show("/o/o1/overview", org({ provider: "microsoft" }));
		expect((await screen.findByTestId("two-step-provider")).textContent).toBe(
			"Logging in with Microsoft also counts.",
		);
		cleanup();
		show("/o/o1/overview", org());
		await screen.findByTestId("two-step-screen");
		expect(screen.queryByTestId("two-step-provider")).toBeNull();
	});

	it("leaves another organisation and the person's own pages open", async () => {
		for (const path of ["/o/o2/overview", "/settings", "/support"]) {
			const calls = show(path, org({ skips_left: 0 }));
			await vi.waitFor(() => expect(calls).toContain("me/two-step"));
			await new Promise((r) => setTimeout(r, 20));
			expect(screen.getByText("the organisation")).toBeTruthy();
			expect(screen.queryByTestId("two-step-screen")).toBeNull();
			cleanup();
		}
	});

	it("asks once for recovery codes, and takes Not now as the answer", async () => {
		const calls = show("/o/o1/overview", org({ state: "met" }), true);
		fireEvent.click(await screen.findByTestId("recovery-codes-later"));
		await vi.waitFor(() => expect(calls).toContain("me/two-step/codes-seen"));
		await vi.waitFor(() =>
			expect(screen.queryByTestId("recovery-codes-due")).toBeNull(),
		);
		expect(screen.getByText("the organisation")).toBeTruthy();
		expect(calls.sent).toEqual([]);
	});

	it("makes new codes after the password, and shows them once", async () => {
		show("/o/o1/overview", org({ state: "met" }), true);
		const make = (await screen.findByTestId(
			"recovery-codes-make",
		)) as HTMLButtonElement;
		screen.getByText("Any recovery codes you have now stop working.");
		expect(make.disabled).toBe(true);
		fireEvent.change(screen.getByTestId("recovery-codes-password"), {
			target: { value: "a-long-enough-password" },
		});
		fireEvent.click(make);
		await screen.findByText("abcde-fghij");
		fireEvent.click(screen.getByTestId("recovery-codes-done"));
		await vi.waitFor(() =>
			expect(screen.queryByText("abcde-fghij")).toBeNull(),
		);
	});

	it("asks on a workspace page whose workspace is held back from the lists", async () => {
		show("/w/w-held/projects", org({ workspace_ids: ["w-held"] }));
		expect(await screen.findByTestId("two-step-screen")).toBeTruthy();
	});
});
