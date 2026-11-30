// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { type InitialEntry, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { CustomerTicket } from "./api";
import { fakeApi, message, renderAt, setupDom, ticket } from "./testing";

vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({
		workspaceId: "ws-a",
		workspaces: [
			{ id: "ws-a", name: "Alpha", org_name: "Org", role: "member" },
		],
	}),
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));
vi.mock("@/components/release/ReleaseVideoModal", () => ({
	ReleaseVideoModal: () => null,
}));
vi.mock("@/features/sidebar/hooks/useHelpModals", () => ({
	useHelpModals: () => ({ openFeedback: () => {} }),
}));
vi.mock("@/features/sidebar/hooks/useSidebarView", () => ({
	useSidebarView: () => ({ backTo: "/o" }),
}));

const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: toastSuccess },
}));

const { SupportRoute } = await import("./SupportRoute");
const { ErrorNotice } = await import("@/components/error/ErrorNotice");
const { useProvideContactSupport } = await import("./origin");
const { HelpBlock } = await import("@/features/sidebar/blocks/HelpBlock");
const { HelpView } = await import("@/features/sidebar/views/HelpView");

beforeAll(setupDom);
beforeEach(() => {
	Object.defineProperty(document, "referrer", {
		configurable: true,
		value: "",
	});
});
beforeEach(() => toastSuccess.mockReset());
afterEach(cleanup);

const Location = () => <output>{useLocation().pathname}</output>;
const State = () => (
	<output data-testid="state">{JSON.stringify(useLocation().state)}</output>
);

function list(
	tickets: CustomerTicket[],
	url: InitialEntry = "/en-US/support",
	Help = HelpBlock,
) {
	let shown = tickets;
	const calls = fakeApi((c) => {
		if (c.method === "GET") return { tickets: shown };
		const id = c.path.split("/")[4];
		if (id) return shown.find((x) => x.id === id);
		const raised = ticket({ id: "new-ticket", number: 99, subject: "Raised" });
		shown = [raised, ...shown];
		return raised;
	});
	renderAt(
		url,
		<Routes>
			<Route path="/:language/w/:workspaceId/projects" element={<Help />} />
			<Route
				path="/:language/support"
				element={
					<>
						<Help />
						<SupportRoute />
						<State />
					</>
				}
			/>
			<Route path="/:language/support/:ticketId" element={<Location />} />
		</Routes>,
	);
	return calls;
}

const rows = () =>
	screen
		.queryAllByTestId("support-ticket-row")
		.map((a) => a.getAttribute("href")?.replace("/en-US/support/", ""));
const tab = (name: RegExp) => screen.getByRole("tab", { name });

it("a first-time visitor sees the ask box and one quiet line, nothing else", async () => {
	list([]);
	expect(
		await screen.findByText("No tickets yet. Ask us anything, we answer here."),
	).toBeTruthy();
	expect(screen.getByRole("region", { name: "New ticket" })).toBeTruthy();
	expect(screen.getByLabelText("Subject")).toBeTruthy();
	expect(screen.queryByRole("tab")).toBeNull();
	expect(screen.queryByRole("searchbox")).toBeNull();
	expect(screen.queryByRole("region", { name: "Needs your reply" })).toBeNull();
	expect(screen.queryByRole("button", { name: "New ticket" })).toBeNull();
});

it("each row shows #number, subject, status, place and date, and opens the ticket", async () => {
	list([
		ticket({ status: "waiting_on_customer" }),
		ticket({ id: "t2", number: 13, subject: "Invoice", workspace: null }),
	]);
	const [row] = (await screen.findAllByTestId("support-ticket-row")) as [
		HTMLElement,
	];
	expect(row.getAttribute("href")).toBe(`/en-US/support/${ticket().id}`);
	expect(within(row).getByText("#12")).toBeTruthy();
	expect(within(row).getByText("We replied")).toBeTruthy();
	expect(within(row).getByTestId("support-place").textContent).toBe(
		"Gemeente Testdorp (Testdorp)",
	);
	expect(row.textContent).toMatch(/2026|24/);
	expect(within(row).getByTestId("support-snippet").textContent).toBe(
		"You: The upload stops at 80%.",
	);
	const invoice = screen.getByRole("link", { name: /Invoice/ });
	expect(within(invoice).getByTestId("support-place").textContent).toBe(
		"Testdorp",
	);
	expect(within(invoice).getByText("We are on it")).toBeTruthy();
});

