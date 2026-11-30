// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/config";
import type { CustomerTicket } from "./api";
import type { SupportState } from "./origin";
import {
	type Call,
	fakeApi,
	message,
	png,
	renderAt,
	setupDom,
	ticket,
} from "./testing";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));

const { SupportTicketRoute } = await import("./SupportTicketRoute");

beforeAll(setupDom);
afterEach(cleanup);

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

it("keeps the reply box on a resolved ticket, without Mark as solved", async () => {
	const calls = show(
		ticket({ resolved_at: "2026-11-24T12:00:00.000Z", status: "resolved" }),
	);
	await thread();
	expect(screen.queryByRole("button", { name: "Mark as solved" })).toBeNull();
	expect(screen.queryByText("Got your answer?")).toBeNull();
	expect(
		screen.getByText("This ticket is resolved. A reply opens it again."),
	).toBeTruthy();
	expect(screen.getByTestId("support-resolved-mark")).toBeTruthy();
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

it("marks an open ticket as solved from the quiet line above the reply box", async () => {
	const calls = show(ticket());
	expect(await screen.findByText("Got your answer?")).toBeTruthy();
	fireEvent.click(
		await screen.findByRole("button", { name: "Mark as solved" }),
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
	expect(screen.queryByRole("button", { name: "Mark as solved" })).toBeNull();
});

it.each([
	[
		"Ada Lovelace",
		/^Gemeente Testdorp \(Testdorp\) · Opened Nov 24, \d{1,2}:\d{2}\s?[AP]M by Ada Lovelace$/,
	],
	[
		null,
		/^Gemeente Testdorp \(Testdorp\) · Opened Nov 24, \d{1,2}:\d{2}\s?[AP]M$/,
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

// The aside sits beside the thread only on a wide screen.
function wideScreen() {
	const narrow = window.matchMedia;
	window.matchMedia = ((q: string) => ({
		...narrow(q),
		matches: q.includes("min-width: 80em"),
	})) as typeof window.matchMedia;
	return () => {
		window.matchMedia = narrow;
	};
}

it("folds the facts above the thread when there is no room beside it", async () => {
	show(ticket());
	await screen.findByTestId("support-timeline");
	expect(screen.queryByRole("complementary")).toBeNull();
	expect(document.querySelector("details summary")?.textContent).toMatch(
		/^This ticket: received /,
	);
});

it("Send stays pressable; pressing it empty asks for a reply and sends nothing", async () => {
	const calls = show(ticket());
	const send = await screen.findByRole("button", { name: "Send" });
	expect(send.hasAttribute("disabled")).toBe(false);
	fireEvent.click(send);
	expect(screen.getByTestId("support-reply-empty").textContent).toBe(
		"Write a reply first.",
	);
	expect(calls.some((c) => c.method === "POST")).toBe(false);
	fireEvent.change(screen.getByLabelText("Reply"), {
		target: { value: "Hi" },
	});
	expect(screen.queryByTestId("support-reply-empty")).toBeNull();
});

it("beside the thread: when it was received, answered and solved, and where it lives", async () => {
	const restore = wideScreen();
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
	const timeline = await screen.findByTestId("support-timeline");
	const steps = within(timeline).getAllByRole("listitem");
	expect(
		steps.map((li) => [
			li.children[1]?.textContent,
			li.hasAttribute("data-done"),
		]),
	).toEqual([
		["Received", true],
		["First reply from us", true],
		["Solved", false],
	]);
	expect(within(steps[2] as HTMLElement).getByText("Not yet")).toBeTruthy();
	expect(screen.getByTestId("support-where").textContent).toBe(
		"Testdorp › Gemeente Testdorp",
	);
	expect(
		screen.getByRole("complementary", { name: "About this ticket" }),
	).toBeTruthy();
	expect(document.querySelector("details")).toBeNull();
	restore();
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

it("clears a failed reply's notice once Mark as solved succeeds", async () => {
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
	fireEvent.click(screen.getByRole("button", { name: "Mark as solved" }));
	await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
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

it("shows a message's images as thumbnails that open the full image in a new tab", async () => {
	const url = `/api/v2/support/tickets/${ticket().id}/messages/m1/attachments/0`;
	show(
		ticket({
			messages: [
				message({
					attachments: [
						{
							content_type: "image/png",
							filename: "crash.png",
							id: 0,
							size: 3,
							url,
						},
					],
					id: "m1",
				}),
			],
		}),
	);
	const link = await screen.findByRole("link", { name: "crash.png" });
	const full = `${API_BASE_URL}/v2/support/tickets/${ticket().id}/messages/m1/attachments/0`;
	expect(link.getAttribute("href")).toBe(full);
	expect(link.getAttribute("target")).toBe("_blank");
	expect(within(link).getByRole("img").getAttribute("src")).toBe(full);
});

it("replies with a pasted screenshot and clears it once sent", async () => {
	const calls = show(ticket());
	const box = await screen.findByLabelText("Reply");
	fireEvent.paste(box, { clipboardData: { files: [png("shot.png")] } });
	fireEvent.change(box, { target: { value: "See this." } });
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.at(-1)).toEqual({
			body: { attachments: ["shot.png"], body: "See this." },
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

it.each([
	[
		{ mine: true, scope: "workspace" },
		"You, the admins of Gemeente Testdorp and dembrane can see this ticket.",
	],
	[
		{ mine: false, scope: "workspace" },
		"The person who opened it, the admins of Gemeente Testdorp and dembrane can see this ticket.",
	],
	[
		{ scope: "account", workspace: null },
		"The owners, admins and billing members of Testdorp and dembrane can see this ticket.",
	],
	[
		{ org: null, scope: "unplaced", workspace: null },
		"Only you and dembrane can see this ticket.",
	],
] as [Partial<CustomerTicket>, string][])(
	"says who can see the ticket (%o)",
	async (over, line) => {
		show(ticket(over));
		expect((await screen.findByTestId("support-who-can-see")).textContent).toBe(
			line,
		);
	},
);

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
