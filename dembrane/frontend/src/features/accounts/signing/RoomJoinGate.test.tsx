// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { RoomJoinGate } from "./SignGate";

// The page the room invitation email links to (/o/:orgId/account/join?invite=<token>):
// who invited them to which organisation, the one-time code sign-in SignGate already has,
// then accept and land in the room. SignGate.tsx exports RoomJoinGate, built on the same
// invitation flow as the signer's page (no second one).
const state = vi.hoisted(() => ({
	accepted: false,
	/** The status accepting answers with instead of accepting (403, 404, 409). */
	acceptRefused: null as null | number,
	forViewer: undefined as boolean | undefined,
	me: null as null | { email: string },
	signedIn: false,
	status: "open" as
		| "open"
		| "accepted"
		| "closed"
		| "expired"
		| "gone"
		| "offline",
}));
const auth = vi.hoisted(() => ({
	hasSession: vi.fn(),
	sendSignInCode: vi.fn(),
	signInWithCode: vi.fn(),
	signOut: vi.fn(),
}));
const calls = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
	AuthError: class extends Error {},
	hasSession: auth.hasSession,
	otherSessions: async () => ({ devices: [], held: false }),
	replaceOtherDevice: async () => {},
	requestPasswordReset: async () => {},
	resendVerificationEmail: async () => {},
	resetPassword: async () => {},
	sendSignInCode: auth.sendSignInCode,
	signIn: async () => {},
	signInWithCode: auth.signInWithCode,
	signOut: auth.signOut,
	verifyEmail: async () => {},
}));
vi.mock("@posthog/react", () => ({ usePostHog: () => undefined }));
vi.mock("@/hooks/useI18nNavigate", () => ({ useI18nNavigate: () => navigate }));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({ data: state.me ?? undefined }),
}));
vi.mock("../i18n", () => ({
	AccountsI18n: ({ children }: { children: React.ReactNode }) => children,
	useAccountsCatalog: () => true,
}));
vi.mock("./SignRoute", () => ({
	SignRoute: () => <div data-testid="sign-route" />,
}));
vi.mock("../api/client", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../api/client")>();
	return {
		...actual,
		call: async (name: string, options: unknown) => {
			calls(name, options);
			if (name === "roomInvite") {
				if (state.status === "offline") throw new Error("offline");
				if (state.status === "gone")
					throw new actual.AccountsApiError(404, "Not found");
				if (state.accepted || state.status !== "open")
					return {
						for_viewer: state.forViewer,
						status: state.accepted ? "accepted" : state.status,
					};
				return {
					expires_at: "2026-12-30T12:15:00Z",
					for_viewer: state.forViewer,
					has_account: false,
					inviter: { name: "Robin Example" },
					organisation: { name: "Example Town Council (sample)" },
					person: {
						email: "noor@example-town.example",
						first_name: "Noor",
						last_name: "Example",
					},
					status: state.accepted ? "accepted" : state.status,
				};
			}
			if (name === "acceptRoomInvite") {
				if (state.acceptRefused)
					throw new actual.AccountsApiError(
						state.acceptRefused,
						"Refused",
						{},
						{
							action: "none",
							code: "invite.not_found",
							detail: "Refused",
							params: {},
						},
					);
				state.accepted = true;
				return { org_id: "0199a1b5-0000-7000-8000-000000000001" };
			}
			throw new Error(`unexpected call ${name}`);
		},
	};
});

const load = async () => {
	expect(RoomJoinGate, "SignGate exports RoomJoinGate").toBeTypeOf("function");
	return RoomJoinGate;
};

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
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
});

