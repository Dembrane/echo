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
	type InitialEntry,
	Link,
	Route,
	Routes,
	useLocation,
} from "react-router";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import type { CustomerTicket } from "./api";
import {
	type Call,
	fakeApi,
	message,
	REQUESTER_ID,
	renderAt,
	setupDom,
	ticket,
} from "./testing";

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
vi.mock("@/hooks/useV2Me", async (real) => ({
	...(await real<object>()),
	useV2Me: () => ({ data: { directus_user_id: REQUESTER_ID } }),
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
afterEach(() => {
	cleanup();
	sessionStorage.clear();
	emitAuthCacheBoundary();
});

// The page a ticket opens on in these tests, with the way to write another.
const Location = () => (
	<>
		<output>{useLocation().pathname}</output>
		<Link to="/en-US/support/new">Write another</Link>
	</>
);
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
	const page = (
		<>
			<Help />
			<SupportRoute />
			<State />
		</>
	);
	renderAt(
		url,
		<Routes>
			<Route path="/:language/w/:workspaceId/projects" element={<Help />} />
			<Route path="/:language/support" element={page} />
			{/* Before :ticketId, as the app registers it. */}
			<Route path="/:language/support/new" element={page} />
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

it("a first-time visitor writes the ticket on the list page itself", async () => {
	list([]);
	expect(
		await screen.findByRole("region", { name: "New ticket" }),
	).toBeTruthy();
	expect(screen.getByLabelText("Subject")).toBeTruthy();
	// No empty table, no tabs, and nothing to press to reach the form.
	expect(screen.queryByTestId("support-ticket-row")).toBeNull();
	expect(screen.queryByRole("tab")).toBeNull();
	expect(screen.queryByRole("textbox", { name: "Search tickets" })).toBeNull();
	expect(screen.queryByRole("link", { name: /New ticket/ })).toBeNull();
	expect(screen.queryByRole("link", { name: "Cancel" })).toBeNull();
});

it("New ticket is a page of its own, with the way back", async () => {
	list([ticket({ id: "o1", subject: "Upload stuck" })], "/en-US/support");
	fireEvent.click(await screen.findByRole("link", { name: "New ticket" }));
	const crumbs = await screen.findByRole("navigation", {
		name: "Support pages",
	});
	expect(crumbs.textContent).toBe("Support\u203aNew ticket");
	expect(screen.getByRole("heading", { name: "New ticket" })).toBeTruthy();
	fireEvent.click(screen.getByRole("link", { name: "Cancel" }));
	expect(await screen.findByTestId("support-ticket-row")).toBeTruthy();
});

it("no side column: no who-can-see and no open tickets card", async () => {
	list([ticket({ id: "o1", subject: "Upload stuck" })], "/en-US/support/new");
	await screen.findByRole("region", { name: "New ticket" });
	expect(screen.queryByRole("complementary")).toBeNull();
	expect(screen.queryByText(/Who can see it/)).toBeNull();
	expect(screen.queryByText(/Upload stuck/)).toBeNull();
	// Nothing worth naming goes along from here, so no ⓘ either.
	expect(screen.queryByRole("button", { name: "What we send" })).toBeNull();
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
	// Answered opened first, as something waits on the person; Open holds both.
	fireEvent.click(tab(/^Open/));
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

it("tabs count the person's open, answered and resolved tickets and their team's; Answered shows first when something waits", async () => {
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
	expect(tab(/^Answered/).getAttribute("aria-selected")).toBe("true");
	expect(rows()).toEqual(["o2"]);
	fireEvent.click(tab(/^Open/));
	expect(rows()).toEqual(["o1", "o2"]);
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
	const search = screen.getByRole("textbox", { name: "Search tickets" });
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
	fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
	expect((search as HTMLInputElement).value).toBe("");
	expect(rows()).toEqual(["r1"]);
	expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
});

const ours = (body: string, id = "ours") =>
	message({ body, from: "dembrane", id, mine: false });

it("with something waiting on the person, Answered opens first and its count is in the action colour", async () => {
	list([
		ticket({
			id: "w1",
			messages: [message(), ours("Which browser?")],
			status: "waiting_on_customer",
			subject: "Export",
		}),
		ticket({ id: "o1", subject: "Waiting on us" }),
	]);
	await screen.findAllByTestId("support-ticket-row");
	expect(tab(/^Answered/).getAttribute("aria-selected")).toBe("true");
	expect(rows()).toEqual(["w1"]);
	expect(tab(/^Answered/).querySelector("[data-hot]")?.textContent).toBe("1");
	expect(screen.queryByRole("region", { name: "Needs your reply" })).toBeNull();
});

it("with nothing waiting on the person, Open opens first and no count is marked", async () => {
	list([ticket({ id: "o1" }), resolved({ id: "r1" })]);
	await screen.findAllByTestId("support-ticket-row");
	expect(tab(/^Open/).getAttribute("aria-selected")).toBe("true");
	expect(document.querySelector("[data-hot]")).toBeNull();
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
				<Route path="new" />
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
	expect(await screen.findByRole("heading", { name: "No audio" })).toBeTruthy();
	expect(screen.queryByTestId("support-ticket-row")).toBeNull();
	expect(screen.queryByRole("region", { name: "New ticket" })).toBeNull();
	expect(
		(await screen.findByTestId("support-send")).getAttribute("data-variant"),
	).toBe("filled");
	await waitFor(() => expect(document.title).toBe("#13 No audio | dembrane"));
});

it("with no ticket open the list is the page; New ticket leads to the form, Send its pill", async () => {
	panels(two, "/en-US/support");
	await screen.findAllByTestId("support-ticket-row");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
	expect(screen.queryByRole("region", { name: "New ticket" })).toBeNull();
	expect(document.title).toBe("Support | dembrane");
	fireEvent.click(screen.getByRole("link", { name: "New ticket" }));
	await screen.findByRole("region", { name: "New ticket" });
	expect(screen.queryByTestId("support-ticket-row")).toBeNull();
	expect(
		screen.getByTestId("support-ask-send").getAttribute("data-variant"),
	).toBe("filled");
	await waitFor(() => expect(document.title).toBe("New ticket | dembrane"));
});

it("opens a ticket from the list, carrying where Support was opened from", async () => {
	panels(two, {
		pathname: "/en-US/support",
		state: { from: "/en-US/o/x/overview" },
	});
	fireEvent.click(await screen.findByRole("link", { name: /No audio/ }));
	expect(await screen.findByRole("heading", { name: "No audio" })).toBeTruthy();
	expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
		from: "/en-US/o/x/overview",
	});
	// From the list, Back goes to Support, not the page outside.
	expect(
		screen.getByRole("link", { name: "Support" }).getAttribute("href"),
	).toBe("/en-US/support");
});

it("New ticket carries where Support was opened from, even after a visit to a ticket", async () => {
	panels(two, {
		pathname: "/en-US/support",
		state: { from: "/en-US/o/x/overview" },
	});
	fireEvent.click(await screen.findByRole("link", { name: /No audio/ }));
	await screen.findByRole("heading", { name: "No audio" });
	fireEvent.click(screen.getByRole("link", { name: "Support" }));
	fireEvent.click(await screen.findByRole("link", { name: "New ticket" }));
	await screen.findByRole("region", { name: "New ticket" });
	expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
		from: "/en-US/o/x/overview",
	});
});

it("back from a ticket lands on the tab the person was on, with their search", async () => {
	panels(
		[
			...two,
			ticket({
				id: "a1",
				status: "waiting_on_customer",
				subject: "Answered one",
			}),
		],
		"/en-US/support",
	);
	await screen.findAllByTestId("support-ticket-row");
	// Something waits, so the list opens on Answered; the person moves to Open.
	fireEvent.click(tab(/^Open/));
	fireEvent.change(screen.getByRole("textbox", { name: "Search tickets" }), {
		target: { value: "Answered" },
	});
	fireEvent.click(await screen.findByRole("link", { name: /Answered one/ }));
	await screen.findByRole("heading", { name: "Answered one" });
	fireEvent.click(screen.getByRole("link", { name: "Support" }));
	// Not the tab that holds the ticket: the one it was opened from.
	await waitFor(() =>
		expect(tab(/^Open/).getAttribute("aria-selected")).toBe("true"),
	);
	expect(
		(
			screen.getByRole("textbox", {
				name: "Search tickets",
			}) as HTMLInputElement
		).value,
	).toBe("Answered");
	expect(
		screen
			.getByRole("link", { name: /Answered one/ })
			.getAttribute("aria-current"),
	).toBe("true");
});

it("the ticket just read is marked, and the way back leaves the list where it was", async () => {
	panels(
		[...two, ticket({ id: "r1", status: "resolved", subject: "Old export" })],
		{ pathname: "/en-US/support/r1", state: { from: "/en-US/p" } },
	);
	fireEvent.click(await screen.findByRole("link", { name: "Support" }));
	await screen.findAllByTestId("support-ticket-row");
	// Opened from outside the list: the list keeps its own first tab.
	expect(tab(/^Open/).getAttribute("aria-selected")).toBe("true");
	expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
		from: "/en-US/p",
	});
	fireEvent.click(tab(/^Resolved/));
	expect(
		screen
			.getByRole("link", { name: /Old export/ })
			.getAttribute("aria-current"),
	).toBe("true");
});

