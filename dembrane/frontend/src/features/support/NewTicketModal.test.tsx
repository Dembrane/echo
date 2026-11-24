// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { BUILD_ID } from "@/lib/appVersion";
import { type Call, fakeApi, renderAt, setupDom, ticket } from "./testing";

type Ws = { id: string; name: string; org_name: string; role: string };
const ws = vi.hoisted(() => ({
	current: null as string | null,
	list: [] as Ws[],
}));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({ workspaceId: ws.current, workspaces: ws.list }),
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));

const { NewTicketModal } = await import("./NewTicketModal");

const A = { id: "ws-a", name: "Alpha", org_name: "Org", role: "member" };
const B = { id: "ws-b", name: "Beta", org_name: "Org", role: "admin" };

let calls: Call[];
beforeAll(setupDom);
beforeEach(() => {
	ws.current = null;
	ws.list = [];
	calls = fakeApi(() => ticket());
	Object.defineProperty(document, "referrer", {
		configurable: true,
		value: "",
	});
});
afterEach(cleanup);

const open = (from?: string) =>
	renderAt(
		{ pathname: "/en-US/support", state: from ? { from } : null },
		<NewTicketModal opened onClose={() => {}} />,
	);

async function raise(topic: string) {
	fireEvent.click(screen.getByRole("radio", { name: topic }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Upload stuck" },
	});
	fireEvent.change(screen.getByLabelText("Tell us more"), {
		target: { value: "It stops at 80%." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.some((c) => c.method === "POST")).toBe(true),
	);
	return calls.find((c) => c.method === "POST");
}

it("raises a ticket on the current workspace by default and says who sees it", async () => {
	ws.list = [A, B];
	ws.current = B.id;
	open("/en-US/w/ws-b/projects");
	expect(screen.getByRole("textbox", { name: "Where?" })).toBeTruthy();
	expect(
		screen.getByText("You, your admins and dembrane can see this ticket."),
	).toBeTruthy();
	expect(
		screen.queryByRole("radiogroup", { name: "Who can see it?" }),
	).toBeNull();
	const sent = await raise("Something's wrong");
	expect(sent).toEqual({
		body: {
			body: "It stops at 80%.",
			client: expect.objectContaining({ locale: "en-US" }),
			kind: "request",
			page_url: `${window.location.origin}/en-US/w/ws-b/projects`,
			subject: "Upload stuck",
			suggested_category: "problem",
			workspace_id: B.id,
		},
		method: "POST",
		path: "/v2/support/tickets",
	});
});

it("names each place by workspace and org, since most workspaces are called Default", async () => {
	const acme = { ...A, name: "Default", org_name: "Acme" };
	const globex = { ...B, name: "Default", org_name: "Globex" };
	ws.list = [acme, globex];
	ws.current = globex.id;
	open();
	const where = screen.getByRole("textbox", { name: "Where?" });
	expect((where as HTMLInputElement).value).toBe("Default (Globex)");
	fireEvent.click(where);
	fireEvent.click(screen.getByRole("option", { name: "Default (Acme)" }));
	const sent = await raise("An idea");
	expect(sent?.body).toMatchObject({
		kind: "feedback",
		suggested_category: "idea",
		workspace_id: acme.id,
	});
});

it("raises an unplaced ticket without asking where for someone with no workspaces", async () => {
	open();
	expect(screen.queryByRole("textbox", { name: "Where?" })).toBeNull();
	const sent = await raise("A question");
	expect(sent?.body).toMatchObject({
		kind: "request",
		suggested_category: "question",
		workspace_id: null,
	});
});

it.each(["observer", "billing"])(
	"raises unplaced for someone who is only %s, never offering that workspace",
	async (role) => {
		ws.list = [{ ...A, role }];
		ws.current = A.id;
		open();
		expect(screen.queryByRole("textbox", { name: "Where?" })).toBeNull();
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({ workspace_id: null });
	},
);

it("preselects a workspace they can raise in when the current one is not", async () => {
	ws.list = [{ ...B, role: "billing" }, A];
	ws.current = B.id;
	open();
	const sent = await raise("A question");
	expect(sent?.body).toMatchObject({ workspace_id: A.id });
});

it("names the referring dashboard page without its query string", async () => {
	Object.defineProperty(document, "referrer", {
		configurable: true,
		value: `${window.location.origin}/en-US/w/ws-a/projects/p1/overview?token=secret#top`,
	});
	open();
	const sent = await raise("A question");
	expect(sent?.body).toMatchObject({
		page_url: `${window.location.origin}/en-US/w/ws-a/projects/p1/overview`,
	});
});

it("never sends a page outside the dashboard", async () => {
	Object.defineProperty(document, "referrer", {
		configurable: true,
		value: "https://mail.example.com/inbox?message=1",
	});
	open();
	const sent = await raise("A question");
	expect(sent?.body).toMatchObject({ page_url: null });
});

it("sends the browser, release, language, window size and the last error the person saw", async () => {
	Object.defineProperty(window.navigator, "userAgent", {
		configurable: true,
		value:
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
	});
	Object.assign(window, { innerHeight: 900, innerWidth: 1366 });
	let failOnce = true;
	calls = fakeApi(() => {
		if (!failOnce) return ticket();
		failOnce = false;
		return new Response(
			JSON.stringify({ action: "retry", code: "support.unavailable" }),
			{ status: 503 },
		);
	});
	open();
	await raise("A question");
	await screen.findByRole("alert");
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(2),
	);
	const client = (calls.at(-1)?.body as { client: Record<string, unknown> })
		.client;
	expect(client).toEqual({
		browser: "Chrome 131 on Windows",
		last_error: { at: expect.any(String), code: "support.unavailable" },
		locale: "en-US",
		release: BUILD_ID,
		viewport: "1366x900",
	});
});
