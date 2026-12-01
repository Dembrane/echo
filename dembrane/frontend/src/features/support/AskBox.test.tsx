// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { BUILD_ID } from "@/lib/appVersion";
import { forgetShownError } from "@/lib/errors/recent";
import { setTrailUser, TRAIL_KEY } from "@/lib/trail";
import type { Compose } from "./origin";
import { type Call, fakeApi, png, renderAt, setupDom, ticket } from "./testing";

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
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@/components/common/Toaster", () => ({
	toast: { error: toastError },
}));

const { AskBox } = await import("./AskBox");

const A = { id: "ws-a", name: "Alpha", org_name: "Org", role: "member" };
const B = { id: "ws-b", name: "Beta", org_name: "Org", role: "admin" };

let calls: Call[];
beforeAll(setupDom);
beforeEach(() => {
	ws.current = null;
	ws.list = [];
	toastError.mockReset();
	sentTickets.length = 0;
	calls = fakeApi(() => ticket());
	Object.defineProperty(document, "referrer", {
		configurable: true,
		value: "",
	});
});
afterEach(() => {
	cleanup();
	setTrailUser(null);
	localStorage.clear();
});

const sentTickets: unknown[] = [];
const open = (from?: string, draft: Compose | null = null) =>
	renderAt(
		{ pathname: "/en-US/support", state: from ? { from } : null },
		<AskBox draft={draft} onSent={(x) => sentTickets.push(x)} />,
	);