it("reading an unread reply does not move the tab under the person", async () => {
	const unread = ticket({
		id: "u1",
		resolved_at: "2026-11-30T10:00:00Z",
		status: "resolved",
		subject: "Old export",
		unread: true,
	});
	fakeApi((c) => {
		const id = c.path.split("/").at(-1);
		if (id === "u1") {
			// Opening it reads the reply, as the API does.
			unread.unread = false;
			return unread;
		}
		return { tickets: [...two, unread] };
	});
	renderAt(
		"/en-US/support",
		<Routes>
			<Route path="/:language/support" element={<SupportRoute />}>
				<Route index />
				<Route path=":ticketId" />
			</Route>
		</Routes>,
	);
	await screen.findAllByTestId("support-ticket-row");
	// The unread reply sits on Resolved, so the list opens there unasked.
	expect(tab(/Resolved/).getAttribute("aria-selected")).toBe("true");
	fireEvent.click(await screen.findByRole("link", { name: /Old export/ }));
	await screen.findByRole("heading", { name: "Old export" });
	fireEvent.click(screen.getByRole("link", { name: "Support" }));
	await screen.findAllByTestId("support-ticket-row");
	await waitFor(() =>
		expect(tab(/Resolved/).getAttribute("aria-selected")).toBe("true"),
	);
});