it("a long subject truncates on one line", async () => {
	list([ticket({ subject: "x".repeat(200) })]);
	const row = await screen.findByRole("link", { name: /xxxx/ });
	const subject = within(row).getByText(/xxxx/).closest(".mantine-Text-root");
	expect(subject?.hasAttribute("data-truncate")).toBe(true);
});

const resolved = (over: Partial<CustomerTicket>) =>
	ticket({
		resolved_at: "2026-11-24T12:00:00.000Z",
		status: "resolved",
		...over,
	});
const teammate = (over: Partial<CustomerTicket>) =>
	ticket({ mine: false, requester_name: "Ada Lovelace", ...over });

it("tabs count the person's open, answered and resolved tickets and their team's; Open shows first", async () => {
	list([
		resolved({ id: "r1", subject: "Old export" }),
		ticket({ id: "o1", subject: "Upload stuck" }),
		teammate({ id: "m1", status: "resolved", subject: "Their old one" }),
		ticket({ id: "o2", status: "waiting_on_customer", subject: "No audio" }),
		teammate({ id: "m2", subject: "Their new one" }),
	]);
	await screen.findAllByTestId("support-ticket-row");
	expect(screen.getAllByRole("tab").map((x) => x.textContent)).toEqual([
		"Open2",
		"Answered1",
		"Resolved1",
		"From my team2",
	]);
	expect(tab(/^Open/).getAttribute("aria-selected")).toBe("true");
	expect(rows()).toEqual(["o1", "o2"]);
	fireEvent.click(tab(/^Answered/));
	expect(rows()).toEqual(["o2"]);
	fireEvent.click(tab(/^Resolved/));
	expect(rows()).toEqual(["r1"]);
	expect(
		within(screen.getByRole("link", { name: /Old export/ })).getByTestId(
			"support-resolved-check",
		),
	).toBeTruthy();
	fireEvent.click(tab(/^From my team/));
	expect(rows()).toEqual(["m1", "m2"]);
});

it("the team tab is absent when nobody else raised a ticket", async () => {
	list([ticket({ id: "o1" }), resolved({ id: "r1" })]);
	await screen.findAllByTestId("support-ticket-row");
	expect(screen.getAllByRole("tab").map((x) => x.textContent)).toEqual([
		"Open1",
		"Answered0",
		"Resolved1",
	]);
});

it("says nothing is open when every own ticket is resolved", async () => {
	list([resolved({ id: "r1" })]);
	expect(
		await screen.findByText(
			"No open tickets. Ask us anything, we answer here.",
		),
	).toBeTruthy();
	expect(screen.queryByText(/^No tickets yet/)).toBeNull();
	fireEvent.click(tab(/^Resolved/));
	expect(rows()).toEqual(["r1"]);
});

it("search filters the current tab by number, subject and message text", async () => {
	list([
		ticket({ id: "o1", number: 41, subject: "Upload stuck" }),
		ticket({
			id: "o2",
			messages: [message({ body: "The PDF export is blank." })],
			number: 52,
			subject: "Report",
		}),
		resolved({ id: "r1", number: 63, subject: "Upload too slow" }),
	]);
	await screen.findAllByTestId("support-ticket-row");
	const search = screen.getByRole("searchbox", { name: "Search tickets" });
	fireEvent.change(search, { target: { value: "upload" } });
	expect(rows()).toEqual(["o1"]);
	fireEvent.change(search, { target: { value: "#52" } });
	expect(rows()).toEqual(["o2"]);
	fireEvent.change(search, { target: { value: "PDF EXPORT" } });
	expect(rows()).toEqual(["o2"]);
	fireEvent.click(tab(/^Resolved/));
	expect(screen.getByText("No tickets match your search.")).toBeTruthy();
	fireEvent.change(search, { target: { value: "upload" } });
	expect(rows()).toEqual(["r1"]);
});

const ours = (body: string, id = "ours") =>
	message({ body, from: "dembrane", id, mine: false });

