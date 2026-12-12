// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/config";
import { apiJson } from "@/lib/apiJson";
import { staffFetch } from "@/lib/staffFetch";

const path = "/v2/admin/access/grants";
const url = `${API_BASE_URL}${path}`;
const denied = (code = "staff.confirmation_required") =>
	Response.json({ code }, { status: 403 });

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
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<ModalsProvider>
					<span />
				</ModalsProvider>
			</MantineProvider>
		</I18nProvider>,
	);
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function enter(code: string) {
	const input = await screen.findByLabelText("Six-digit code");
	fireEvent.change(input, { target: { value: code } });
	fireEvent.click(screen.getByText("Confirm and continue"));
}

it("confirms separately and resubmits exactly the original action once", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(denied())
		.mockResolvedValueOnce(Response.json({ ok: true }))
		.mockResolvedValueOnce(Response.json({ done: true }));
	const request = apiJson(path, {
		body: { policy: "staff:accounts" },
		method: "POST",
	});
	await enter("012345");
	expect(await request).toEqual({ done: true });
	expect(send).toHaveBeenCalledTimes(3);
	expect(send.mock.calls[0]).toEqual(send.mock.calls[2]);
	expect(send.mock.calls[1]).toEqual([
		`${API_BASE_URL}/v2/admin/access/confirm`,
		expect.objectContaining({
			body: '{"code":"012345"}',
			credentials: "include",
			method: "POST",
		}),
	]);
	expect(JSON.stringify(send.mock.calls[2])).not.toContain("012345");
});

it("does not grant a second action while waiting or retry after cancel or a bad code", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => denied());
	const request = staffFetch(url);
	await enter("123456");
	expect(
		await screen.findByText("Check the code or wait for the next one."),
	).toBeTruthy();
	expect((await staffFetch(url)).status).toBe(403);
	fireEvent.click(screen.getByText("Cancel"));
	expect((await request).status).toBe(403);
	expect(send).toHaveBeenCalledTimes(3);
});

it("never asks for a code for another server, an aborted action or a missing grant", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(denied("access.staff_only"))
		.mockImplementation(async () => denied());
	expect((await staffFetch(url)).status).toBe(403);
	expect(
		(await staffFetch("https://another.example/v2/admin/access/confirm"))
			.status,
	).toBe(403);
	const controller = new AbortController();
	const request = staffFetch(url, { signal: controller.signal });
	controller.abort();
	expect((await request).status).toBe(403);
	expect(send).toHaveBeenCalledTimes(3);
	expect(screen.queryByLabelText("Six-digit code")).toBeNull();
});

it("only confirms the exact room link creation endpoint in a data room", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => denied());
	const room = `${API_BASE_URL}/v2/orgs/50d17bc3-9c60-4e16-a4cc-bbeade222222/data-room`;
	const links = `${room}/share-links`;
	expect((await staffFetch(links)).status).toBe(403);
	expect(
		(await staffFetch(`${room}/questions`, { method: "POST" })).status,
	).toBe(403);
	expect(
		(await staffFetch(`${links}/anything`, { method: "POST" })).status,
	).toBe(403);
	expect(screen.queryByLabelText("Six-digit code")).toBeNull();
	send
		.mockResolvedValueOnce(denied())
		.mockResolvedValueOnce(Response.json({ ok: true }))
		.mockResolvedValueOnce(Response.json({ done: true }));
	const request = staffFetch(links, {
		body: '{"expires_in_days":30}',
		method: "POST",
	});
	await enter("012345");
	expect(await (await request).json()).toEqual({ done: true });
	expect(send.mock.calls[3]).toEqual(send.mock.calls[5]);
	expect(send).toHaveBeenCalledTimes(6);
});

it("confirms only supported staff writes on billing and workspace routes", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => denied());
	const id = "50d17bc3-9c60-4e16-a4cc-bbeade222222";
	const base = `${API_BASE_URL}/v2/billing-accounts/${id}`;
	for (const [method, suffix] of [
		["GET", "retry-charge"],
		["PUT", "cancel"],
		["POST", "billing-details"],
		["POST", "checkout/extra"],
		["POST", "invoices"],
		["POST", "sync?flow=other"],
	])
		expect((await staffFetch(`${base}/${suffix}`, { method })).status).toBe(
			403,
		);
	expect(screen.queryByLabelText("Six-digit code")).toBeNull();
	for (const [method, endpoint] of [
		["POST", `${base}/retry-charge`],
		["POST", `${base}/sync?flow=method`],
		["PUT", `${base}/billing-details`],
		["PATCH", `${API_BASE_URL}/v2/workspaces/${id}/tier`],
	] as const) {
		send
			.mockResolvedValueOnce(denied())
			.mockResolvedValueOnce(Response.json({ ok: true }))
			.mockResolvedValueOnce(Response.json({ done: true }));
		const req = staffFetch(endpoint, { body: "{}", method });
		await enter("012345");
		expect(await (await req).json()).toEqual({ done: true });
		expect(send.mock.calls.at(-1)).toEqual(send.mock.calls.at(-3));
	}
});

it("a second refusal stays refused after confirmation", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(denied())
		.mockResolvedValueOnce(Response.json({ ok: true }))
		.mockResolvedValueOnce(denied());
	const request = staffFetch(url);
	await enter("654321");
	expect((await request).status).toBe(403);
	expect(send).toHaveBeenCalledTimes(3);
});
