// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import cases from "@/features/staff/workflows/specs/newTicket.feature?raw";
import { runFeature } from "@/features/staff/workflows/specs/runFeature";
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

function open(ada = ADA) {
	const calls = fakeApi((c) => {
		if (c.method === "POST") return staffTicket();
		if (c.path.startsWith("/v2/admin/support/people?"))
			return { more: true, people: [ada, BOB] };
		return new Response("{}", { status: 404 });
	});
	renderAt(
		"/en-US/staff/support",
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
		"/en-US/staff/support",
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

runFeature(cases, () => {
	let calls: Call[] = [];
	const choose = async (person: typeof ADA | typeof BOB) => {
		search(person.email);
		fireEvent.click(
			await screen.findByRole("option", { name: new RegExp(person.email) }),
		);
	};
	const toggle = () =>
		fireEvent.click(screen.getByRole("switch", { name: /^Internal/ }));
	return {
		"Given Ada has no listed workspace": async () => {
			calls = open({ ...ADA, orgs: [] });
			await choose(ADA);
			expect(screen.getByText(/no listed workspace/i)).toBeTruthy();
		},
		"Given Sam has selected Ada and drafted a question": async () => {
			calls = open();
			await choose(ADA);
			write();
		},
		"Given the first version was saved before the connection failed": () => {
			calls = fakeApi(() =>
				Response.json(
					{
						action: "none",
						code: "support.duplicate_id",
						detail: "Already saved",
					},
					{ status: 409 },
				),
			);
			renderAt(
				"/en-US/staff/support",
				<StaffNewTicketModal opened onClose={() => {}} />,
			);
			toggle();
		},
		"Then Ada and the original question are both visible": () => {
			expect(screen.getByLabelText("Customer email")).toHaveProperty(
				"value",
				ADA.email,
			);
			expect(screen.getByLabelText("Subject")).toHaveProperty(
				"value",
				"Invoice address",
			);
			expect(screen.getByLabelText("Message")).toHaveProperty(
				"value",
				"They asked us to change it.",
			);
			expect(workspace().value).toBe("Gemeente Testdorp (Testdorp)");
		},
		"Then Bob has an empty draft": () => {
			expect(screen.getByLabelText("Subject")).toHaveProperty("value", "");
			expect(screen.getByLabelText("Message")).toHaveProperty("value", "");
			expect(openButton().disabled).toBe(true);
		},
		"Then the existing ticket is offered instead of another submission":
			async () => {
				const link = await screen.findByRole("link", {
					name: /Check the existing ticket/,
				});
				expect(link.getAttribute("href")).toBe(
					`/en-US/staff/support/${((await posted(calls)).body as { id: string }).id}`,
				);
				expect(openButton().disabled).toBe(true);
				expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
			},
		"Then the request to Ada contains only her original question": async () => {
			expect((await posted(calls)).body).toEqual({
				body: "They asked us to change it.",
				id: expect.any(String),
				internal: false,
				requester_email: ADA.email,
				subject: "Invoice address",
				workspace_id: WS.id,
			});
		},
		"Then the ticket is for Ada without any workspace change": async () => {
			expect((await posted(calls)).body).toMatchObject({
				internal: false,
				requester_email: ADA.email,
				workspace_id: null,
			});
			expect(
				calls.filter((c) => c.method !== "GET").map((c) => c.path),
			).toEqual(["/v2/admin/support/tickets"]);
		},
		"When Sam chooses Ada again": () => choose(ADA),
		"When Sam chooses Bob instead": () => choose(BOB),
		"When Sam opens the ticket": () => fireEvent.click(openButton()),
		"When Sam returns to the customer ticket": toggle,
		"When Sam submits an edited version under the same ticket ID": () => {
			write();
			fireEvent.click(openButton());
		},
		"When Sam switches to an internal ticket and writes a private explanation":
			() => {
				toggle();
				expect(screen.getByLabelText("Subject")).toHaveProperty("value", "");
				fireEvent.change(screen.getByLabelText("Subject"), {
					target: { value: "Private discussion" },
				});
				fireEvent.change(screen.getByLabelText("Message"), {
					target: { value: "Check the internal ledger." },
				});
			},
		"When Sam writes a question and opens the ticket": () => {
			write();
			fireEvent.click(openButton());
		},
	};
});
