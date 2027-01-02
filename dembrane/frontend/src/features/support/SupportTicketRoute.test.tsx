// @vitest-environment jsdom
import {
	focusManager,
	onlineManager,
	type QueryClient,
	useQueryClient,
} from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideContactSupport } from "@/components/error/contactSupport";
import { API_BASE_URL } from "@/config";
import { DRAFTS_KEY } from "@/lib/drafts";
import type { CustomerTicket } from "./api";
import type { SupportState } from "./origin";
import {
	type Call,
	fakeApi,
	message,
	png,
	REQUESTER_ID,
	renderAt,
	setupDom,
	ticket,
} from "./testing";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));
vi.mock("@/hooks/useV2Me", async (real) => ({
	...(await real<object>()),
	useV2Me: () => ({ data: { directus_user_id: REQUESTER_ID } }),
}));

const { SupportTicketRoute } = await import("./SupportTicketRoute");
const { useUnreadReplies } = await import("./api");

// The sidebar badge's query, live as it is in the app; hands the test the query client.
let client: QueryClient | undefined;
const Badge = () => {
	useUnreadReplies();
	client = useQueryClient();
	return null;
};

beforeAll(setupDom);
afterEach(() => {
	cleanup();
	sessionStorage.clear();
});

const fails = (status: number, body: object) =>
	new Response(JSON.stringify(body), { status });

function show(
	t: CustomerTicket,
	answer: (c: Call) => unknown = () => t,
	state?: SupportState,
) {
	const calls = fakeApi(answer);
	renderAt(
		{ pathname: `/en-US/support/${t.id}`, state },
		<Routes>
			<Route
				path="/:language/support/:ticketId"
				element={<SupportTicketRoute />}
			/>
		</Routes>,
	);
	return calls;
}

const thread = async () =>
	within(await screen.findByRole("list", { name: "Messages" })).getAllByRole(
		"listitem",
	);

it("shows only the messages the API sent, each named for the reader", async () => {
	show(
		ticket({
			messages: [
				message({ body: "The upload stops at 80%.", id: "m1", mine: true }),
				message({
					body: "We are looking into it.",
					from: "dembrane",
					id: "m2",
					mine: false,
				}),
				message({
					author_name: "Ada Lovelace",
					body: "Same here.",
					id: "m3",
					mine: false,
				}),
				message({ body: "Me too.", id: "m4", mine: false }),
			],
		}),
	);
	const items = await thread();
	expect(items).toHaveLength(4);
	expect(
		items.map((li) => [
			within(li).getByTestId("support-author").textContent,
			within(li).getByTestId("support-body").textContent,
		]),
	).toEqual([
		["You", "The upload stops at 80%."],
		["dembrane", "We are looking into it."],
		["Ada Lovelace", "Same here."],
		["Someone from your team", "Me too."],
	]);
});

it("says We replied while dembrane waits on the customer", async () => {
	show(ticket({ status: "waiting_on_customer" }));
	expect(await screen.findByText("We replied")).toBeTruthy();
});

it("puts the image limit in Add images' tooltip, not beside it", async () => {
	show(ticket());
	await thread();
	expect(screen.queryByText("(Up to 4 images)")).toBeNull();
	fireEvent.mouseEnter(screen.getByRole("button", { name: "Add images" }));
	expect(await screen.findByText("Add images (Up to 4 images)")).toBeTruthy();
});