it("a half-written ticket survives a look at the list and at another ticket", async () => {
	panels(two, "/en-US/support/new");
	fireEvent.change(await screen.findByLabelText("Subject"), {
		target: { value: "Half" },
	});
	fireEvent.click(screen.getByRole("link", { name: "Cancel" }));
	fireEvent.click(await screen.findByRole("link", { name: /No audio/ }));
	fireEvent.click(await screen.findByRole("link", { name: "Support" }));
	fireEvent.click(await screen.findByRole("link", { name: "New ticket" }));
	await waitFor(() =>
		expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
			"Half",
		),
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
		fireEvent.change(screen.getByLabelText("Details"), {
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

it("sending opens the new ticket's page with a toast, and leaves an empty form behind", async () => {
	list(
		[
			resolved({ id: "r1", subject: "Old export" }),
			ticket({ id: "o1", subject: "Upload stuck" }),
		],
		"/en-US/support/new",
	);
	await screen.findByRole("region", { name: "New ticket" });
	fireEvent.click(screen.getByRole("radio", { name: "A question" }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Raised" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Where?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(toastSuccess).toHaveBeenCalledWith("Ticket #99 sent."),
	);
	expect(await screen.findByText("/en-US/support/new-ticket")).toBeTruthy();
	// Writing another starts from nothing.
	fireEvent.click(screen.getByRole("link", { name: "Write another" }));
	await screen.findByRole("region", { name: "New ticket" });
	expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("");
	expect((screen.getByLabelText("Details") as HTMLTextAreaElement).value).toBe(
		"",
	);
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
	fireEvent.change(screen.getByLabelText("Details"), {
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
		pathname: "/en-US/support/new",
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
				name: "Something seems wrong",
			}) as HTMLInputElement
		).checked,
	).toBe(true);
	const details = screen.getByLabelText("Details") as HTMLTextAreaElement;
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
			<Route path="/:language/support/new" element={<SupportRoute />} />
			<Route path="/:language/support/:ticketId" element={<Location />} />
		</Routes>,
	);
	fireEvent.click(
		await screen.findByRole("button", { name: "Contact support" }),
	);
	const subject = (await screen.findByLabelText("Subject")) as HTMLInputElement;
	expect(subject.value).toMatch(/^Problem: \S/);
	// It opened the New ticket page, not the list.
	expect(screen.getByRole("heading", { name: "New ticket" })).toBeTruthy();
	const sent = await sendFilledIn(calls);
	expect(sent).toMatchObject({
		page_url: `${window.location.origin}/en-US/w/ws-a/projects`,
		suggested_category: "problem",
	});
	expect(sent.client.last_error?.code).toBe("billing.request_failed");
});

it("an error's Contact support on Support keeps what was typed, adds only what is missing, and carries the error", async () => {
	const calls = fakeApi((c) =>
		c.method === "POST" ? ticket({ id: "new-ticket" }) : { tickets: [] },
	);
	const page = (
		<>
			<Failing />
			<SupportRoute />
		</>
	);
	renderAt(
		"/en-US/support",
		<Routes>
			<Route path="/:language/support" element={page} />
			<Route path="/:language/support/new" element={page} />
			<Route path="/:language/support/:ticketId" element={<Location />} />
		</Routes>,
	);
	fireEvent.change(await screen.findByLabelText("Subject"), {
		target: { value: "Mine" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Half written." },
	});
	const [contact] = await screen.findAllByRole("button", {
		hidden: true,
		name: "Contact support",
	});
	fireEvent.click(contact as HTMLElement);
	const wrong = screen.getByRole("radio", {
		name: "Something seems wrong",
	}) as HTMLInputElement;
	await waitFor(() => expect(wrong.checked).toBe(true));
	expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
		"Mine",
	);
	const details = screen.getByLabelText("Details") as HTMLTextAreaElement;
	expect(details.value).toBe("Half written.");
	await waitFor(() => expect(document.activeElement).toBe(details));
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
			body: "Half written.",
			client: { last_error: { code: "billing.request_failed" } },
			subject: "Mine",
		}),
	);
});

