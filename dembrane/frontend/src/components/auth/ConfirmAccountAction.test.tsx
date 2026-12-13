// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inviteToOrg, inviteToWorkspace } from "@/components/invite/api";
import { API_BASE_URL } from "@/config";
import { accountFetch, confirmAccess } from "@/lib/accountFetch";
import { apiJson } from "@/lib/apiJson";

const org = "5f1a2b3c-0d4e-4f60-8a71-92b3c4d5e6f7";
const doc = "0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b";
const session = "a".repeat(64);
const root = `${API_BASE_URL}/v2`;
const target = `${root}/orgs/${org}/account/documents/${doc}/sign`;
const ask = `${root}/me/confirmation/code`;
const verify = `${root}/me/confirmation/verify`;
const refused = (method: "email" | "totp" = "email") =>
	Response.json(
		{ code: "auth.confirmation_required", detail: { method, session } },
		{ status: 403 },
	);
const approved = () => Response.json({ ok: true });
const request = {
	body: JSON.stringify({ values: { name: "Example Signer" } }),
	credentials: "include",
	headers: { "Content-Type": "application/json" },
	method: "POST",
} as const;

beforeEach(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	vi.stubGlobal("matchMedia", () => ({
		addEventListener: () => {},
		matches: false,
		removeEventListener: () => {},
	}));
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	render(
		<StrictMode>
			<I18nProvider i18n={i18n}>
				<MantineProvider env="test">
					<ModalsProvider>
						<span />
					</ModalsProvider>
				</MantineProvider>
			</I18nProvider>
		</StrictMode>,
	);
});

afterEach(() => {
	window.dispatchEvent(new Event("pagehide"));
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function enter(label: string, code = "123456") {
	const field = await screen.findByLabelText("Six-digit code");
	fireEvent.change(field, { target: { value: code } });
	const button = screen.getByRole("button", { name: label });
	await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
	fireEvent.click(button);
}

it("sends a single email, retries a wrong code and submits exactly the reviewed signature once", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(refused())
		.mockResolvedValueOnce(approved())
		.mockResolvedValueOnce(
			Response.json({ code: "account.otp_invalid" }, { status: 400 }),
		)
		.mockResolvedValueOnce(approved())
		.mockResolvedValueOnce(refused());
	const result = accountFetch(target, request);
	const field = await screen.findByLabelText("Six-digit code");
	expect(field.getAttribute("type")).toBe("password");
	expect(field.getAttribute("autocomplete")).toBe("one-time-code");
	expect(field.hasAttribute("data-ph-no-capture")).toBe(true);
	expect(field.getAttribute("inputmode")).toBe("numeric");
	await enter("Confirm and sign", "654321");
	expect((await screen.findByRole("alert")).textContent).toMatch(/expired/);
	expect((field as HTMLInputElement).value).toBe("");
	expect(send.mock.calls.map(([url]) => url)).toEqual([target, ask, verify]);
	await enter("Confirm and sign");
	await act(async () => {
		expect((await result).status).toBe(403);
	});
	expect(send.mock.calls.map(([url]) => url)).toEqual([
		target,
		ask,
		verify,
		verify,
		target,
	]);
	expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toEqual({ session });
	expect(JSON.parse(String(send.mock.calls[3][1]?.body))).toEqual({
		code: "123456",
		session,
	});
	const retry = send.mock.calls[4][1];
	expect(retry?.body).toBe(request.body);
	expect(retry?.redirect).toBe("error");
	expect(new Headers(retry?.headers).get("x-confirmation-session")).toBe(
		session,
	);
	expect(new Headers(retry?.headers).get("content-type")).toBe(
		"application/json",
	);
});

it("never falls back from the authenticator to email, and keeps a cancelled signer change unsent", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(refused("totp"));
	const signer = `${target}er`;
	const result = accountFetch(signer, request);
	await screen.findByText("Confirm signer changes");
	expect(
		screen.getByText(/current six-digit code from your authenticator app/),
	).toBeTruthy();
	expect(screen.queryByText(/Send a new code/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
	expect((await result).status).toBe(403);
	expect(send).toHaveBeenCalledTimes(1);
});

it("can use a code already sent despite the resend limit, but stops on an account switch", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(refused())
		.mockResolvedValueOnce(
			Response.json({ params: { retry_after_seconds: 42 } }, { status: 429 }),
		)
		.mockResolvedValueOnce(
			Response.json({ code: "auth.confirmation_changed" }, { status: 409 }),
		);
	const result = accountFetch(target, request);
	expect(await screen.findByText("Send a new code in 42s")).toBeTruthy();
	await enter("Confirm and sign");
	expect((await screen.findByRole("alert")).textContent).toMatch(
		/sign-in has changed/,
	);
	expect(
		screen
			.getByRole("button", { name: "Confirm and sign" })
			.hasAttribute("disabled"),
	).toBe(true);
	fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
	expect((await result).status).toBe(403);
	expect(send).toHaveBeenCalledTimes(3);
});

it("binds concurrent invitations from one submission to one verification and excludes other forms", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async (url, init) => {
			if (url === verify) return approved();
			if (new Headers(init?.headers).get("x-confirmation-session") === session)
				return String(url).endsWith("/check")
					? Response.json({ session })
					: Response.json({ status: "invited" });
			return refused("totp");
		});
	const pending = confirmAccess();
	await screen.findByLabelText("Six-digit code");
	expect((await accountFetch(target, request)).status).toBe(403);
	await enter("Confirm and grant access");
	await act(async () => {
		const confirmation = await pending;
		const sent = await Promise.all([
			inviteToOrg(org, "first@example.test", "admin", confirmation),
			inviteToWorkspace(doc, "second@example.test", "admin", { confirmation }),
		]);
		expect(sent.map((r) => r.status)).toEqual(["invited", "invited"]);
	});
	expect(send.mock.calls.filter(([url]) => url === verify)).toHaveLength(1);
	expect(send.mock.calls.filter(([url]) => url === target)).toHaveLength(1);
	expect(
		send.mock.calls.filter(([, init]) =>
			new Headers(init?.headers).has("x-confirmation-session"),
		),
	).toHaveLength(3);
});

