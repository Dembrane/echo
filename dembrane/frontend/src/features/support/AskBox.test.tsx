// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useLocation } from "react-router";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { provideContactSupport } from "@/components/error/contactSupport";
import { BUILD_ID } from "@/lib/appVersion";
import { emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import { forgetShownError } from "@/lib/errors/recent";
import { setTrailUser, TRAIL_KEY } from "@/lib/trail";
import type { Compose } from "./origin";
import { type Call, fakeApi, png, renderAt, setupDom, ticket } from "./testing";

type Ws = {
	id: string;
	name: string;
	org_name: string;
	role: string;
	policies?: string[];
};
const ws = vi.hoisted(() => ({
	current: null as string | null,
	failed: false,
	list: [] as Ws[],
	loading: false,
	refetch: vi.fn(),
}));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({
		isError: ws.failed,
		isLoading: ws.loading,
		refetch: ws.refetch,
		workspaceId: ws.current,
		workspaces: ws.list,
	}),
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
// Whoever is signed in; their drafts are theirs alone.
const me = vi.hoisted(() => ({
	id: "0199a1bd-0000-7000-8000-00000000a001" as string | null,
	told: new Set<() => void>(),
}));
// Like the /v2/me query: who it is can arrive after the first draw.
const knowMe = (id: string | null) => {
	me.id = id;
	for (const tell of me.told) tell();
};
vi.mock("@/hooks/useV2Me", async (real) => {
	const { useSyncExternalStore } = await import("react");
	const listen = (tell: () => void) => {
		me.told.add(tell);
		return () => me.told.delete(tell);
	};
	return {
		...(await real<object>()),
		useV2Me: () => {
			const id = useSyncExternalStore(listen, () => me.id);
			return { data: id ? { directus_user_id: id } : undefined };
		},
	};
});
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
	ws.loading = false;
	ws.failed = false;
	ws.refetch.mockReset();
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
	sessionStorage.clear();
	emitAuthCacheBoundary();
	me.id = ANNA;
});

const ANNA = "0199a1bd-0000-7000-8000-00000000a001";
const BEN = "0199a1bd-0000-7000-8000-00000000b001";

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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