beforeEach(() => {
	Object.assign(state, {
		accepted: false,
		acceptRefused: null,
		forViewer: undefined,
		me: null,
		signedIn: false,
		status: "open",
	});
	auth.hasSession.mockImplementation(async () => state.signedIn);
	auth.sendSignInCode.mockResolvedValue(undefined);
	auth.signInWithCode.mockImplementation(async () => {
		state.signedIn = true;
		state.me = { email: "noor@example-town.example" };
	});
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

const ORG = "0199a1b5-0000-7000-8000-000000000001";
const open = async (client = new QueryClient()) => {
	const RoomJoinGate = await load();
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<QueryClientProvider client={client}>
					<MemoryRouter initialEntries={[`/o/${ORG}/account/join?invite=tok`]}>
						<Routes>
							<Route
								path="/o/:organisationId/account/join"
								element={<RoomJoinGate />}
							/>
						</Routes>
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
};

const accepts = () =>
	calls.mock.calls.filter(([name]) => name === "acceptRoomInvite");
const landed = () =>
	navigate.mock.calls.some(([to]) => to === `/o/${ORG}/overview`);

describe("the room invitation page, signed out", () => {
	it("says who invited them to which organisation, and asks for no signature", async () => {
		await open();
		const banner = await screen.findByTestId("invite-banner");
		expect(banner.textContent).toContain("Robin Example");
		expect(banner.textContent).toContain("Example Town Council (sample)");
		expect(
			(screen.getByTestId("invite-first-name") as HTMLInputElement).value,
		).toBe("Noor");
		expect(document.body.textContent ?? "").not.toMatch(/sign electronically/);
		expect(calls).toHaveBeenCalledWith(
			"roomInvite",
			expect.objectContaining({
				params: { orgId: ORG },
				query: { invite: "tok" },
			}),
		);
	});

	it("signs in with the emailed code, accepts once and lands in the room", async () => {
		await open();
		fireEvent.click(await screen.findByTestId("invite-send-code"));
		expect(auth.sendSignInCode).toHaveBeenCalledWith(
			"noor@example-town.example",
		);
		const digits = Array.from(
			(await screen.findByTestId("invite-code"))
				.closest("div")
				?.querySelectorAll("input") ?? [],
		).filter((i) => i.type !== "hidden");
		await act(async () => {
			digits.forEach((input, i) => {
				fireEvent.change(input, { target: { value: String(i + 1) } });
			});
		});
		expect(accepts()).toHaveLength(0);
		expect(auth.signInWithCode).not.toHaveBeenCalled();
		const go = screen.queryByTestId("invite-open");
		if (go && !go.hasAttribute("disabled"))
			await act(async () => {
				fireEvent.click(go);
			});
		await waitFor(() => expect(landed()).toBe(true));
		expect(accepts()).toHaveLength(1);
		expect(accepts()[0]?.[1]).toMatchObject({
			body: { first_name: "Noor", invite: "tok", last_name: "Example" },
			params: { orgId: ORG },
		});
	});

	it("tells someone waiting for a code what to do, only on the code step", async () => {
		await open();
		fireEvent.click(await screen.findByTestId("invite-send-code"));
		await screen.findByTestId("invite-code");
		expect(screen.getByTestId("invite-no-code").textContent).toBe(
			"No code after a minute? Check your spam folder, or ask the person who shared this with you to add you.",
		);
	});

	it("does not say it before the code step", async () => {
		await open();
		expect(await screen.findByTestId("invite-send-code")).toBeTruthy();
		expect(screen.queryByTestId("invite-no-code")).toBeNull();
	});

	it("says an accepted invitation is accepted, and offers to log in", async () => {
		state.status = "accepted";
		await open();
		expect(await screen.findByTestId("invite-accepted")).toBeTruthy();
		expect(screen.queryByTestId("invite-send-code")).toBeNull();
	});

	it("says a closed invitation is closed", async () => {
		state.status = "closed";
		await open();
		expect(await screen.findByTestId("invite-closed")).toBeTruthy();
		expect(screen.queryByTestId("invite-send-code")).toBeNull();
	});

	it("says a withdrawn link no longer works", async () => {
		state.status = "gone";
		await open();
		expect(await screen.findByTestId("invite-gone")).toBeTruthy();
	});
});

describe("the room invitation page, signed in", () => {
	it("accepts an open invitation for this address once and lands in the room", async () => {
		state.signedIn = true;
		state.me = { email: "noor@example-town.example" };
		await open();
		const scope = await screen.findByTestId("room-scope");
		expect(scope.textContent).toContain("shared workspaces");
		expect(scope.textContent).toContain("12:15 UTC");
		expect(scope.textContent).toContain("signing rights");
		expect(accepts()).toHaveLength(0);
		expect(landed()).toBe(false);
		fireEvent.click(screen.getByRole("button", { name: "Join the room" }));
		await waitFor(() => expect(landed()).toBe(true));
		expect(accepts()).toHaveLength(1);
	});

	it("reads everything afresh before landing, so the room shows at once", async () => {
		state.signedIn = true;
		state.me = { email: "noor@example-town.example" };
		const client = new QueryClient();
		const order: string[] = [];
		const reset = client.resetQueries.bind(client);
		vi.spyOn(client, "resetQueries").mockImplementation(async (...args) => {
			order.push("reset");
			await reset(...(args as Parameters<typeof reset>));
		});
		navigate.mockImplementation(() => order.push("navigate"));
		await open(client);
		fireEvent.click(await screen.findByTestId("invite-join"));
		await waitFor(() => expect(landed()).toBe(true));
		expect(order.slice(0, 2)).toEqual(["reset", "navigate"]);
	});

	for (const status of [403, 404, 409])
		it(`says so when accepting is refused (${status}), instead of waiting forever`, async () => {
			state.signedIn = true;
			state.me = { email: "noor@example-town.example" };
			state.acceptRefused = status;
			await open();
			fireEvent.click(await screen.findByTestId("invite-join"));
			const failed = await screen.findByTestId("invite-failed");
			expect(failed.querySelector("[data-error-code]")).toBeTruthy();
			expect(landed()).toBe(false);
			expect(accepts()).toHaveLength(1);
		});

	it("offers the room without accepting a second time", async () => {
		state.signedIn = true;
		state.me = { email: "noor@example-town.example" };
		state.status = "accepted";
		await open();
		expect(await screen.findByText("Open the room")).toBeTruthy();
		expect(accepts()).toHaveLength(0);
	});

	it.each(["expired", "closed", "gone", "offline"] as const)(
		"never accepts a %s link on an unattended signed-in device",
		async (status) => {
			state.signedIn = true;
			state.me = { email: "noor@example-town.example" };
			state.status = status;
			await open();
			const id =
				status === "offline"
					? "invite-unavailable"
					: status === "gone"
						? "invite-gone"
						: "invite-closed";
			expect(await screen.findByTestId(id)).toBeTruthy();
			expect(accepts()).toHaveLength(0);
			expect(landed()).toBe(false);
		},
	);

	it("uses the verified address check even when a profile matches and lets a failed sign-out retry", async () => {
		state.signedIn = true;
		state.me = { email: "noor@example-town.example" };
		state.forViewer = false;
		auth.signOut.mockRejectedValueOnce(new Error("offline"));
		await open();
		fireEvent.click(await screen.findByTestId("invite-switch-account"));
		expect(
			await screen.findByText("We could not sign you out. Try again."),
		).toBeTruthy();
		expect(
			(screen.getByTestId("invite-switch-account") as HTMLButtonElement)
				.disabled,
		).toBe(false);
		expect(accepts()).toHaveLength(0);
	});

	it("stops someone signed in under another address before anything is accepted", async () => {
		state.signedIn = true;
		state.me = { email: "robin@example-town.example" };
		await open();
		expect(await screen.findByTestId("invite-not-you")).toBeTruthy();
		expect(accepts()).toHaveLength(0);
	});
});