it("checks support access before sending the ticket and its screenshots exactly once", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(refused("totp"))
		.mockResolvedValueOnce(approved())
		.mockResolvedValueOnce(Response.json({ session }))
		.mockResolvedValueOnce(Response.json({ id: "ticket" }));
	const ticket = new FormData();
	ticket.set("offer_access", "true");
	ticket.set("attachments", new File(["example"], "screenshot.png"));
	const posting = confirmAccess().then((confirmation) =>
		apiJson("/v2/support/tickets", {
			body: ticket,
			confirmation,
			method: "POST",
		}),
	);
	await screen.findByLabelText("Six-digit code");
	expect(send).toHaveBeenCalledTimes(1);
	await enter("Confirm and grant access");
	await act(async () => {
		expect(await posting).toEqual({ id: "ticket" });
	});
	expect(
		send.mock.calls.filter(([, init]) => init?.body === ticket),
	).toHaveLength(1);
	const upload = send.mock.calls.at(-1)?.[1];
	expect(new Headers(upload?.headers).get("x-confirmation-session")).toBe(
		session,
	);
	expect(new Headers(upload?.headers).has("content-type")).toBe(false);
});

it("aborting the original action closes the prompt and cancels verification", async () => {
	const stop = new AbortController();
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(refused("totp"))
		.mockImplementationOnce(async (_url, init) => {
			const signal = init?.signal;
			return new Promise((_res, reject) =>
				signal?.addEventListener("abort", () => reject(new Error("cancelled"))),
			);
		});
	const result = accountFetch(target, { ...request, signal: stop.signal });
	await enter("Confirm and sign");
	await act(async () => {
		stop.abort();
		expect((await result).status).toBe(403);
	});
	expect(send.mock.calls[1][1]?.signal?.aborted).toBe(true);
	expect(send).toHaveBeenCalledTimes(2);
});

it("never retries an ordinary refusal, untrusted URL, unrecognised path, redirect or stream", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => refused());
	send.mockResolvedValueOnce(
		Response.json({ code: "access.forbidden" }, { status: 403 }),
	);
	await accountFetch(target, request);
	await accountFetch(
		`https://elsewhere.invalid/api/v2/orgs/${org}/invites`,
		request,
	);
	await accountFetch(`${target}/remind`, request);
	await accountFetch(target, { ...request, body: new FormData() });
	await accountFetch(target, { ...request, method: "DELETE" });
	send.mockResolvedValueOnce(
		Object.defineProperty(refused(), "redirected", { value: true }),
	);
	await accountFetch(target, request);
	send.mockResolvedValueOnce(
		Response.json(
			{
				code: "auth.confirmation_required",
				detail: { method: "email", session: "" },
			},
			{ status: 403 },
		),
	);
	await accountFetch(target, request);
	expect(screen.queryByLabelText("Six-digit code")).toBeNull();
	expect(send).toHaveBeenCalledTimes(7);
});