it("raises a ticket on the current workspace by default", async () => {
	ws.list = [A, B];
	ws.current = B.id;
	open("/en-US/w/ws-b/projects");
	expect(screen.getByRole("textbox", { name: "Workspace" })).toBeTruthy();
	expect(
		screen.queryByRole("radiogroup", { name: "Who can see it?" }),
	).toBeNull();
	const sent = await raise("Something seems wrong");
	expect(sent).toEqual({
		body: {
			about_path: null,
			about_picked: false,
			body: "It stops at 80%.",
			client: expect.objectContaining({ locale: "en-US" }),
			id: expect.stringMatching(UUID),
			kind: "request",
			// Off until the admin turns it on.
			offer_access: false,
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

const offerBox = () =>
	screen.queryByRole("switch", {
		name: "Let dembrane support into this workspace",
	}) as HTMLInputElement | null;

it("typing a subject drops down up to three similar tickets from it; picking one opens it", async () => {
	const own = [
		[11, "Export of the survey fails", "resolved"],
		[12, "Survey export stops", "waiting_on_dembrane"],
		[13, "Export button greyed out", "waiting_on_customer"],
		[14, "Export again", "waiting_on_dembrane"],
		[15, "Invite a colleague", "waiting_on_dembrane"],
	].map(([number, subject, status]) => ({
		id: `t-${number}`,
		number,
		status,
		subject,
	}));
	calls = fakeApi((c) =>
		c.path === "/v2/support/subjects" ? { tickets: own } : ticket(),
	);
	const at: string[] = [];
	function Where() {
		at.push(useLocation().pathname);
		return null;
	}
	renderAt(
		{ pathname: "/en-US/support" },
		<>
			<AskBox onSent={() => {}} />
			<Where />
		</>,
	);
	const field = screen.getByLabelText("Subject");
	fireEvent.focus(field);
	fireEvent.change(field, { target: { value: "Survey export fails" } });
	const options = await screen.findAllByRole("option");
	const list = screen.getByTestId("support-similar");
	expect(within(list).getByText("Similar tickets you've opened")).toBeTruthy();
	expect(options.every((o) => list.contains(o))).toBe(true);
	expect(options.map((o) => o.textContent?.replace(/\s+/g, " "))).toEqual([
		"#11 Export of the survey failsResolved",
		"#12 Survey export stopsWe are on it",
		"#14 Export againWe are on it",
	]);
	expect(
		within(options[0] as HTMLElement).getByTestId("support-resolved-check"),
	).toBeTruthy();
	fireEvent.click(options[1] as HTMLElement);
	await waitFor(() => expect(at.at(-1)).toBe("/en-US/support/t-12"));
	fireEvent.focus(field);
	fireEvent.change(field, { target: { value: "Seats" } });
	await waitFor(() =>
		expect(screen.queryByRole("option", { name: /Survey export/ })).toBeNull(),
	);
});

it("the box shows only with a workspace and starts off; an admin turns it on to send offer_access: true", async () => {
	open();
	expect(offerBox()).toBeNull();
	cleanup();
	ws.list = [A, B];
	ws.current = B.id;
	open();
	expect(offerBox()?.checked).toBe(false);
	expect(offerBox()?.disabled).toBe(false);
	fireEvent.click(offerBox() as HTMLInputElement);
	expect(offerBox()?.checked).toBe(true);
	// The words under the box turn it off and on too.
	const words = screen.getByText(/can join this workspace as an admin/);
	fireEvent.click(words);
	expect(offerBox()?.checked).toBe(false);
	fireEvent.click(words);
	expect(offerBox()?.checked).toBe(true);
	// A member's workspace is never on; back in Beta it stays as they left it.
	fireEvent.click(screen.getByRole("textbox", { name: "Workspace" }));
	fireEvent.click(screen.getByRole("option", { name: "Alpha (Org)" }));
	expect(offerBox()?.checked).toBe(false);
	fireEvent.click(screen.getByRole("textbox", { name: "Workspace" }));
	fireEvent.click(
		screen.getByRole("option", { hidden: true, name: "Beta (Org)" }),
	);
	expect(offerBox()?.checked).toBe(true);
	const sent = await raise("Something seems wrong");
	expect(sent?.body).toMatchObject({ offer_access: true, workspace_id: B.id });
});

it("an admin who leaves it off sends offer_access: false", async () => {
	ws.list = [B];
	ws.current = B.id;
	open();
	const sent = await raise("Something seems wrong");
	expect(sent?.body).toMatchObject({ offer_access: false, workspace_id: B.id });
});

it("a member sees it disabled, told to ask an admin; an admin can tick it", async () => {
	const ask = /Only a workspace admin can let us in/;
	ws.list = [A];
	ws.current = A.id;
	open();
	expect(offerBox()?.disabled).toBe(true);
	expect(screen.getByText(ask)).toBeTruthy();
	fireEvent.click(screen.getByText(/can join this workspace as an admin/));
	expect(offerBox()?.checked).toBe(false);
	const sent = await raise("A question");
	expect(sent?.body).toMatchObject({ offer_access: false, workspace_id: A.id });
	cleanup();
	ws.list = [B];
	ws.current = B.id;
	open();
	expect(offerBox()?.disabled).toBe(false);
	expect(screen.queryByText(ask)).toBeNull();
});

it("a custom role is offered the switch by its permission to manage settings", () => {
	ws.list = [{ ...A, policies: ["chat:use", "settings:manage"] }];
	ws.current = A.id;
	open();
	expect(offerBox()?.disabled).toBe(false);
	cleanup();
	ws.list = [{ ...A, policies: ["chat:use"] }];
	open();
	expect(offerBox()?.disabled).toBe(true);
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

it("waits for the workspaces: while they load, Send is busy and nothing goes out unplaced", () => {
	ws.loading = true;
	open();
	fireEvent.click(screen.getByRole("radio", { name: "A question" }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Upload stuck" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "It stops at 80%." },
	});
	const send = screen.getByTestId("support-ask-send");
	expect(send.hasAttribute("data-loading")).toBe(true);
	fireEvent.click(send);
	expect(calls.some(isRaise)).toBe(false);
});

it("when the workspaces fail to load, says so with Try again, and a send then goes without a workspace", async () => {
	ws.failed = true;
	open();
	const notice = screen.getByRole("alert");
	expect(notice.textContent).toContain(
		"We could not load your workspaces, so this ticket would go without one.",
	);
	fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
	expect(ws.refetch).toHaveBeenCalledTimes(1);
	const sent = await raise("A question");
	expect(sent?.body).toMatchObject({ workspace_id: null });
});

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
	calls = fakeApi((c) => {
		if (!failOnce || !isRaise(c)) return ticket();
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
	const client = (
		calls.filter(isRaise).at(-1)?.body as { client: Record<string, unknown> }
	).client;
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
	const sent = (await raise("Something seems wrong")) as Call & {
		body: Record<string, string>;
	};
	expect(sent).toEqual({
		body: {
			about_picked: "false",
			attachments: ["one.png", "pasted.png"],
			body: "It stops at 80%.",
			client: expect.any(String),
			id: expect.stringMatching(UUID),
			kind: "request",
			offer_access: "false",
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

it("starts on Something seems wrong", () => {
	open();
	expect(
		(
			screen.getByRole("radio", {
				name: "Something seems wrong",
			}) as HTMLInputElement
		).checked,
	).toBe(true);
});

it("Send marks each field still needed instead of sending; images are never needed", () => {
	open();
	const send = screen.getByRole("button", { name: "Send" });
	expect(send.hasAttribute("disabled")).toBe(false);
	expect(screen.queryByText("Add a subject")).toBeNull();
	fireEvent.click(send);
	// Each field says what it needs, where it is.
	// Each is announced, not only shown.
	expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(
		expect.arrayContaining(["Add a subject", "Add a few details"]),
	);
	// The field itself carries the error, not only the words under it.
	expect(screen.getByLabelText("Subject").getAttribute("aria-invalid")).toBe(
		"true",
	);
	fireEvent.click(screen.getByRole("radio", { name: "A question" }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Exports" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "   " },
	});
	// Filled in, each error goes on its own.
	expect(screen.queryByText("Add a subject")).toBeNull();
	fireEvent.click(send);
	expect(screen.getByText("Add a few details")).toBeTruthy();
	expect(calls.some((c) => c.method === "POST")).toBe(false);
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Where?" },
	});
	expect(screen.queryByText("Add a few details")).toBeNull();
});

it("What is it? is one labelled radio group: one Tab stop, arrow keys move the choice", () => {
	open();
	const group = screen.getByRole("radiogroup", { name: "What is it?" });
	const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
	expect(radios).toHaveLength(3);
	// Native radios sharing one name form one group the browser moves with arrows.
	expect(new Set(radios.map((r) => r.name)).size).toBe(1);
	expect(radios.every((r) => r.type === "radio")).toBe(true);
	expect(radios.map((r) => r.checked)).toEqual([true, false, false]);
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
				name: "Something seems wrong",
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

it("a failed send keeps the draft and offers Try again, never Contact support; the retry is the same draft", async () => {
	const stop = provideContactSupport(() => {});
	let failed = false;
	calls = fakeApi((c) => {
		if (failed || !isRaise(c)) return ticket();
		failed = true;
		return new Response(JSON.stringify({ detail: "boom" }), { status: 500 });
	});
	open();
	await raise("A question");
	const notice = await screen.findByRole("alert");
	expect(within(notice).queryByText("Contact support")).toBeNull();
	expect((screen.getByLabelText("Details") as HTMLTextAreaElement).value).toBe(
		"It stops at 80%.",
	);
	fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(sentTickets).toEqual([ticket()]));
	const [first, again] = calls.filter(isRaise).map((c) => c.body) as {
		id: string;
		subject: string;
	}[];
	expect(first?.id).toMatch(UUID);
	expect(again).toMatchObject({ id: first?.id, subject: "Upload stuck" });
	stop();
});

describe("a draft kept for this tab", () => {
	it("a half-written ticket comes back after leaving Support, and its retry keeps the draft's id", async () => {
		ws.list = [A, B];
		ws.current = A.id;
		let failed = false;
		calls = fakeApi((c) => {
			if (failed || !isRaise(c)) return ticket();
			failed = true;
			return new Response(JSON.stringify({ detail: "boom" }), {
				status: 500,
			});
		});
		const view = open();
		fireEvent.click(screen.getByRole("textbox", { name: "Workspace" }));
		fireEvent.click(screen.getByRole("option", { name: "Beta (Org)" }));
		await raise("A question");
		await screen.findByRole("alert");
		view.unmount();
		open();
		expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
			"Upload stuck",
		);
		expect(
			(screen.getByLabelText("Details") as HTMLTextAreaElement).value,
		).toBe("It stops at 80%.");
		expect(
			(screen.getByRole("radio", { name: "A question" }) as HTMLInputElement)
				.checked,
		).toBe(true);
		expect(
			(screen.getByRole("textbox", { name: "Workspace" }) as HTMLInputElement)
				.value,
		).toBe("Beta (Org)");
		fireEvent.click(screen.getByRole("button", { name: "Send" }));
		await waitFor(() => expect(sentTickets).toEqual([ticket()]));
		const [first, again] = calls.filter(isRaise).map((c) => c.body) as {
			id: string;
		}[];
		expect(again).toMatchObject({
			id: first?.id,
			subject: "Upload stuck",
			workspace_id: B.id,
		});
		cleanup();
		open();
		expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
			"",
		);
	});

	it("still writes and sends when the browser keeps nothing", async () => {
		const keep = vi
			.spyOn(Storage.prototype, "setItem")
			.mockImplementation(() => {
				throw new DOMException("full", "QuotaExceededError");
			});
		open();
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({
			body: "It stops at 80%.",
			subject: "Upload stuck",
		});
		keep.mockRestore();
	});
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

// What the ⓘ by Send says goes with the ticket, line by line, as hovering it shows.
const sentAlong = () => {
	fireEvent.mouseEnter(screen.getByRole("button", { name: "What we send" }));
	return Array.from(
		screen.getByTestId("support-sent-along").querySelectorAll("li"),
	).map((li) => li.textContent);
};

// The About field shows this, once the places are named.
const aboutIs = (label: string) =>
	waitFor(() =>
		expect(
			(screen.getByRole("textbox", { name: "About" }) as HTMLInputElement)
				.value,
		).toBe(label),
	);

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
		await aboutIs("Conversation Wijkavond Noord");
		expect(placesAsked()).toEqual([
			{ paths: [`${P}/home`, TALK, "/settings/account"] },
		]);
		fireEvent.click(screen.getByRole("textbox", { name: "About" }));
		expect(
			(await screen.findAllByRole("option")).map((m) => m.textContent),
		).toEqual([
			"Conversation Wijkavond Noord",
			"Project Council survey",
			"Nothing specific",
		]);
		fireEvent.click(
			screen.getByRole("option", { name: "Project Council survey" }),
		);
		await aboutIs("Project Council survey");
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

	it("Nothing specific sends no About", async () => {
		visited([TALK]);
		calls = namesPlaces([CONVERSATION]);
		open();
		await aboutIs("Conversation Wijkavond Noord");
		fireEvent.click(screen.getByRole("textbox", { name: "About" }));
		fireEvent.click(
			await screen.findByRole("option", { name: "Nothing specific" }),
		);
		await aboutIs("Nothing specific");
		expect(sentAlong().join(" ")).not.toContain("Wijkavond");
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
		// Nothing worth naming: no ⓘ at all.
		expect(screen.queryByRole("button", { name: "What we send" })).toBeNull();
		cleanup();
		visited([TALK], [{ at: NOW - 60_000, code: "boom", path: TALK }]);
		calls = namesPlaces([CONVERSATION]);
		open();
		await aboutIs("Conversation Wijkavond Noord");
		expect(sentAlong()).toEqual([
			"Conversation Wijkavond Noord",
			"the pages you visited in the last 30 minutes",
			"the last error you saw",
		]);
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
		expect(screen.queryByRole("button", { name: "What we send" })).toBeNull();
		act(() => setTrailUser("u1"));
		await aboutIs("Conversation Wijkavond Noord");
		expect(sentAlong()).toEqual([
			"Conversation Wijkavond Noord",
			"the pages you visited in the last 30 minutes",
		]);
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
		await aboutIs("Project Council survey");
		calls = namesPlaces([PROJECT, CONVERSATION]);
		window.dispatchEvent(new StorageEvent("storage", { key: TRAIL_KEY }));
		await waitFor(() =>
			expect(screen.getByTestId("support-about")).toBeTruthy(),
		);
		expect(placesAsked()).toEqual([]);
		visited([`${P}/home`, TALK]);
		window.dispatchEvent(new StorageEvent("storage", { key: TRAIL_KEY }));
		await aboutIs("Conversation Wijkavond Noord");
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

	it("keeps the About choice with the draft, Nothing specific included", async () => {
		visited([`${P}/home`, TALK]);
		calls = namesPlaces([PROJECT, CONVERSATION]);
		let view = open();
		const pick = async (name: string) => {
			fireEvent.click(screen.getByRole("textbox", { name: "About" }));
			fireEvent.click(await screen.findByRole("option", { name }));
		};
		await aboutIs("Conversation Wijkavond Noord");
		await pick("Project Council survey");
		await aboutIs("Project Council survey");
		view.unmount();
		view = open();
		await aboutIs("Project Council survey");
		await pick("Nothing specific");
		view.unmount();
		open();
		await waitFor(() => expect(placesAsked().length).toBeGreaterThan(0));
		await aboutIs("Nothing specific");
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({ about_path: null });
	});
});

it("a ticket that lands after leaving Support is gone on coming back, and the next one has a new id", async () => {
	let land: (t: unknown) => void = () => {};
	calls = fakeApi((c) =>
		isRaise(c)
			? new Promise((r) => {
					land = r;
				})
			: ticket(),
	);
	const first = calls;
	const view = open();
	await raise("A question");
	view.unmount();
	await act(async () => {
		land(ticket());
		await new Promise((r) => setTimeout(r, 20));
	});
	calls = fakeApi(() => ticket());
	open();
	expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("");
	expect((screen.getByLabelText("Details") as HTMLTextAreaElement).value).toBe(
		"",
	);
	const next = await raise("A question");
	expect((next?.body as { id: string }).id).not.toBe(
		(first.find(isRaise)?.body as { id: string }).id,
	);
});

it("moves focus to the first missing field, in the order they are read", () => {
	open();
	const send = screen.getByRole("button", { name: "Send" });
	fireEvent.click(send);
	expect(document.activeElement).toBe(screen.getByLabelText("Subject"));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Exports" },
	});
	fireEvent.click(send);
	expect(document.activeElement).toBe(screen.getByLabelText("Details"));
});

it("an image dropped beside the drop area never opens in place of the page", () => {
	const view = open();
	const dropped = (type: string, carries = "Files") => {
		const e = new Event(type, { bubbles: true, cancelable: true });
		Object.defineProperty(e, "dataTransfer", {
			value: { dropEffect: "copy", types: [carries] },
		});
		document.body.dispatchEvent(e);
		return e.defaultPrevented;
	};
	expect(dropped("dragover")).toBe(true);
	expect(dropped("drop")).toBe(true);
	// Dragged text still drops into a field as the browser does it.
	expect(dropped("drop", "text/plain")).toBe(false);
	view.unmount();
	expect(dropped("drop")).toBe(false);
});

describe("a draft and the person writing it", () => {
	const subject = () =>
		(screen.getByLabelText("Subject") as HTMLInputElement).value;

	it("comes back when the same person signs in again without having signed out", () => {
		const view = open();
		fireEvent.change(screen.getByLabelText("Subject"), {
			target: { value: "Exports fail" },
		});
		fireEvent.paste(screen.getByLabelText("Details"), {
			clipboardData: { files: [png("shot.png")] },
		});
		view.unmount();
		emitAuthCacheBoundary({ signedIn: ANNA });
		open();
		expect(subject()).toBe("Exports fail");
		expect(
			screen.getByRole("button", { name: "Remove shot.png" }),
		).toBeTruthy();
	});

	it("on a fresh load, comes back once the signed-in person is known", () => {
		const view = open();
		fireEvent.change(screen.getByLabelText("Subject"), {
			target: { value: "Exports fail" },
		});
		view.unmount();
		me.id = null;
		open();
		expect(subject()).toBe("");
		act(() => knowMe(ANNA));
		expect(subject()).toBe("Exports fail");
	});

	it("takes no typing until the signed-in person is known, so a kept draft is never written over", () => {
		const view = open();
		fireEvent.change(screen.getByLabelText("Subject"), {
			target: { value: "Exports fail" },
		});
		view.unmount();
		me.id = null;
		open();
		const fields = ["Subject", "Details"].map(
			(l) => screen.getByLabelText(l) as HTMLInputElement,
		);
		for (const f of fields) expect(f.matches(":disabled")).toBe(true);
		act(() => knowMe(ANNA));
		for (const f of fields) expect(f.matches(":disabled")).toBe(false);
		expect(subject()).toBe("Exports fail");
	});

	it("is never shown to someone else who signs in on the same tab", () => {
		const view = open();
		fireEvent.change(screen.getByLabelText("Subject"), {
			target: { value: "Anna's question" },
		});
		view.unmount();
		me.id = BEN;
		open();
		expect(subject()).toBe("");
		cleanup();
		emitAuthCacheBoundary({ signedIn: BEN });
		me.id = ANNA;
		open();
		expect(subject()).toBe("");
	});

	it("keeps words typed while the ticket is on its way, under a new id", async () => {
		let land: (t: unknown) => void = () => {};
		calls = fakeApi((c) =>
			isRaise(c)
				? new Promise((r) => {
						land = r;
					})
				: ticket(),
		);
		const view = open();
		await raise("A question");
		fireEvent.change(screen.getByLabelText("Details"), {
			target: { value: "It stops at 80%. Only on Chrome." },
		});
		await act(async () => {
			land(ticket());
			await new Promise((r) => setTimeout(r, 20));
		});
		expect(sentTickets).toEqual([ticket()]);
		view.unmount();
		calls = fakeApi(() => ticket());
		open();
		expect(subject()).toBe("Upload stuck");
		expect(
			(screen.getByLabelText("Details") as HTMLTextAreaElement).value,
		).toBe("It stops at 80%. Only on Chrome.");
		fireEvent.click(screen.getByRole("button", { name: "Send" }));
		await waitFor(() => expect(calls.some(isRaise)).toBe(true));
		expect((calls.find(isRaise)?.body as { id: string }).id).toMatch(UUID);
	});

	it("an image added stays when leaving Support, and goes once the ticket is sent", async () => {
		const view = open();
		fireEvent.paste(screen.getByLabelText("Details"), {
			clipboardData: { files: [png("shot.png")] },
		});
		view.unmount();
		open();
		expect(
			screen.getByRole("button", { name: "Remove shot.png" }),
		).toBeTruthy();
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({ attachments: ["shot.png"] });
		await waitFor(() => expect(sentTickets).toHaveLength(1));
		cleanup();
		open();
		expect(
			screen.queryByRole("button", { name: "Remove shot.png" }),
		).toBeNull();
	});
});

describe("What we send names the page the ticket came from", () => {
	beforeEach(() => {
		vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
		vi.setSystemTime(NOW);
		setTrailUser("u1");
		forgetShownError();
	});
	afterEach(() => vi.useRealTimers());

	it("by name when it is something the person can open", async () => {
		visited([TALK]);
		calls = namesPlaces([CONVERSATION]);
		open(`/en-US${TALK}`);
		await aboutIs("Conversation Wijkavond Noord");
		expect(sentAlong()).toEqual([
			"Conversation Wijkavond Noord",
			"the page you came from (Conversation Wijkavond Noord)",
			"the pages you visited in the last 30 minutes",
		]);
		const sent = await raise("A question");
		expect(sent?.body).toMatchObject({
			page_url: `${window.location.origin}/en-US${TALK}`,
		});
	});

	it("not as its address otherwise, so an unnamed page alone shows no ⓘ", () => {
		open("/en-US/settings/account");
		expect(screen.queryByRole("button", { name: "What we send" })).toBeNull();
	});

	it("the ⓘ sits at the far left of the buttons and lists what goes along on hover and on focus", async () => {
		visited([TALK]);
		calls = namesPlaces([CONVERSATION]);
		open(`/en-US${TALK}`);
		await aboutIs("Conversation Wijkavond Noord");
		const info = screen.getByRole("button", { name: "What we send" });
		expect(info.parentElement?.firstElementChild).toBe(info);
		expect(screen.queryByTestId("support-sent-along")).toBeNull();
		fireEvent.mouseEnter(info);
		expect(screen.getByTestId("support-sent-along").textContent).toContain(
			"the page you came from (Conversation Wijkavond Noord)",
		);
		expect(screen.getByTestId("support-sent-along").textContent).not.toContain(
			"your browser",
		);
		fireEvent.mouseLeave(info);
		await waitFor(() =>
			expect(screen.queryByTestId("support-sent-along")).toBeNull(),
		);
		fireEvent.keyDown(document.body, { key: "Tab" });
		act(() => info.focus());
		expect(screen.getByTestId("support-sent-along")).toBeTruthy();
	});

	it("on a phone a tap shows the list inline under Send, so nothing floats off the screen", async () => {
		vi.stubGlobal("matchMedia", (media: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			matches: media.includes("max-width"),
			media,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
		try {
			visited([TALK]);
			calls = namesPlaces([CONVERSATION]);
			open(`/en-US${TALK}`);
			await aboutIs("Conversation Wijkavond Noord");
			const info = screen.getByRole("button", { name: "What we send" });
			expect(screen.queryByTestId("support-sent-along")).toBeNull();
			fireEvent.click(info);
			const list = screen.getByTestId("support-sent-along");
			expect(info.getAttribute("aria-expanded")).toBe("true");
			expect(list.closest('[role="tooltip"]')).toBeNull();
			expect(
				screen.getByTestId("support-ask-send").compareDocumentPosition(list) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
			expect(list.textContent).toContain(
				"the page you came from (Conversation Wijkavond Noord)",
			);
			fireEvent.click(info);
			expect(screen.queryByTestId("support-sent-along")).toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
