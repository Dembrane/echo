// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	type Call,
	fakeApi,
	REQUESTER_ID,
	renderAt,
	setupDom,
	staffTicket,
} from "../testing";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));

const { StaffNewTicketModal } = await import("./StaffNewTicketModal");

beforeAll(setupDom);
afterEach(cleanup);

const WS = {
	id: "0199a1bd-0000-7000-8000-0000000000d2",
	name: "Gemeente Testdorp",
	org_name: "Testdorp",
};
const unknown = () =>
	new Response(
		JSON.stringify({
			action: "fix_input",
			code: "support.requester_unknown",
			detail: "No one with this email",
		}),
		{ status: 404 },
	);

function open() {
	const calls = fakeApi((c) => {
		if (c.method === "POST") return staffTicket();
		if (c.path.includes("email=ada%40testdorp.example"))
			return { user_id: REQUESTER_ID, workspaces: [WS] };
		return unknown();
	});
	renderAt(
		"/en-US/admin/support",
		<StaffNewTicketModal opened onClose={() => {}} />,
	);
	return calls;
}

function write() {
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Invoice address" },
	});
	fireEvent.change(screen.getByLabelText("Message"), {
		target: { value: "They asked us to change it." },
	});
}

const posted = (calls: Call[]) =>
	waitFor(() => {
		const c = calls.find((c) => c.method === "POST");
		expect(c).toBeTruthy();
		return c as Call;
	});

it("opens an internal ticket without a requester", async () => {
	const calls = open();
	fireEvent.click(screen.getByRole("switch", { name: /^Internal/ }));
	expect(screen.queryByLabelText("Requester email")).toBeNull();
	write();
	fireEvent.click(screen.getByRole("button", { name: "Open ticket" }));
	expect(await posted(calls)).toEqual({
		body: {
			body: "They asked us to change it.",
			id: expect.any(String),
			internal: true,
			requester_email: null,
			subject: "Invoice address",
			workspace_id: null,
		},
		method: "POST",
		path: "/v2/admin/support/tickets",
	});
});

it("says when no one has the email, and opens nothing", async () => {
	open();
	fireEvent.change(screen.getByLabelText("Requester email"), {
		target: { value: "nobody@testdorp.example" },
	});
	write();
	expect(await screen.findByText("No one with this email")).toBeTruthy();
	expect(
		screen
			.getByRole("button", { name: "Open ticket" })
			.hasAttribute("disabled"),
	).toBe(true);
});

it("opens a ticket on behalf of a person, in the workspace staff pick", async () => {
	const calls = open();
	fireEvent.change(screen.getByLabelText("Requester email"), {
		target: { value: " ada@testdorp.example " },
	});
	fireEvent.click(await screen.findByRole("textbox", { name: "Workspace" }));
	expect(
		screen.getByRole("option", { name: "Not in a workspace" }),
	).toBeTruthy();
	fireEvent.click(
		screen.getByRole("option", { name: "Gemeente Testdorp (Testdorp)" }),
	);
	write();
	fireEvent.click(screen.getByRole("button", { name: "Open ticket" }));
	expect(await posted(calls)).toEqual({
		body: {
			body: "They asked us to change it.",
			id: expect.any(String),
			internal: false,
			requester_email: "ada@testdorp.example",
			subject: "Invoice address",
			workspace_id: WS.id,
		},
		method: "POST",
		path: "/v2/admin/support/tickets",
	});
});

it("leaves the ticket unplaced by default", async () => {
	const calls = open();
	fireEvent.change(screen.getByLabelText("Requester email"), {
		target: { value: "ada@testdorp.example" },
	});
	expect(
		(
			(await screen.findByRole("textbox", {
				name: "Workspace",
			})) as HTMLInputElement
		).value,
	).toBe("Not in a workspace");
	write();
	fireEvent.click(screen.getByRole("button", { name: "Open ticket" }));
	expect((await posted(calls)).body).toMatchObject({ workspace_id: null });
});

it("a failed open offers Try again, never Contact support, and keeps what was written", async () => {
	let failed = false;
	const calls = fakeApi((c) => {
		if (c.method !== "POST") return unknown();
		if (failed) return staffTicket();
		failed = true;
		return new Response(JSON.stringify({ detail: "boom" }), { status: 500 });
	});
	renderAt(
		"/en-US/admin/support",
		<StaffNewTicketModal opened onClose={() => {}} />,
	);
	fireEvent.click(screen.getByRole("switch", { name: /^Internal/ }));
	write();
	fireEvent.click(screen.getByRole("button", { name: "Open ticket" }));
	const again = await screen.findByRole("button", { name: "Try again" });
	expect(screen.queryByText("Contact support")).toBeNull();
	expect(screen.getByLabelText("Subject")).toHaveProperty(
		"value",
		"Invoice address",
	);
	fireEvent.click(again);
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(2),
	);
	// Try again resends under the same id, so a lost answer opens one ticket.
	const ids = calls
		.filter((c) => c.method === "POST")
		.map((c) => (c.body as { id?: string }).id);
	expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
	expect(ids[1]).toBe(ids[0]);
});