it("Needs your reply holds every ticket waiting on the person, with our latest reply", async () => {
	list([
		ticket({
			id: "w1",
			messages: [
				message(),
				ours("Try the export again."),
				message({ body: "Ok", id: "x" }),
			],
			status: "waiting_on_customer",
			subject: "Export",
		}),
		teammate({
			id: "w2",
			messages: [message(), ours("Which browser?")],
			status: "waiting_on_customer",
			subject: "Team one",
		}),
		ticket({ id: "o1", subject: "Waiting on us" }),
	]);
	const needs = await screen.findByRole("region", { name: "Needs your reply" });
	const cards = within(needs).getAllByTestId("support-need");
	expect(
		cards.map((c) => within(c).getByTestId("support-ours").textContent),
	).toEqual(["Try the export again.", "Which browser?"]);
	expect(within(cards[0] as HTMLElement).getByText("#12")).toBeTruthy();
	expect(within(cards[0] as HTMLElement).getByAltText("dembrane")).toBeTruthy();
	// Only the person's own ticket can be marked as solved.
	expect(
		cards.map(
			(c) =>
				within(c).queryByRole("button", { name: "Mark as solved" }) !== null,
		),
	).toEqual([true, false]);
	expect(needs.textContent).toContain("2");
});

it("Needs your reply is absent when nothing waits on the person", async () => {
	list([ticket({ id: "o1" }), resolved({ id: "r1" })]);
	await screen.findAllByTestId("support-ticket-row");
	expect(screen.queryByRole("region", { name: "Needs your reply" })).toBeNull();
});

it("replies from the card, and points to the ticket for images", async () => {
	const calls = list([
		ticket({
			id: "w1",
			messages: [message(), ours("Which browser?")],
			status: "waiting_on_customer",
		}),
	]);
	const card = await screen.findByTestId("support-need");
	fireEvent.click(within(card).getByRole("button", { name: "Reply" }));
	const box = within(card).getByRole("textbox", { name: "Reply" });
	await waitFor(() => expect(document.activeElement).toBe(box));
	expect(
		within(card)
			.getByRole("link", { name: "Adding images? Open the ticket." })
			.getAttribute("href"),
	).toBe("/en-US/support/w1");
	fireEvent.change(box, { target: { value: "Firefox." } });
	fireEvent.click(within(card).getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.find((c) => c.method === "POST")).toEqual({
			body: { body: "Firefox." },
			method: "POST",
			path: "/v2/support/tickets/w1/messages",
		}),
	);
	await waitFor(() =>
		expect(toastSuccess).toHaveBeenCalledWith("Reply sent on #12."),
	);
	expect(within(card).queryByRole("textbox", { name: "Reply" })).toBeNull();
});

it("marks the person's own ticket as solved from the card", async () => {
	const calls = list([
		ticket({
			id: "w1",
			messages: [ours("Done?")],
			status: "waiting_on_customer",
		}),
	]);
	const card = await screen.findByTestId("support-need");
	fireEvent.click(within(card).getByRole("button", { name: "Mark as solved" }));
	await waitFor(() =>
		expect(calls.find((c) => c.method === "POST")?.path).toBe(
			"/v2/support/tickets/w1/resolve",
		),
	);
});

it("never shows a reply time or any other timing figure", async () => {
	list([
		ticket({
			id: "w1",
			messages: [ours("Done?")],
			status: "waiting_on_customer",
		}),
		ticket({ id: "o1" }),
		resolved({ id: "r1" }),
	]);
	await screen.findAllByTestId("support-ticket-row");
	const text = document.body.textContent ?? "";
	expect(text).not.toMatch(
		/median|reply time|first reply|average|\d+\s?(h|min|hours?|minutes?)\b/i,
	);
});

// The app's nesting: the list is the layout, an open ticket its child.
function panels(tickets: CustomerTicket[], url: InitialEntry) {
	fakeApi((c) => {
		const id = c.path.split("/").at(-1);
		return tickets.find((x) => x.id === id) ?? { tickets };
	});
	renderAt(
		url,
		<Routes>
			<Route
				path="/:language/support"
				element={
					<>
						<SupportRoute />
						<State />
					</>
				}
			>
				<Route index />
				<Route path=":ticketId" />
			</Route>
		</Routes>,
	);
}

const two = [
	ticket({ id: "t1", subject: "Upload stuck" }),
	ticket({ id: "t2", number: 13, subject: "No audio" }),
];

it("a ticket opens as its own page, without the list or the ask box", async () => {
	panels(two, "/en-US/support/t2");
	expect(
		await screen.findByRole("heading", { name: "#13 No audio" }),
	).toBeTruthy();
	expect(screen.queryByTestId("support-ticket-row")).toBeNull();
	expect(screen.queryByRole("region", { name: "New ticket" })).toBeNull();
	expect(
		(await screen.findByTestId("support-send")).getAttribute("data-variant"),
	).toBe("filled");
	await waitFor(() => expect(document.title).toBe("#13 No audio | dembrane"));
});