async function raise(topic: string) {
	fireEvent.click(screen.getByRole("radio", { name: topic }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Upload stuck" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "It stops at 80%." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() => expect(calls.some(isRaise)).toBe(true));
	return calls.find(isRaise);
}
const isRaise = (c: Call) =>
	c.method === "POST" && c.path === "/v2/support/tickets";

it("raises a ticket on the current workspace by default and says who sees it", async () => {
	ws.list = [A, B];
	ws.current = B.id;
	open("/en-US/w/ws-b/projects");
	expect(screen.getByRole("textbox", { name: "Workspace" })).toBeTruthy();
	expect(
		screen.getByText("You, your admins and dembrane can see this ticket."),
	).toBeTruthy();
	expect(
		screen.queryByRole("radiogroup", { name: "Who can see it?" }),
	).toBeNull();
	const sent = await raise("Something's wrong");
	expect(sent).toEqual({
		body: {
			about_path: null,
			about_picked: false,
			body: "It stops at 80%.",
			client: expect.objectContaining({ locale: "en-US" }),
			kind: "request",
			page_url: `${window.location.origin}/en-US/w/ws-b/projects`,
			subject: "Upload stuck",
			suggested_category: "problem",
			trail: null,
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
	const where = screen.getByRole("textbox", { name: "Workspace" });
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
	expect(screen.queryByRole("textbox", { name: "Workspace" })).toBeNull();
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
		expect(screen.queryByRole("textbox", { name: "Workspace" })).toBeNull();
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
	await waitFor(() => expect(calls.filter(isRaise)).toHaveLength(2));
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

const pick = (...files: File[]) =>
	fireEvent.change(
		document.querySelector('input[type="file"]') as HTMLInputElement,
		{ target: { files } },
	);

it("the whole image area is one button, and images dropped on it are attached", () => {
	open();
	const area = screen.getByTestId("image-drop-area");
	expect(area.tagName).toBe("BUTTON");
	expect(area.textContent).toContain("Add images");
	fireEvent.dragOver(area, { dataTransfer: { files: [] } });
	expect(area.hasAttribute("data-over")).toBe(true);
	fireEvent.drop(area, { dataTransfer: { files: [png("dropped.png")] } });
	expect(area.hasAttribute("data-over")).toBe(false);
	expect(screen.getByRole("img").getAttribute("alt")).toBe("dropped.png");
});

it("attaches images by button and by paste, drops a removed one, and sends them with the ticket", async () => {
	open();
	pick(png("one.png"), png("two.png"));
	fireEvent.paste(screen.getByLabelText("Details"), {
		clipboardData: { files: [png("pasted.png")] },
	});
	expect(screen.getAllByRole("img").map((i) => i.getAttribute("alt"))).toEqual([
		"one.png",
		"two.png",
		"pasted.png",
	]);
	fireEvent.click(screen.getByRole("button", { name: "Remove two.png" }));
	const sent = (await raise("Something's wrong")) as Call & {
		body: Record<string, string>;
	};
	expect(sent).toEqual({
		body: {
			about_picked: "false",
			attachments: ["one.png", "pasted.png"],
			body: "It stops at 80%.",
			client: expect.any(String),
			kind: "request",
			subject: "Upload stuck",
			suggested_category: "problem",
		},
		method: "POST",
		path: "/v2/support/tickets",
	});
	expect(JSON.parse(sent.body.client)).toMatchObject({ locale: "en-US" });
});

it("refuses what the API would refuse, with the Give feedback messages", async () => {
	open();
	pick(new File(["x"], "notes.txt", { type: "text/plain" }));
	expect(toastError).toHaveBeenLastCalledWith("Only images can be attached");
	const big = png("big.png");
	Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
	pick(big);
	expect(toastError).toHaveBeenLastCalledWith("Images must be under 10MB");
	pick(...["1", "2", "3", "4", "5"].map((n) => png(`${n}.png`)));
	expect(toastError).toHaveBeenLastCalledWith("Up to 4 images");
	expect(screen.getAllByRole("img")).toHaveLength(4);
});

it("sends the browser context, never a session replay link (replay is off)", async () => {
	open();
	const client = ((await raise("A question"))?.body as { client: object })
		.client;
	expect(client).toHaveProperty("locale", "en-US");
	expect(client).not.toHaveProperty("replay_url");
});

it("Send names what is still missing instead of sending; images are never needed", () => {
	open();
	const send = screen.getByRole("button", { name: "Send" });
	expect(send.hasAttribute("disabled")).toBe(false);
	expect(screen.queryByTestId("support-ask-missing")).toBeNull();
	fireEvent.click(send);
	expect(screen.getByTestId("support-ask-missing").textContent).toMatch(
		/^To send, add a subject, a few details,? and what it is\.$/,
	);
	fireEvent.click(screen.getByRole("radio", { name: "A question" }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Exports" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "   " },
	});
	fireEvent.click(send);
	expect(screen.getByTestId("support-ask-missing").textContent).toBe(
		"To send, add a few details.",
	);
	expect(calls.some((c) => c.method === "POST")).toBe(false);
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Where?" },
	});
	expect(screen.queryByTestId("support-ask-missing")).toBeNull();
});

it("What is it? is one labelled radio group: one Tab stop, arrow keys move the choice", () => {
	open();
	const group = screen.getByRole("radiogroup", { name: "What is it?" });
	const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
	expect(radios).toHaveLength(3);
	// Native radios sharing one name form one group the browser moves with arrows.
	expect(new Set(radios.map((r) => r.name)).size).toBe(1);
	expect(radios.every((r) => r.type === "radio" && !r.checked)).toBe(true);
	fireEvent.click(screen.getByRole("radio", { name: "An idea" }));
	expect(radios.map((r) => r.checked)).toEqual([false, false, true]);
	expect(screen.getByLabelText("Subject")).toBeTruthy();
	expect(screen.getByLabelText("Details")).toBeTruthy();
});

it("offers the three topics as one group and hands the sent ticket back", async () => {
	open();
	expect(
		screen.getAllByRole("radio").map((r) => r.getAttribute("value")),
	).toEqual(["problem", "question", "idea"]);
	await raise("A question");
	await waitFor(() => expect(sentTickets).toEqual([ticket()]));
});

it("a draft from an error fills subject and topic, then focuses the details", async () => {
	open(undefined, { subject: "Problem: Boom.", topic: "problem" });
	expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
		"Problem: Boom.",
	);
	expect(
		(
			screen.getByRole("radio", {
				name: "Something's wrong",
			}) as HTMLInputElement
		).checked,
	).toBe(true);
	await waitFor(() =>
		expect(document.activeElement).toBe(screen.getByLabelText("Details")),
	);
});

it("shows the API's refusal, such as too many tickets, and keeps what was written", async () => {
	calls = fakeApi(
		() =>
			new Response(
				JSON.stringify({ action: "retry", code: "rate_limit.exceeded" }),
				{
					status: 429,
				},
			),
	);
	open();
	await raise("A question");
	await screen.findByRole("alert");
	expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
		"Upload stuck",
	);
	expect(sentTickets).toEqual([]);
});

const NOW = Date.parse("2026-11-24T10:30:00.000Z");
const P = "/w/ws-a/projects/p1";
const TALK = `${P}/conversations/c1`;
const place = (path: string, kind: string, id: string, name: string) => ({
	crumbs: [],
	id,
	kind,
	name,
	path,
});
const PROJECT = place(`${P}/home`, "project", "p1", "Council survey");
const CONVERSATION = place(TALK, "conversation", "c1", "Wijkavond Noord");
const visited = (paths: string[], errors: object[] = []) =>
	localStorage.setItem(
		TRAIL_KEY,
		JSON.stringify({
			errors,
			pages: paths.map((path, i) => ({ at: NOW - (10 - i) * 60_000, path })),
			user: "u1",
		}),
	);
const namesPlaces = (places: object[]) =>
	fakeApi((c) => (c.path === "/v2/support/places" ? { places } : ticket()));
const placesAsked = () =>
	calls.filter((c) => c.path === "/v2/support/places").map((c) => c.body);

describe("About and Sent along", () => {
	beforeEach(() => {
		vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
		vi.setSystemTime(NOW);
		setTrailUser("u1");
		forgetShownError();
	});
	afterEach(() => vi.useRealTimers());

	it("prefills About with the newest thing visited, offers the others, and sends the choice with the trail", async () => {
		visited([`${P}/home`, TALK, "/settings/account"]);
		calls = namesPlaces([PROJECT, CONVERSATION]);
		open();
		const chip = await screen.findByRole("button", {
			name: "About: Conversation Wijkavond Noord",
		});
		expect(placesAsked()).toEqual([
			{ paths: [`${P}/home`, TALK, "/settings/account"] },
		]);
		fireEvent.click(chip);
		expect(
			(await screen.findAllByRole("menuitem")).map((m) => m.textContent),
		).toEqual([
			"Conversation Wijkavond Noord",
			"Project Council survey",
			"Nothing specific",
		]);
		fireEvent.click(
			screen.getByRole("menuitem", { name: "Project Council survey" }),
		);
		await screen.findByRole("button", {
			name: "About: Project Council survey",
		});
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({
			about_path: `${P}/home`,
			about_picked: true,
			trail: {
				errors: [],
				pages: [
					{ at: "2026-11-24T10:20:00.000Z", path: `${P}/home` },
					{ at: "2026-11-24T10:21:00.000Z", path: TALK },
					{ at: "2026-11-24T10:22:00.000Z", path: "/settings/account" },
				],
			},
		});
	});

	it("the x and Nothing specific send no About", async () => {
		visited([TALK]);
		calls = namesPlaces([CONVERSATION]);
		open();
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Remove Conversation Wijkavond Noord",
			}),
		);
		expect(
			screen.getByRole("button", { name: "About: Nothing specific" }),
		).toBeTruthy();
		expect(screen.getByTestId("support-sent-along").textContent).not.toContain(
			"Wijkavond",
		);
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({ about_path: null });
	});

	it("shows no About when nothing visited can be named, and still sends the trail", async () => {
		visited(["/settings/account"]);
		calls = namesPlaces([]);
		open();
		await waitFor(() => expect(placesAsked()).toHaveLength(1));
		expect(screen.queryByTestId("support-about")).toBeNull();
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({
			about_path: null,
			trail: { pages: [{ path: "/settings/account" }] },
		});
	});

	it("names what is sent along, only the parts that are there", async () => {
		open();
		expect(screen.getByTestId("support-sent-along").textContent).toBe(
			"Sent along: your browser",
		);
		cleanup();
		visited([TALK], [{ at: NOW - 60_000, code: "boom", path: TALK }]);
		calls = namesPlaces([CONVERSATION]);
		open();
		await screen.findByRole("button", {
			name: "About: Conversation Wijkavond Noord",
		});
		expect(screen.getByTestId("support-sent-along").textContent).toBe(
			"Sent along: Conversation Wijkavond Noord, the pages you visited in the last 30 minutes, your browser, and the last error you saw",
		);
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({
			about_path: TALK,
			about_picked: false,
		});
	});

	it("on a fresh load, shows About and the full Sent along once the person is known, and sends that trail", async () => {
		setTrailUser(null);
		visited([TALK]);
		calls = namesPlaces([CONVERSATION]);
		open();
		expect(screen.getByTestId("support-sent-along").textContent).toBe(
			"Sent along: your browser",
		);
		act(() => setTrailUser("u1"));
		await screen.findByRole("button", {
			name: "About: Conversation Wijkavond Noord",
		});
		expect(screen.getByTestId("support-sent-along").textContent).toBe(
			"Sent along: Conversation Wijkavond Noord, the pages you visited in the last 30 minutes, and your browser",
		);
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({
			about_path: TALK,
			trail: { pages: [{ path: TALK }] },
		});
	});

	it("picks up a page another tab visits, asking for names once per set of paths", async () => {
		visited([`${P}/home`]);
		calls = namesPlaces([PROJECT]);
		open();
		await screen.findByRole("button", {
			name: "About: Project Council survey",
		});
		calls = namesPlaces([PROJECT, CONVERSATION]);
		window.dispatchEvent(new StorageEvent("storage", { key: TRAIL_KEY }));
		await waitFor(() =>
			expect(screen.getByTestId("support-about")).toBeTruthy(),
		);
		expect(placesAsked()).toEqual([]);
		visited([`${P}/home`, TALK]);
		window.dispatchEvent(new StorageEvent("storage", { key: TRAIL_KEY }));
		await screen.findByRole("button", {
			name: "About: Conversation Wijkavond Noord",
		});
		expect(placesAsked()).toEqual([{ paths: [`${P}/home`, TALK] }]);
	});

	it("stops listening to other tabs once closed", () => {
		const add = vi.spyOn(window, "addEventListener");
		const remove = vi.spyOn(window, "removeEventListener");
		const view = open();
		const added = add.mock.calls
			.filter(([type]) => type === "storage")
			.map(([, handler]) => handler);
		expect(added.length).toBeGreaterThan(0);
		view.unmount();
		const removed = remove.mock.calls
			.filter(([type]) => type === "storage")
			.map(([, handler]) => handler);
		for (const handler of added) expect(removed).toContain(handler);
		add.mockRestore();
		remove.mockRestore();
	});

	it("sends no trail and no About when storage is blocked", async () => {
		visited([TALK]);
		const blocked = vi
			.spyOn(Storage.prototype, "getItem")
			.mockImplementation(() => {
				throw new DOMException("blocked", "SecurityError");
			});
		open();
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({ about_path: null, trail: null });
		expect(placesAsked()).toEqual([]);
		blocked.mockRestore();
	});
});