it("keeps the reply box on a resolved ticket, without Mark as resolved", async () => {
	const calls = show(
		ticket({ resolved_at: "2026-11-24T12:00:00.000Z", status: "resolved" }),
	);
	await thread();
	expect(screen.queryByRole("button", { name: "Mark as resolved" })).toBeNull();
	expect(screen.queryByText("Got your answer?")).toBeNull();
	// An amber tag over the box says a reply opens it again; the card only says Resolved.
	expect(screen.getByTestId("support-reopens").textContent).toBe(
		"Replying reopens it",
	);
	fireEvent.mouseEnter(screen.getByTestId("support-reopens"));
	expect(
		(await screen.findAllByText(/^Resolved Nov 24/)).length,
	).toBeGreaterThan(0);
	expect(screen.getByTestId("support-solved-note").textContent).toMatch(
		/Nov 24/,
	);
	expect(
		screen.queryByText("This ticket is resolved. A reply opens it again."),
	).toBeNull();
	expect(screen.getByTestId("support-resolved-mark").textContent).toMatch(
		/^Marked as resolved/,
	);
	expect(screen.queryByText(/\bsolved\b/i)).toBeNull();
	fireEvent.change(screen.getByLabelText("Reply"), {
		target: { value: "It is back." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.at(-1)).toMatchObject({
			body: { body: "It is back." },
			method: "POST",
			path: `/v2/support/tickets/${ticket().id}/messages`,
		}),
	);
});

it("marks an open ticket as solved from the card beside the thread", async () => {
	const calls = show(ticket());
	expect(await screen.findByText("Got your answer?")).toBeTruthy();
	fireEvent.click(
		await screen.findByRole("button", { name: "Mark as resolved" }),
	);
	await waitFor(() =>
		expect(calls.at(-1)).toMatchObject({
			method: "POST",
			path: `/v2/support/tickets/${ticket().id}/resolve`,
		}),
	);
});

it("lets a teammate reply on a ticket they did not raise, but not mark it solved", async () => {
	show(ticket({ mine: false, requester_name: "Ada Lovelace" }));
	await thread();
	expect(screen.getByLabelText("Reply")).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Mark as resolved" })).toBeNull();
});

it.each([
	[
		"Ada Lovelace",
		/^Gemeente Testdorp \(Testdorp\) · Opened Nov 24(, 2026)?, \d{1,2}:\d{2}\s?[AP]M by Ada Lovelace$/,
	],
	[
		null,
		/^Gemeente Testdorp \(Testdorp\) · Opened Nov 24(, 2026)?, \d{1,2}:\d{2}\s?[AP]M$/,
	],
])(
	"heads a teammate's ticket with its place, when it opened and who raised it (%s)",
	async (name, header) => {
		show(ticket({ mine: false, requester_name: name }));
		expect((await screen.findByTestId("support-facts")).textContent).toMatch(
			header,
		);
	},
);

it("keeps what the ticket is beside the thread, never behind a fold", async () => {
	show(ticket());
	await screen.findByTestId("support-timeline");
	// It stacks under the thread on a narrow page; it is never hidden.
	expect(
		screen.getByRole("complementary", { name: "About this ticket" }),
	).toBeTruthy();
	expect(document.querySelector("details")).toBeNull();
});

it("Send stays pressable; pressing it empty asks for a reply and sends nothing", async () => {
	const calls = show(ticket());
	const send = await screen.findByRole("button", { name: "Send" });
	expect(send.hasAttribute("disabled")).toBe(false);
	fireEvent.click(send);
	// Announced, not only shown.
	expect(screen.getByRole("alert").textContent).toBe("Write a reply first.");
	expect(calls.some((c) => c.method === "POST")).toBe(false);
	fireEvent.change(screen.getByLabelText("Reply"), {
		target: { value: "Hi" },
	});
	expect(screen.queryByTestId("support-reply-empty")).toBeNull();
});

it("offline, Send says the reply goes once back online, then sends it", async () => {
	const t = ticket();
	const calls = show(t);
	fireEvent.change(await screen.findByLabelText("Reply"), {
		target: { value: "Still stuck" },
	});
	onlineManager.setOnline(false);
	try {
		fireEvent.click(screen.getByRole("button", { name: "Send" }));
		expect((await screen.findByTestId("support-offline")).textContent).toBe(
			"You are offline. This sends once you are back online.",
		);
		expect(calls.some((c) => c.method === "POST")).toBe(false);
	} finally {
		onlineManager.setOnline(true);
	}
	await waitFor(() =>
		expect(calls.some((c) => c.method === "POST")).toBe(true),
	);
	await waitFor(() =>
		expect(screen.queryByTestId("support-offline")).toBeNull(),
	);
});

const facts = () => {
	const card = screen.getByTestId("support-timeline");
	const values = card.querySelectorAll("dd");
	return Array.from(card.querySelectorAll("dt")).map((dt, i) => [
		dt.textContent,
		values[i]?.textContent,
	]);
};

it("beside the thread: when it was received and answered, where it lives and who can see it", async () => {
	show(
		ticket({
			messages: [
				message({ created_at: "2026-11-24T10:00:00.000Z", id: "m1" }),
				message({
					created_at: "2026-11-24T11:15:00.000Z",
					from: "dembrane",
					id: "m2",
					mine: false,
				}),
			],
		}),
	);
	await screen.findByTestId("support-timeline");
	expect(facts().map(([name]) => name)).toEqual([
		"Received",
		"First reply",
		"Workspace",
	]);
	expect(screen.queryByText(/Who can see it/)).toBeNull();
	expect(facts()[1]?.[1]).toMatch(/Nov 24/);
	// Only the workspace: the customer knows their own org.
	expect(screen.getByTestId("support-where").textContent).toBe(
		"Gemeente Testdorp",
	);
	expect(
		screen.getByRole("complementary", { name: "About this ticket" }),
	).toBeTruthy();
});

it("a ticket with no workspace names its organisation instead", async () => {
	show(ticket({ scope: "account", workspace: null }));
	await screen.findByTestId("support-timeline");
	expect(facts()).toContainEqual(["Organisation", "Testdorp"]);
	expect(facts().map(([name]) => name)).not.toContain("Workspace");
});

it("Details is a card title like every other, and each fact is one line of its own", async () => {
	show(ticket());
	await screen.findByTestId("support-timeline");
	const aside = screen.getByRole("complementary", {
		name: "About this ticket",
	});
	const titles = within(aside).getAllByRole("heading", { level: 3 });
	expect(titles.map((h) => h.textContent)).toEqual([
		"Got your answer?",
		"Details",
	]);
	// One title style across the side cards, a step above the facts under them.
	expect(new Set(titles.map((h) => h.className)).size).toBe(1);
	// A row per fact, so its name and its value share a line.
	const rows = screen.getByTestId("support-timeline").children;
	expect(rows.length).toBe(facts().length);
	for (const row of rows) {
		expect(row.querySelectorAll("dt").length).toBe(1);
		expect(row.querySelectorAll("dd").length).toBe(1);
	}
});

it("says a reply is not here yet, and names the day it was solved", async () => {
	show(ticket());
	await screen.findByTestId("support-timeline");
	expect(facts()).toContainEqual(["First reply", "Not yet"]);
	cleanup();
	show(ticket({ resolved_at: "2026-11-24T12:00:00.000Z", status: "resolved" }));
	await screen.findByTestId("support-timeline");
	expect(facts().map(([name]) => name)).toContain("Resolved");
});

it("our replies carry dembrane's mark", async () => {
	show(
		ticket({
			messages: [message({ from: "dembrane", id: "m2", mine: false })],
		}),
	);
	const [line] = await thread();
	expect(within(line as HTMLElement).getByAltText("dembrane")).toBeTruthy();
});

it("clears a failed reply's notice once Mark as resolved succeeds", async () => {
	const open = ticket();
	show(open, (c) =>
		c.path.endsWith("/messages")
			? fails(500, { detail: "boom" })
			: c.path.endsWith("/resolve")
				? { ...open, status: "resolved" }
				: open,
	);
	fireEvent.change(await screen.findByLabelText("Reply"), {
		target: { value: "Hello?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(await screen.findByRole("alert")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Mark as resolved" }));
	await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("a failed reply keeps what was written and offers Try again, not Contact support; each reply has its own id", async () => {
	const stop = provideContactSupport(() => {});
	const open = ticket();
	let failed = false;
	const calls = show(open, (c) => {
		if (c.method !== "POST") return open;
		if (failed) return open;
		failed = true;
		return fails(500, { detail: "boom" });
	});
	const box = (await screen.findByLabelText("Reply")) as HTMLTextAreaElement;
	fireEvent.change(box, { target: { value: "Hello?" } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	const notice = await screen.findByRole("alert");
	expect(within(notice).queryByText("Contact support")).toBeNull();
	expect(box.value).toBe("Hello?");
	fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(box.value).toBe(""));
	fireEvent.change(box, { target: { value: "One more thing." } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(3),
	);
	const [first, again, next] = calls
		.filter((c) => c.method === "POST")
		.map((c) => c.body as { id: string; body: string });
	expect(first?.id).toMatch(/^[0-9a-f-]{36}$/);
	expect(again).toEqual({ body: "Hello?", id: first?.id });
	expect(next?.body).toBe("One more thing.");
	expect(next?.id).not.toBe(first?.id);
	stop();
});

it("says a ticket it cannot find is gone, offering no retry", async () => {
	show(ticket(), () =>
		fails(404, {
			action: "none",
			code: "support.ticket_not_found",
			detail: "Ticket not found",
		}),
	);
	const notice = await screen.findByRole("alert");
	expect(within(notice).queryByRole("button")).toBeNull();
	expect(
		screen.getByRole("link", { name: "Support" }).getAttribute("href"),
	).toBe("/en-US/support");
});

it("shows a message's images as thumbnails that open in a viewer in the app, never a new tab", async () => {
	const at = (n: number) =>
		`/api/v2/support/tickets/${ticket().id}/messages/m1/attachments/${n}`;
	const full = (n: number) =>
		`${API_BASE_URL}/v2/support/tickets/${ticket().id}/messages/m1/attachments/${n}`;
	show(
		ticket({
			messages: [
				message({
					attachments: [0, 1].map((n) => ({
						content_type: "image/png",
						filename: n ? "after.png" : "crash.png",
						id: n,
						size: 3,
						url: at(n),
					})),
					id: "m1",
				}),
			],
		}),
	);
	const thumb = await screen.findByRole("button", { name: "Open crash.png" });
	expect(screen.queryByRole("link", { name: "crash.png" })).toBeNull();
	expect(within(thumb).getByRole("img").getAttribute("src")).toBe(full(0));
	// Square, as the brand is.
	expect(
		within(thumb).getByRole("img").style.getPropertyValue("--image-radius"),
	).not.toMatch(/radius-/);
	fireEvent.click(thumb);
	const viewer = await screen.findByRole("dialog");
	expect(within(viewer).getByText("1 of 2")).toBeTruthy();
	expect(
		within(viewer).getByRole("img", { name: "crash.png" }).getAttribute("src"),
	).toBe(full(0));
	const download = within(viewer).getByRole("link", { name: "Download" });
	expect(download.getAttribute("download")).toBe("crash.png");
	// The app never navigates away, even where the browser ignores download.
	expect(download.getAttribute("target")).toBe("_blank");
	fireEvent.click(within(viewer).getByRole("button", { name: "Next image" }));
	expect(
		within(viewer).getByRole("img", { name: "after.png" }).getAttribute("src"),
	).toBe(full(1));
	fireEvent.keyDown(viewer, { key: "Escape" });
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("replies with a pasted screenshot and clears it once sent", async () => {
	const calls = show(ticket());
	const box = await screen.findByLabelText("Reply");
	fireEvent.paste(box, { clipboardData: { files: [png("shot.png")] } });
	fireEvent.change(box, { target: { value: "See this." } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.at(-1)).toEqual({
			body: {
				attachments: ["shot.png"],
				body: "See this.",
				id: expect.any(String),
			},
			method: "POST",
			path: `/v2/support/tickets/${ticket().id}/messages`,
		}),
	);
	await waitFor(() =>
		expect(
			screen.queryByRole("button", { name: "Remove shot.png" }),
		).toBeNull(),
	);
});

it("goes back to Support when opened from the Support list", async () => {
	show(ticket(), undefined, { from: "/en-US/projects" });
	const back = await screen.findByRole("link", { name: "Support" });
	expect(back.getAttribute("href")).toBe("/en-US/support");
});

it("goes back to the page that opened the ticket directly", async () => {
	show(ticket(), undefined, {
		back: "/en-US/o/x/overview",
		from: "/en-US/o/x/overview",
	});
	const back = await screen.findByRole("link", { name: "Back" });
	expect(back.getAttribute("href")).toBe("/en-US/o/x/overview");
});

it("reads as a transcript: who spoke beside what they said, dembrane's lines marked", async () => {
	show(
		ticket({
			messages: [
				message({ id: "m1", mine: true }),
				message({
					body: "We are looking.",
					from: "dembrane",
					id: "m2",
					mine: false,
				}),
			],
		}),
	);
	const items = await thread();
	expect(
		items.map((li) => [
			li.hasAttribute("data-mine"),
			li.hasAttribute("data-us"),
		]),
	).toEqual([
		[true, false],
		[false, true],
	]);
	expect(
		within(items[1] as HTMLElement).getByTestId("support-author").textContent,
	).toBe("dembrane");
});

// Short in the card, the whole of it on hover.

it("shows Back to the opener at every width", async () => {
	show(ticket(), undefined, { back: "/en-US/o/x/overview" });
	const back = await screen.findByTestId("support-back");
	expect(back.className).not.toMatch(/hidden-from/);
});

it("names the ticket in the browser tab", async () => {
	show(ticket());
	await waitFor(() =>
		expect(document.title).toBe("#12 Upload stuck | dembrane"),
	);
});

it("a reply just sent is never undone by an older copy of the ticket still on its way", async () => {
	const before = ticket();
	const after = ticket({
		messages: [message(), message({ body: "Any news?", id: "m2" })],
	});
	let late: (t: CustomerTicket) => void = () => {};
	let gets = 0;
	show(before, (c) => {
		if (c.method === "POST") return after;
		gets += 1;
		return gets === 1
			? before
			: new Promise((r) => {
					late = r;
				});
	});
	await thread();
	// Coming back to the tab asks for the ticket again; that answer is slow.
	act(() => {
		focusManager.setFocused(false);
		focusManager.setFocused(true);
	});
	await waitFor(() => expect(gets).toBe(2));
	fireEvent.change(screen.getByLabelText("Reply"), {
		target: { value: "Any news?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(async () => expect(await thread()).toHaveLength(2));
	await act(async () => {
		late(before);
		await new Promise((r) => setTimeout(r, 20));
	});
	expect(await thread()).toHaveLength(2);
	focusManager.setFocused(undefined);
});

it("an edited resend of a reply that did reach us says so, shows it, and sends the edit as a new message", async () => {
	let current = ticket();
	let posts = 0;
	const calls = show(current, (c) => {
		if (c.method === "GET") return current;
		posts += 1;
		if (posts === 1) {
			// It landed, but the answer never came back.
			current = ticket({
				messages: [message(), message({ body: "Hello?", id: "m2" })],
			});
			return fails(502, { detail: "boom" });
		}
		if (posts === 2)
			return fails(409, { action: "none", code: "support.duplicate_id" });
		current = ticket({
			messages: [
				...current.messages,
				message({ body: "Hello, anyone?", id: "m3" }),
			],
		});
		return current;
	});
	const box = (await screen.findByLabelText("Reply")) as HTMLTextAreaElement;
	fireEvent.change(box, { target: { value: "Hello?" } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await screen.findByRole("alert");
	fireEvent.change(box, { target: { value: "Hello, anyone?" } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(
		await screen.findByText(
			"We got your earlier version of this reply. Send again to send this version as a new message.",
		),
	).toBeTruthy();
	await waitFor(async () => expect(await thread()).toHaveLength(2));
	expect(box.value).toBe("Hello, anyone?");
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() => expect(box.value).toBe(""));
	const [first, edited, again] = calls
		.filter((c) => c.method === "POST")
		.map((c) => c.body as { id: string; body: string });
	expect(edited?.id).toBe(first?.id);
	expect(again?.body).toBe("Hello, anyone?");
	expect(again?.id).not.toBe(first?.id);
});

it("a half-written reply comes back after leaving the ticket, only on its own ticket, and is gone once sent", async () => {
	const reply = async () =>
		(await screen.findByLabelText("Reply")) as HTMLTextAreaElement;
	show(ticket());
	fireEvent.change(await reply(), { target: { value: "Half a thought" } });
	cleanup();
	show(ticket({ id: "0199a1bd-0000-7000-8000-0000000000a2" }));
	expect((await reply()).value).toBe("");
	cleanup();
	show(ticket());
	const box = await reply();
	expect(box.value).toBe("Half a thought");
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() => expect(box.value).toBe(""));
	cleanup();
	show(ticket());
	expect((await reply()).value).toBe("");
});

it("a new message brings the newest message into view, from its start, not the reply box", async () => {
	const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
	show(ticket(), (c) =>
		c.method === "POST"
			? ticket({
					messages: [message(), message({ body: "Any news?", id: "m2" })],
				})
			: ticket(),
	);
	fireEvent.change(await screen.findByLabelText("Reply"), {
		target: { value: "Any news?" },
	});
	scrolled.mockClear();
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() => expect(scrolled).toHaveBeenCalled());
	expect(scrolled.mock.contexts.at(-1)).toBe((await thread()).at(-1));
	expect(scrolled.mock.calls.at(-1)?.[0]).toMatchObject({ block: "start" });
	scrolled.mockRestore();
});

it("the subject heads the page, the number sits in the breadcrumb, and the cards a level under", async () => {
	show(ticket());
	const title = await screen.findByRole("heading", { level: 2 });
	expect(title.textContent).toBe("Upload stuck");
	expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
	expect(
		screen.getByRole("navigation", { name: "Support pages" }).textContent,
	).toContain("#12");
	expect(
		screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
	).toEqual(["Got your answer?", "Details"]);
});

it("a reply that lands after leaving the ticket is gone on coming back, and the next reply has a new id", async () => {
	const reply = async () =>
		(await screen.findByLabelText("Reply")) as HTMLTextAreaElement;
	let land: (t: CustomerTicket) => void = () => {};
	const first = show(ticket(), (c) =>
		c.method === "POST"
			? new Promise((r) => {
					land = r;
				})
			: ticket(),
	);
	fireEvent.change(await reply(), { target: { value: "On its way" } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(first.filter((c) => c.method === "POST")).toHaveLength(1),
	);
	cleanup();
	await act(async () => {
		land(
			ticket({
				messages: [message(), message({ body: "On its way", id: "m2" })],
			}),
		);
		await new Promise((r) => setTimeout(r, 20));
	});
	const again = show(ticket());
	const box = await reply();
	expect(box.value).toBe("");
	fireEvent.change(box, { target: { value: "Next" } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(again.filter((c) => c.method === "POST")).toHaveLength(1),
	);
	const [sent] = first.filter((c) => c.method === "POST");
	const [next] = again.filter((c) => c.method === "POST");
	expect((next?.body as { id: string }).id).not.toBe(
		(sent?.body as { id: string }).id,
	);
});

it("Mark as resolved waits while a reply is on its way", async () => {
	let land: (t: CustomerTicket) => void = () => {};
	show(ticket(), (c) =>
		c.method === "POST"
			? new Promise((r) => {
					land = r;
				})
			: ticket(),
	);
	fireEvent.change(await screen.findByLabelText("Reply"), {
		target: { value: "Any news?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	const solve = screen.getByRole("button", { name: "Mark as resolved" });
	await waitFor(() => expect(solve.hasAttribute("disabled")).toBe(true));
	await act(async () => {
		land(
			ticket({
				messages: [message(), message({ body: "Any news?", id: "m2" })],
			}),
		);
	});
	await waitFor(() =>
		expect(
			screen
				.getByRole("button", { name: "Mark as resolved" })
				.hasAttribute("disabled"),
		).toBe(false),
	);
});

it("Send waits while Mark as resolved is on its way, so a reply never reopens what was just solved", async () => {
	let solved: (t: CustomerTicket) => void = () => {};
	const calls = show(ticket(), (c) =>
		c.path.endsWith("/resolve")
			? new Promise((r) => {
					solved = r;
				})
			: ticket(),
	);
	fireEvent.click(
		await screen.findByRole("button", { name: "Mark as resolved" }),
	);
	fireEvent.change(screen.getByLabelText("Reply"), {
		target: { value: "One more thing" },
	});
	const sendButton = screen.getByRole("button", { name: "Send" });
	await waitFor(() => expect(sendButton.hasAttribute("disabled")).toBe(true));
	fireEvent.click(sendButton);
	await act(async () => {
		solved(
			ticket({ resolved_at: "2026-11-24T12:00:00.000Z", status: "resolved" }),
		);
	});
	await screen.findByTestId("support-resolved-mark");
	expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([
		`/v2/support/tickets/${ticket().id}/resolve`,
	]);
	expect(
		screen.getByRole("button", { name: "Send" }).hasAttribute("disabled"),
	).toBe(false);
	expect((screen.getByLabelText("Reply") as HTMLTextAreaElement).value).toBe(
		"One more thing",
	);
});

it("an answer from us shows up while the ticket is open, without leaving the tab", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	let current = ticket();
	show(current, () => current);
	expect(await thread()).toHaveLength(1);
	current = ticket({
		messages: [
			message(),
			message({ body: "Fixed now.", from: "dembrane", id: "m2", mine: false }),
		],
		status: "waiting_on_customer",
	});
	await act(async () => {
		await vi.advanceTimersByTimeAsync(30_000);
	});
	await waitFor(async () => expect(await thread()).toHaveLength(2));
	vi.useRealTimers();
});

it("an address in a message is a link that opens in a new tab", async () => {
	show(
		ticket({
			messages: [
				message({
					body: "Steps are on https://docs.dembrane.com/export. Does that help?",
					from: "dembrane",
					id: "m1",
					mine: false,
				}),
			],
		}),
	);
	const link = await screen.findByRole("link", {
		name: "https://docs.dembrane.com/export",
	});
	expect(link.getAttribute("href")).toBe("https://docs.dembrane.com/export");
	expect(link.getAttribute("target")).toBe("_blank");
	expect(link.getAttribute("rel")).toBe("noopener noreferrer");
	expect(screen.getByTestId("support-body").textContent).toBe(
		"Steps are on https://docs.dembrane.com/export. Does that help?",
	);
});

it("words typed while a reply is on its way stay in the box once it lands, under a new id", async () => {
	let land: (t: CustomerTicket) => void = () => {};
	const calls = show(ticket(), (c) =>
		c.method === "POST"
			? new Promise((r) => {
					land = r;
				})
			: ticket(),
	);
	const box = (await screen.findByLabelText("Reply")) as HTMLTextAreaElement;
	fireEvent.change(box, { target: { value: "First part." } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.some((c) => c.method === "POST")).toBe(true),
	);
	fireEvent.change(box, { target: { value: "First part. And a second." } });
	await act(async () => {
		land(
			ticket({
				messages: [message(), message({ body: "First part.", id: "m2" })],
			}),
		);
		await new Promise((r) => setTimeout(r, 20));
	});
	expect(box.value).toBe("First part. And a second.");
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(2),
	);
	const [first, second] = calls
		.filter((c) => c.method === "POST")
		.map((c) => c.body as { id: string; body: string });
	expect(second?.body).toBe("First part. And a second.");
	expect(second?.id).not.toBe(first?.id);
});

describe("an answer arriving while the ticket is open", () => {
	const answered = () =>
		ticket({
			messages: [
				message({ id: "m1" }),
				message({
					body: "Fixed now.",
					from: "dembrane",
					id: "m2",
					mine: false,
				}),
			],
			status: "waiting_on_customer",
		});
	async function arrive(before: () => void) {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let current = ticket({ messages: [message({ id: "m1" })] });
		show(current, () => current);
		expect(await thread()).toHaveLength(1);
		before();
		const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
		current = answered();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(30_000);
		});
		await waitFor(async () => expect(await thread()).toHaveLength(2));
		vi.useRealTimers();
		const calls = [...scrolled.mock.contexts];
		scrolled.mockRestore();
		return calls;
	}

	it("comes into view when the person is at the end of the thread", async () => {
		const scrolled = await arrive(() => {});
		expect(scrolled).toEqual([(await thread())[1]]);
	});

	it("never moves the page while the person reads earlier messages", async () => {
		const scrolled = await arrive(() => {
			// The last message sits below the fold: the person scrolled up to read.
			vi.spyOn(
				screen.getAllByRole("listitem").at(-1) as HTMLElement,
				"getBoundingClientRect",
			).mockReturnValue({ bottom: window.innerHeight + 400 } as DOMRect);
		});
		expect(scrolled).toEqual([]);
	});

	it("never moves the page while the person types a reply", async () => {
		const scrolled = await arrive(() => {
			const box = screen.getByLabelText("Reply");
			box.focus();
			fireEvent.change(box, { target: { value: "Let me che" } });
		});
		expect(scrolled).toEqual([]);
		expect((screen.getByLabelText("Reply") as HTMLTextAreaElement).value).toBe(
			"Let me che",
		);
	});
});

it("images added to a reply come back after leaving the ticket, and go once sent", async () => {
	const calls = show(ticket());
	fireEvent.paste(await screen.findByLabelText("Reply"), {
		clipboardData: { files: [png("shot.png")] },
	});
	await screen.findByRole("button", { name: "Remove shot.png" });
	cleanup();
	show(ticket({ id: "0199a1bd-0000-7000-8000-0000000000a2" }));
	await screen.findByLabelText("Reply");
	expect(screen.queryByRole("button", { name: "Remove shot.png" })).toBeNull();
	cleanup();
	show(ticket(), (c) => {
		calls.push(c);
		return ticket();
	});
	await screen.findByRole("button", { name: "Remove shot.png" });
	fireEvent.change(screen.getByLabelText("Reply"), {
		target: { value: "See this." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.at(-1)?.body).toMatchObject({ attachments: ["shot.png"] }),
	);
	await waitFor(() =>
		expect(
			screen.queryByRole("button", { name: "Remove shot.png" }),
		).toBeNull(),
	);
	cleanup();
	show(ticket());
	await screen.findByLabelText("Reply");
	expect(screen.queryByRole("button", { name: "Remove shot.png" })).toBeNull();
});

it("after a reload, says plainly that the images of a kept reply are gone", async () => {
	// What a reload leaves: the words and how many images there were, but no images.
	sessionStorage.setItem(
		DRAFTS_KEY,
		JSON.stringify({
			[`${REQUESTER_ID}:reply:${ticket().id}`]: {
				at: Date.now(),
				fields: { body: "Half a thought" },
				id: "0199a1bd-0000-7000-8000-0000000000aa",
				images: 2,
			},
		}),
	);
	show(ticket());
	const box = (await screen.findByLabelText("Reply")) as HTMLTextAreaElement;
	expect(box.value).toBe("Half a thought");
	expect(screen.getByTestId("support-images-lost").textContent).toBe(
		"Your 2 images were not kept when the page reloaded. Add them again.",
	);
	fireEvent.paste(box, { clipboardData: { files: [png("again.png")] } });
	await screen.findByRole("button", { name: "Remove again.png" });
	expect(screen.queryByTestId("support-images-lost")).toBeNull();
});

it("says an image-only draft's images are gone once, then forgets the draft", async () => {
	// A ticket of its own: no image from another test is in this page for it.
	const t = ticket({ id: "0199a1bd-0000-7000-8000-0000000000a9" });
	const key = `${REQUESTER_ID}:reply:${t.id}`;
	sessionStorage.setItem(
		DRAFTS_KEY,
		JSON.stringify({
			[key]: {
				at: Date.now(),
				fields: { body: "" },
				id: "0199a1bd-0000-7000-8000-0000000000aa",
				images: 1,
			},
		}),
	);
	show(t);
	await screen.findByLabelText("Reply");
	expect(screen.getByTestId("support-images-lost")).toBeTruthy();
	await waitFor(() =>
		expect(sessionStorage.getItem(DRAFTS_KEY) ?? "").not.toContain(key),
	);
	cleanup();
	show(t);
	await screen.findByLabelText("Reply");
	expect(screen.queryByTestId("support-images-lost")).toBeNull();
});

it("a ticket opened from outside the list asks for the badge again once, not on every poll", async () => {
	const t = ticket();
	const calls = fakeApi((c) =>
		c.path === "/v2/support/summary" ? { unread: 0, waiting_on_you: 0 } : t,
	);
	renderAt(
		`/en-US/support/${t.id}`,
		<Routes>
			<Route
				path="/:language/support/:ticketId"
				element={
					<>
						<Badge />
						<SupportTicketRoute />
					</>
				}
			/>
		</Routes>,
	);
	await thread();
	const count = (path: string) => calls.filter((c) => c.path === path).length;
	const summary = "/v2/support/summary";
	// Its own ask, then once more after the first read of the ticket.
	await waitFor(() => expect(count(summary)).toBe(2));
	for (const n of [2, 3]) {
		// What the 30s poll does.
		await act(() =>
			client?.refetchQueries({ queryKey: ["support", "tickets", t.id] }),
		);
		expect(count(`/v2/support/tickets/${t.id}`)).toBe(n);
	}
	await new Promise((r) => setTimeout(r, 20));
	expect(count(summary)).toBe(2);
});