it("with no ticket open, the ask box and the list are the page, Send the pill", async () => {
	panels(two, "/en-US/support");
	await screen.findAllByTestId("support-ticket-row");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
	expect(
		screen.getByTestId("support-ask-send").getAttribute("data-variant"),
	).toBe("filled");
	expect(document.title).toBe("Support | dembrane");
});

it("opens a ticket from the list, carrying where Support was opened from", async () => {
	panels(two, {
		pathname: "/en-US/support",
		state: { from: "/en-US/o/x/overview" },
	});
	fireEvent.click(await screen.findByRole("link", { name: /No audio/ }));
	expect(
		await screen.findByRole("heading", { name: "#13 No audio" }),
	).toBeTruthy();
	expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
		from: "/en-US/o/x/overview",
	});
	// From the list, Back goes to Support, not the page outside.
	expect(
		screen.getByRole("link", { name: "Support" }).getAttribute("href"),
	).toBe("/en-US/support");
});

it("back on the list, the ticket just read is marked, on the Resolved tab if it was resolved", async () => {
	panels(
		[...two, ticket({ id: "r1", status: "resolved", subject: "Old export" })],
		{ pathname: "/en-US/support/r1", state: { from: "/en-US/p" } },
	);
	fireEvent.click(await screen.findByRole("link", { name: "Support" }));
	await waitFor(() =>
		expect(tab(/^Resolved/).getAttribute("aria-selected")).toBe("true"),
	);
	expect(
		screen
			.getByRole("link", { name: /Old export/ })
			.getAttribute("aria-current"),
	).toBe("true");
	expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
		from: "/en-US/p",
	});
	// The person can still move on to another tab.
	fireEvent.click(tab(/^Open/));
	expect(rows()).toEqual(["t1", "t2"]);
});

it("a teammate's ticket brings back the From my team tab", async () => {
	panels(
		[...two, ticket({ id: "m1", mine: false, subject: "Theirs" })],
		"/en-US/support/m1",
	);
	fireEvent.click(await screen.findByRole("link", { name: "Support" }));
	await waitFor(() =>
		expect(tab(/^From my team/).getAttribute("aria-selected")).toBe("true"),
	);
	expect(rows()).toEqual(["m1"]);
});

it("a half-written ticket survives reading another ticket", async () => {
	panels(two, "/en-US/support");
	fireEvent.change(await screen.findByLabelText("Subject"), {
		target: { value: "Half" },
	});
	fireEvent.click(await screen.findByRole("link", { name: /No audio/ }));
	fireEvent.click(await screen.findByRole("link", { name: "Support" }));
	await screen.findAllByTestId("support-ticket-row");
	expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
		"Half",
	);
});

const helps = [
	["HelpBlock", HelpBlock],
	["HelpView", HelpView],
] as const;

it.each(helps)("%s leads with Support", (_, Help) => {
	list([], "/en-US/w/ws-a/projects", Help);
	expect(screen.getAllByRole("button")[0]).toBe(
		screen.getByRole("button", { name: "Support" }),
	);
});

