// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiUrl, downloadEvidence, openPdf } from "./client";

const confirm = vi.hoisted(() => vi.fn());
vi.mock("@/features/staff/shell/ConfirmStaffAction", () => ({
	confirmStaffAction: confirm,
}));

const org = "00000000-0000-4000-8000-000000000001";
const doc = "00000000-0000-4000-8000-000000000002";
const base = `/api/v2/admin/accounts/${org}/documents/${doc}`;
const signed = `${base}/signed.pdf`;
const evidence = `${base}/evidence`;
const denied = () =>
	Response.json({ code: "staff.confirmation_required" }, { status: 403 });
const create = vi.fn(() => "blob:local-copy");
const revoke = vi.fn();
const downloads: string[] = [];

beforeEach(() => {
	vi.stubGlobal(
		"URL",
		class extends URL {
			static createObjectURL = create;
			static revokeObjectURL = revoke;
		},
	);
	vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
		this: HTMLAnchorElement,
	) {
		downloads.push(this.download);
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	downloads.length = 0;
});

it("requests a single original through the verified staff path and drops the object URL", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(denied())
		.mockResolvedValueOnce(
			new Response("sample", { headers: { "content-type": "message/rfc822" } }),
		);
	confirm.mockResolvedValueOnce(true);
	await downloadEvidence(evidence, "../acceptance.eml");
	expect(send).toHaveBeenCalledTimes(2);
	expect(send.mock.calls[0]).toEqual([
		apiUrl(evidence),
		{ credentials: "include", method: "GET" },
	]);
	expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
	expect(confirm).toHaveBeenCalledOnce();
	expect(downloads).toEqual(["acceptance.eml"]);
	expect(revoke).toHaveBeenCalledWith("blob:local-copy");
	expect(document.querySelector("a[download]")).toBeNull();
});

it("rejects foreign, customer and malformed evidence links before making a request", async () => {
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockRejectedValue(new Error("unexpected request"));
	for (const url of [
		`https://example.test${evidence}`,
		`${evidence}?next=1`,
		signed,
		evidence.replace("admin/accounts", "orgs"),
	]) {
		await expect(downloadEvidence(url, "a.eml")).rejects.toMatchObject({
			status: 400,
		});
	}
	expect(send).not.toHaveBeenCalled();
	expect(downloads).toEqual([]);
});

it("cancelling confirmation for a signed copy leaves the current page alone", async () => {
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	const send = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(denied());
	confirm.mockResolvedValueOnce(false);
	await expect(openPdf(signed)).rejects.toMatchObject({ status: 403 });
	expect(confirm).toHaveBeenCalledOnce();
	expect(send).toHaveBeenCalledOnce();
	expect(open).not.toHaveBeenCalled();
	expect(create).not.toHaveBeenCalled();
	expect(downloads).toEqual([]);
});

it("opens a signed copy after confirmation and revokes its temporary URL", async () => {
	vi.useFakeTimers();
	const tab = { location: { href: "" }, opener: window };
	const open = vi
		.spyOn(window, "open")
		.mockReturnValue(tab as unknown as Window);
	vi.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(denied())
		.mockResolvedValueOnce(new Response("%PDF"));
	confirm.mockImplementationOnce(async () => {
		expect(open).not.toHaveBeenCalled();
		return true;
	});
	await openPdf(signed);
	expect(open).toHaveBeenCalledOnce();
	expect(tab.opener).toBeNull();
	expect(tab.location.href).toBe("blob:local-copy");
	vi.advanceTimersByTime(60_000);
	expect(revoke).toHaveBeenCalledWith("blob:local-copy");
});

it("offers the same bytes as a download if the browser blocks the tab", async () => {
	vi.useFakeTimers();
	vi.spyOn(window, "open").mockReturnValue(null);
	const send = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(new Response("%PDF"));
	await openPdf(signed);
	expect(send).toHaveBeenCalledOnce();
	expect(downloads).toEqual(["signed-document.pdf"]);
	vi.advanceTimersByTime(60_000);
	expect(revoke).toHaveBeenCalledWith("blob:local-copy");
});

it("keeps a customer's signed document on the customer route", async () => {
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	const path = `/api/v2/orgs/${org}/account/documents/${doc}/signed.pdf`;
	await openPdf(path);
	expect(open).toHaveBeenCalledWith(apiUrl(path), "_blank", "noopener");
	expect(confirm).not.toHaveBeenCalled();
});