const ContactSupport = () => {
	useProvideContactSupport(true);
	return null;
};

it("on Support, the ask box's own failure keeps what was written and offers Try again, not Contact support", async () => {
	let failed = false;
	const calls = fakeApi((c) => {
		if (c.method !== "POST") return { tickets: [] };
		if (failed) return ticket({ id: "new-ticket", number: 99 });
		failed = true;
		return new Response(JSON.stringify({ detail: "boom" }), { status: 500 });
	});
	renderAt(
		"/en-US/support",
		<Routes>
			<Route
				path="/:language/support"
				element={
					<>
						<ContactSupport />
						<SupportRoute />
					</>
				}
			/>
		</Routes>,
	);
	fireEvent.click(await screen.findByRole("radio", { name: "A question" }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Exports" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Where do I find them?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	const box = screen.getByRole("region", { name: "New ticket" });
	const notice = await within(box).findByRole("alert");
	expect(within(notice).queryByText("Contact support")).toBeNull();
	fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
	await waitFor(() =>
		expect(toastSuccess).toHaveBeenCalledWith("Ticket #99 sent."),
	);
	const [first, again] = calls
		.filter((c) => c.method === "POST")
		.map((c) => c.body as { id: string; subject: string; body: string });
	expect(again).toMatchObject({
		body: "Where do I find them?",
		id: first?.id,
		subject: "Exports",
	});
});

it("a new ticket after one was sent is a new draft with its own id", async () => {
	const calls = list([], "/en-US/support/new");
	const send = async (subject: string) => {
		fireEvent.click(await screen.findByRole("radio", { name: "A question" }));
		fireEvent.change(screen.getByLabelText("Subject"), {
			target: { value: subject },
		});
		fireEvent.change(screen.getByLabelText("Details"), {
			target: { value: "Where?" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Send" }));
		// The ticket's page opens; writing another starts from nothing.
		fireEvent.click(await screen.findByRole("link", { name: "Write another" }));
		await waitFor(() =>
			expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
				"",
			),
		);
	};
	await send("First");
	await send("Second");
	const ids = calls
		.filter((c) => c.method === "POST")
		.map((c) => (c.body as { id: string }).id);
	expect(ids).toHaveLength(2);
	expect(new Set(ids).size).toBe(2);
});

// Pages of tickets as the API gives them: newest first, `next` naming the page after.
function paged(pages: CustomerTicket[][]) {
	const calls = fakeApi((c) => {
		const before = new URLSearchParams(c.path.split("?")[1]).get("before");
		const at = before ? Number(before) : 0;
		return {
			more: at + 1 < pages.length,
			next: at + 1 < pages.length ? String(at + 1) : null,
			tickets: pages[at] ?? [],
		};
	});
	renderAt(
		"/en-US/support",
		<Routes>
			<Route path="/:language/support" element={<SupportRoute />} />
		</Routes>,
	);
	return calls;
}
const many = (from: number, n: number) =>
	Array.from({ length: n }, (_, i) =>
		ticket({ id: `t${from + i}`, number: 1000 - from - i }),
	);

it("Show more at the end of the list brings the next page of tickets, each once", async () => {
	const first = many(0, 100);
	// A ticket that moved up between pages comes back on the next one too.
	const calls = paged([first, [first[99] as CustomerTicket, ...many(100, 3)]]);
	await screen.findAllByTestId("support-ticket-row");
	expect(rows()).toHaveLength(100);
	expect(screen.queryByText(/most recent tickets/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Show more" }));
	await waitFor(() => expect(rows()).toHaveLength(103));
	expect(new Set(rows()).size).toBe(103);
	expect(calls.map((c) => c.path)).toContain("/v2/support/tickets?before=1");
	expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("offers no Show more when every ticket is shown", async () => {
	paged([[ticket({ id: "o1" })]]);
	await screen.findAllByTestId("support-ticket-row");
	expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("a search reaches tickets on older pages by itself before saying nothing matches", async () => {
	const calls = paged([
		many(0, 100),
		[ticket({ id: "old", number: 4000, subject: "Old" })],
	]);
	await screen.findAllByTestId("support-ticket-row");
	const pages = () => calls.filter((c) => c.path.includes("before=")).length;
	expect(pages()).toBe(0);
	fireEvent.change(screen.getByRole("textbox", { name: "Search tickets" }), {
		target: { value: "#4000" },
	});
	await waitFor(() => expect(rows()).toEqual(["old"]));
	expect(pages()).toBe(1);
	fireEvent.change(screen.getByRole("textbox", { name: "Search tickets" }), {
		target: { value: "nothing like it" },
	});
	expect(await screen.findByText("No tickets match your search.")).toBeTruthy();
	expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("an empty tab asks for no older pages once every open ticket is shown", async () => {
	const calls = paged([
		[
			ticket({ id: "o1" }),
			ticket({
				id: "done",
				resolved_at: "2026-11-01T10:00:00Z",
				status: "resolved",
			}),
		],
		many(100, 3),
	]);
	await screen.findAllByTestId("support-ticket-row");
	fireEvent.click(tab(/^Answered/));
	expect(await screen.findByText("Nothing waits on you.")).toBeTruthy();
	await new Promise((r) => setTimeout(r, 50));
	expect(calls.filter((c) => c.path.includes("before=")).length).toBe(0);
});

it("tab counts say when older pages may hold more", async () => {
	paged([
		many(0, 100),
		[
			ticket({
				id: "done",
				resolved_at: "2026-11-01T10:00:00Z",
				status: "resolved",
			}),
		],
	]);
	await screen.findAllByTestId("support-ticket-row");
	expect(tab(/^Open/).textContent).toContain("100+");
	expect(tab(/^Resolved/).textContent).toContain("0+");
	fireEvent.click(screen.getByRole("button", { name: "Show more" }));
	await waitFor(() => expect(tab(/^Resolved/).textContent).toMatch(/1$/));
	expect(tab(/^Open/).textContent).toMatch(/100$/);
});

it("an unread reply on a resolved ticket opens the list on Resolved, its tab marked", async () => {
	const answered = ticket({
		id: "r1",
		messages: [
			message(),
			message({ body: "Done.", from: "dembrane", id: "m2", mine: false }),
		],
		resolved_at: "2026-11-30T10:00:00Z",
		status: "resolved",
		subject: "Export fixed",
		unread: true,
	});
	fakeApi((c: Call) =>
		c.path === "/v2/support/summary"
			? { unread: 1, waiting_on_you: 0 }
			: {
					more: false,
					next: null,
					tickets: [ticket({ id: "o1", subject: "Still open" }), answered],
				},
	);
	renderAt(
		"/en-US/support",
		<Routes>
			<Route path="/:language/support" element={<SupportRoute />} />
		</Routes>,
	);
	const row = await screen.findByRole("link", { name: /Export fixed/ });
	expect(within(row).getByTestId("support-unread")).toBeTruthy();
	expect(tab(/Resolved/).getAttribute("aria-selected")).toBe("true");
	// Picking another tab leaves the mark on the one holding the reply.
	fireEvent.click(tab(/Open/));
	expect(screen.queryByRole("link", { name: /Export fixed/ })).toBeNull();
	expect(screen.getByTestId("support-tab-unread-resolved")).toBeTruthy();
	expect(screen.queryByTestId("support-tab-unread-open")).toBeNull();
});

it("an unread reply on an older page is brought into the list", async () => {
	const unread = ticket({
		id: "far",
		number: 7,
		resolved_at: "2026-01-01T10:00:00Z",
		status: "resolved",
		subject: "Far back",
		unread: true,
	});
	const pages = [many(0, 100), many(100, 100), [unread]];
	fakeApi((c: Call) => {
		if (c.path === "/v2/support/summary")
			return { unread: 1, waiting_on_you: 0 };
		const at = Number(
			new URLSearchParams(c.path.split("?")[1]).get("before") ?? 0,
		);
		return {
			more: at + 1 < pages.length,
			next: at + 1 < pages.length ? String(at + 1) : null,
			tickets: pages[at] ?? [],
		};
	});
	renderAt(
		"/en-US/support",
		<Routes>
			<Route path="/:language/support" element={<SupportRoute />} />
		</Routes>,
	);
	// Two hundred rows draw first: slow under a loaded test run.
	const row = await screen.findByRole(
		"link",
		{ name: /Far back/ },
		{ timeout: 10_000 },
	);
	expect(within(row).getByTestId("support-unread")).toBeTruthy();
}, 20_000);

it("a reply not yet opened marks its row and the Support badge; opening the ticket clears both", async () => {
	const unread = ticket({
		id: "u1",
		messages: [
			message(),
			message({ body: "Fixed now.", from: "dembrane", id: "m2", mine: false }),
		],
		status: "waiting_on_customer",
		subject: "Upload stuck",
		unread: true,
	});
	const read = ticket({ id: "r1", number: 13, subject: "Invoice" });
	let seen = false;
	const now = () => [{ ...unread, unread: !seen }, read];
	const calls = fakeApi((c: Call) => {
		if (c.path === "/v2/support/summary")
			return { unread: seen ? 0 : 1, waiting_on_you: 1 };
		if (c.path === "/v2/support/tickets/u1") {
			seen = true;
			return now()[0];
		}
		return { more: false, next: null, tickets: now() };
	});
	renderAt(
		"/en-US/support",
		<Routes>
			<Route
				path="/:language/support"
				element={
					<>
						<HelpBlock />
						<SupportRoute />
					</>
				}
			>
				<Route index />
				<Route path=":ticketId" />
			</Route>
		</Routes>,
	);
	const support = () => screen.getByRole("button", { name: /^Support/ });
	await waitFor(() => expect(within(support()).getByText("1")).toBeTruthy());
	const row = await screen.findByRole("link", { name: /Upload stuck/ });
	expect(within(row).getByTestId("support-unread")).toBeTruthy();
	expect(row.textContent).toContain("New reply");
	fireEvent.click(tab(/Open/));
	expect(
		within(screen.getByRole("link", { name: /Invoice/ })).queryByTestId(
			"support-unread",
		),
	).toBeNull();
	const summaries = () =>
		calls.filter((c) => c.path === "/v2/support/summary").length;
	const before = summaries();
	fireEvent.click(screen.getByRole("link", { name: /Upload stuck/ }));
	await screen.findByRole("heading", { name: "Upload stuck" });
	await waitFor(() => expect(summaries()).toBeGreaterThan(before));
	await waitFor(() => expect(support().textContent).toBe("Support"));
	fireEvent.click(screen.getByRole("link", { name: "Support" }));
	const back = await screen.findByRole("link", { name: /Upload stuck/ });
	await waitFor(() =>
		expect(within(back).queryByTestId("support-unread")).toBeNull(),
	);
});

it("words typed while the ticket is on its way are in the box once it lands", async () => {
	let land: (t: CustomerTicket) => void = () => {};
	const calls = fakeApi((c: Call) =>
		c.method === "POST"
			? new Promise((r) => {
					land = r;
				})
			: { more: false, next: null, tickets: [] },
	);
	renderAt(
		"/en-US/support/new",
		<Routes>
			<Route path="/:language/support" element={<SupportRoute />} />
			<Route path="/:language/support/new" element={<SupportRoute />} />
			<Route path="/:language/support/:ticketId" element={<Location />} />
		</Routes>,
	);
	fireEvent.click(await screen.findByRole("radio", { name: "A question" }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Exports" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Where?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(calls.some((c) => c.method === "POST")).toBe(true),
	);
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Where? And can I filter them?" },
	});
	await act(async () => {
		land(ticket({ id: "t-sent", number: 99, subject: "Exports" }));
		await new Promise((r) => setTimeout(r, 20));
	});
	await waitFor(() =>
		expect(toastSuccess).toHaveBeenCalledWith("Ticket #99 sent."),
	);
	// The ticket's page opened; what was typed since is still in the form.
	fireEvent.click(await screen.findByRole("link", { name: "Write another" }));
	expect((screen.getByLabelText("Details") as HTMLTextAreaElement).value).toBe(
		"Where? And can I filter them?",
	);
	expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe(
		"Exports",
	);
});

it("an edited resend of a ticket that did reach us says so, shows it, and sends the edit as a new ticket", async () => {
	let shown: CustomerTicket[] = [];
	let posts = 0;
	const calls = fakeApi((c) => {
		if (c.method === "GET") return { tickets: shown };
		posts += 1;
		if (posts === 1) {
			// It landed, but the answer never came back.
			shown = [ticket({ id: "first", number: 98, subject: "Exports" })];
			return new Response(JSON.stringify({ detail: "boom" }), { status: 502 });
		}
		if (posts === 2)
			return new Response(
				JSON.stringify({ action: "none", code: "support.duplicate_id" }),
				{ status: 409 },
			);
		const raised = ticket({ id: "second", number: 99, subject: "Exports" });
		shown = [raised, ...shown];
		return raised;
	});
	renderAt(
		"/en-US/support/new",
		<Routes>
			<Route path="/:language/support" element={<SupportRoute />} />
			<Route path="/:language/support/new" element={<SupportRoute />} />
			<Route path="/:language/support/:ticketId" element={<Location />} />
		</Routes>,
	);
	await screen.findByRole("region", { name: "New ticket" });
	fireEvent.click(screen.getByRole("radio", { name: "A question" }));
	fireEvent.change(screen.getByLabelText("Subject"), {
		target: { value: "Exports" },
	});
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Where?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await screen.findByRole("alert");
	fireEvent.change(screen.getByLabelText("Details"), {
		target: { value: "Where are they?" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(
		await screen.findByText(
			"We got your earlier version of this ticket. Send again to send this version as a new ticket.",
		),
	).toBeTruthy();
	// The ticket it did land as now drops down from the subject.
	fireEvent.focus(screen.getByLabelText("Subject"));
	await waitFor(() =>
		expect(screen.getByRole("option").textContent).toContain("#98 Exports"),
	);
	expect((screen.getByLabelText("Details") as HTMLTextAreaElement).value).toBe(
		"Where are they?",
	);
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	await waitFor(() =>
		expect(toastSuccess).toHaveBeenCalledWith("Ticket #99 sent."),
	);
	const [first, edited, again] = calls
		.filter((c) => c.method === "POST")
		.map((c) => c.body as { id: string; body: string });
	expect(edited?.id).toBe(first?.id);
	expect(again?.body).toBe("Where are they?");
	expect(again?.id).not.toBe(first?.id);
});

it("each tab controls a panel that is there, shown or not", async () => {
	list([ticket({ id: "o1" }), resolved({ id: "r1" }), teammate({ id: "m1" })]);
	await screen.findAllByTestId("support-ticket-row");
	const tabs = screen.getAllByRole("tab");
	expect(tabs).toHaveLength(4);
	for (const t of tabs) {
		const panel = document.getElementById(
			t.getAttribute("aria-controls") ?? "",
		);
		expect(panel?.getAttribute("role")).toBe("tabpanel");
	}
	expect(rows()).toEqual(["o1"]);
});