it.each(helps)(
	"%s opens Support, and a new ticket names the page it was first opened from",
	async (_, Help) => {
		const calls = list([], "/en-US/w/ws-a/projects?tab=recent", Help);
		fireEvent.click(screen.getByRole("button", { name: "Support" }));
		await screen.findByRole("region", { name: "New ticket" });
		// Opening it again from Support keeps the page it came from.
		fireEvent.click(screen.getByRole("button", { name: "Support" }));
		fireEvent.click(await screen.findByRole("radio", { name: "A question" }));
		fireEvent.change(screen.getByLabelText("Subject"), {
			target: { value: "Exports" },
		});
		fireEvent.change(screen.getByLabelText("Tell us more"), {
			target: { value: "Where do I find them?" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Send" }));
		await waitFor(() =>
			expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
				page_url: `${window.location.origin}/en-US/w/ws-a/projects`,
				workspace_id: "ws-a",
			}),
		);
	},
);

it("sending from the ask box stays on Support: the box resets, a toast confirms, the ticket glows in Open", async () => {
	list([
		resolved({ id: "r1", subject: "Old export" }),
		ticket({ id: "o1", subject: "Upload stuck" }),
	]);
	await screen.findAllByTestId("support-ticket-row");
	fireEvent.click(tab(/^Resolved/));
	fireEvent.change(screen.getByRole("searchbox"), {
		target: { value: "export" },
	});
	fireEvent.click(screen.getByRole("radio", { name: "A question" }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Raised" },
	});
	fireEvent.change(screen.getByLabelText("Tell us more"), {
		target: { value: "Where?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(toastSuccess).toHaveBeenCalledWith("Ticket #99 sent."),
	);
	const fresh = await screen.findByRole("link", { name: /Raised/ });
	expect(fresh.getAttribute("data-fresh")).toBe("true");
	expect(tab(/^Open/).getAttribute("aria-selected")).toBe("true");
	expect(rows()).toEqual(["new-ticket", "o1"]);
	expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("");
	expect(
		(screen.getByLabelText("Tell us more") as HTMLTextAreaElement).value,
	).toBe("");
	expect(
		(screen.getByRole("radio", { name: "A question" }) as HTMLInputElement)
			.checked,
	).toBe(false);
});

const failed = {
	action: "contact_support",
	code: "billing.request_failed",
	params: { reason: "x" },
};
const Failing = () => {
	useProvideContactSupport(true);
	return <ErrorNotice error={failed} />;
};

async function sendFilledIn(calls: ReturnType<typeof list>) {
	fireEvent.change(screen.getByLabelText("Tell us more"), {
		target: { value: "It broke." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.some((c) => c.method === "POST")).toBe(true),
	);
	return calls.find((c) => c.method === "POST")?.body as {
		client: { last_error?: { code: string } };
	};
}

it("fills the ask box from an error once, focuses the details, then forgets it", async () => {
	const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
	const calls = list([], {
		pathname: "/en-US/support",
		state: {
			compose: {
				error_code: "billing.request_failed",
				subject: "Problem: Boom.",
				topic: "problem",
			},
			from: "/en-US/w/ws-a/projects",
		},
	});
	const subject = (await screen.findByLabelText("Subject")) as HTMLInputElement;
	expect(subject.value).toBe("Problem: Boom.");
	expect(
		(
			screen.getByRole("radio", {
				name: "Something's wrong",
			}) as HTMLInputElement
		).checked,
	).toBe(true);
	const details = screen.getByLabelText("Tell us more") as HTMLTextAreaElement;
	expect(details.value).toBe("");
	await waitFor(() => expect(document.activeElement).toBe(details));
	expect(scrolled).toHaveBeenCalled();
	await waitFor(() =>
		expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
			from: "/en-US/w/ws-a/projects",
		}),
	);
	const sent = await sendFilledIn(calls);
	expect(sent).toMatchObject({
		kind: "request",
		page_url: `${window.location.origin}/en-US/w/ws-a/projects`,
		subject: "Problem: Boom.",
		suggested_category: "problem",
	});
	expect(sent.client.last_error?.code).toBe("billing.request_failed");
});

it("an error's Contact support fills the ask box from the page it showed on", async () => {
	const calls = fakeApi((c) =>
		c.method === "POST" ? ticket({ id: "new-ticket" }) : { tickets: [] },
	);
	renderAt(
		"/en-US/w/ws-a/projects",
		<Routes>
			<Route path="/:language/w/:workspaceId/projects" element={<Failing />} />
			<Route path="/:language/support" element={<SupportRoute />} />
			<Route path="/:language/support/:ticketId" element={<Location />} />
		</Routes>,
	);
	fireEvent.click(
		await screen.findByRole("button", { name: "Contact support" }),
	);
	const subject = (await screen.findByLabelText("Subject")) as HTMLInputElement;
	expect(subject.value).toMatch(/^Problem: \S/);
	const sent = await sendFilledIn(calls);
	expect(sent).toMatchObject({
		page_url: `${window.location.origin}/en-US/w/ws-a/projects`,
		suggested_category: "problem",
	});
	expect(sent.client.last_error?.code).toBe("billing.request_failed");
});

it("a fresh error refills the ask box over what was typed", async () => {
	fakeApi(() => ({ tickets: [] }));
	renderAt(
		"/en-US/support",
		<Routes>
			<Route
				path="/:language/support"
				element={
					<>
						<Failing />
						<SupportRoute />
					</>
				}
			/>
		</Routes>,
	);
	fireEvent.change(await screen.findByLabelText("Subject"), {
		target: { value: "Mine" },
	});
	const [contact] = await screen.findAllByRole("button", {
		hidden: true,
		name: "Contact support",
	});
	fireEvent.click(contact as HTMLElement);
	await waitFor(() =>
		expect(
			(screen.getByLabelText("Subject") as HTMLInputElement).value,
		).toMatch(/^Problem: \S/),
	);
});
