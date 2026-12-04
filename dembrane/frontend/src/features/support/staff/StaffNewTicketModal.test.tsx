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
const ORG = "0199a1bd-0000-7000-8000-0000000000c1";
const BOB_ID = "0199a1bd-0000-7000-8000-0000000000b2";
const RAAD = "0199a1bd-0000-7000-8000-0000000000d3";
const ADA = {
	email: "ada@testdorp.example",
	name: "Ada Lovelace",
	orgs: [
		{
			id: ORG,
			name: "Testdorp",
			workspaces: [{ id: WS.id, name: WS.name }],
		},
	],
	user_id: REQUESTER_ID,
};
const BOB = {
	email: "bob@testdorp.example",
	name: null,
	orgs: [
		{
			id: ORG,
			name: "Testdorp",
			workspaces: [
				{ id: WS.id, name: WS.name },
				{ id: RAAD, name: "Raad" },
			],
		},
	],
	user_id: BOB_ID,
};

function open() {
	const calls = fakeApi((c) => {
		if (c.method === "POST") return staffTicket();
		if (c.path.startsWith("/v2/admin/support/people?"))
			return { more: true, people: [ADA, BOB] };
		return new Response("{}", { status: 404 });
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

const search = (text: string) =>
	fireEvent.change(screen.getByLabelText("Customer email"), {
		target: { value: text },
	});
// Each row: the person, then their orgs.
const rows = async () =>
	(await screen.findAllByRole("option")).map((o) => o.textContent);
const row = (text: string) =>
	screen
		.getAllByRole("option")
		.find((o) => o.textContent === text) as HTMLElement;
const workspace = () =>
	screen.getByRole("textbox", { name: "Workspace" }) as HTMLInputElement;
const pickWorkspace = async (name: string) => {
	fireEvent.click(workspace());
	fireEvent.click(await screen.findByRole("option", { name }));
};
const openButton = () =>
	screen.getByRole("button", { name: "Open ticket" }) as HTMLButtonElement;

it("finds people by any part, fills in their email, then sends the workspace picked for them", async () => {
	const calls = open();
	search("t");
	search("testd");
	expect(await rows()).toEqual([
		"ada@testdorp.example · Ada LovelaceTestdorp",
		"bob@testdorp.exampleTestdorp",
	]);
	expect(
		calls.filter((c) => c.path.startsWith("/v2/admin/support/people")),
	).toEqual([
		{
			body: undefined,
			method: "GET",
			path: "/v2/admin/support/people?q=testd",
		},
	]);
	fireEvent.click(row("bob@testdorp.exampleTestdorp"));
	expect(
		(screen.getByLabelText("Customer email") as HTMLInputElement).value,
	).toBe("bob@testdorp.example");
	// Bob is in two workspaces, so none is guessed.
	expect(workspace().value).toBe("Not in a workspace");
	await pickWorkspace("Raad (Testdorp)");
	write();
	fireEvent.click(openButton());
	expect(await posted(calls)).toEqual({
		body: {
			body: "They asked us to change it.",
			id: expect.any(String),
			internal: false,
			requester_email: "bob@testdorp.example",
			subject: "Invoice address",
			workspace_id: RAAD,
		},
		method: "POST",
		path: "/v2/admin/support/tickets",
	});
});

it("a person in one workspace gets it preselected; Not in a workspace sends null", async () => {
	const calls = open();
	search("ada");
	await rows();
	fireEvent.click(row("ada@testdorp.example · Ada LovelaceTestdorp"));
	expect(workspace().value).toBe("Gemeente Testdorp (Testdorp)");
	await pickWorkspace("Not in a workspace");
	write();
	fireEvent.click(openButton());
	expect((await posted(calls)).body).toMatchObject({
		requester_email: "ada@testdorp.example",
		workspace_id: null,
	});
});

it("Open ticket and Workspace wait for a picked customer", async () => {
	open();
	write();
	expect(openButton().disabled).toBe(true);
	expect(workspace().disabled).toBe(true);
	search("ada");
	await rows();
	expect(openButton().disabled).toBe(true);
	fireEvent.click(row("ada@testdorp.example · Ada LovelaceTestdorp"));
	expect(openButton().disabled).toBe(false);
	expect(workspace().disabled).toBe(false);
	// Typing again drops the pick and its workspace.
	search("ada lov");
	expect(openButton().disabled).toBe(true);
	expect(workspace().disabled).toBe(true);
	expect(workspace().value).toBe("");
});

it("Internal hides both customer fields and opens a ticket without a requester", async () => {
	const calls = open();
	fireEvent.click(screen.getByRole("switch", { name: /^Internal/ }));
	expect(screen.queryByLabelText("Customer email")).toBeNull();
	expect(screen.queryByRole("textbox", { name: "Workspace" })).toBeNull();
	write();
	fireEvent.click(openButton());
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
it("a failed open offers Try again, never Contact support, and keeps what was written", async () => {
	let failed = false;
	const calls = fakeApi((c) => {
		if (c.method !== "POST") return new Response("{}", { status: 404 });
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

it("opens the list under the field at once, with a loader, until the people arrive", async () => {
	open();
	search("ad");
	expect(screen.getByText("Searching…")).toBeTruthy();
	expect(await rows()).toHaveLength(2);
	expect(screen.queryByText("Searching…")).toBeNull();
	search("a");
	await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
	expect(screen.queryByText("Searching…")).toBeNull();
});
