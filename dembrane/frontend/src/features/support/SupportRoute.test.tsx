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
import type { CustomerMessage, CustomerTicket } from "./api";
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

const { SupportRoute } = await import("./SupportRoute");
const { SupportTicketRoute } = await import("./SupportTicketRoute");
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
	const calls = fakeApi((c) =>
		c.method === "POST" ? ticket({ id: "new-ticket" }) : { tickets },
	);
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

it("invites a first question when there are no tickets", async () => {
	list([]);
	expect(
		await screen.findByText("No tickets yet. Ask us anything, we answer here."),
	).toBeTruthy();
	expect(screen.queryByRole("button", { name: /^Resolved/ })).toBeNull();
});

it("lists each ticket with its number, the last message, place and where it started, without a status badge", async () => {
	list([ticket({ status: "waiting_on_customer" })]);
	const row = await screen.findByRole("link", { name: /Upload stuck/ });
	expect(row.getAttribute("href")).toBe(`/en-US/support/${ticket().id}`);
	expect(within(row).getByText("#12")).toBeTruthy();
	expect(within(row).getByTestId("support-last").textContent).toBe(
		"You: The upload stops at 80%.",
	);
	expect(within(row).getByTestId("support-facts").textContent).toBe(
		"Gemeente Testdorp (Testdorp) · Support page",
	);
	expect(row.textContent).not.toContain("We replied");
	expect(row.querySelector(".mantine-Badge-root")).toBeNull();
});

it("a long subject and the last message truncate on one line", async () => {
	list([ticket({ subject: "x".repeat(200) })]);
	const row = await screen.findByRole("link", { name: /xxxx/ });
	const subject = within(row).getByText(/xxxx/).closest(".mantine-Text-root");
	expect(subject?.hasAttribute("data-truncate")).toBe(true);
	expect(
		within(row).getByTestId("support-last").hasAttribute("data-truncate"),
	).toBe(true);
});

it("names who raised a teammate's ticket, and not on your own", async () => {
	list([
		ticket({ id: "t1", mine: false, requester_name: "Ada Lovelace" }),
		ticket({ id: "t2", subject: "My own" }),
	]);
	const theirs = await screen.findByRole("link", { name: /Upload stuck/ });
	expect(within(theirs).getByTestId("support-facts").textContent).toBe(
		"Gemeente Testdorp (Testdorp) · Support page · by Ada Lovelace",
	);
	expect(
		screen.getByRole("link", { name: /My own/ }).textContent,
	).not.toContain("by ");
});

it("names whoever wrote the last message: dembrane, you, a teammate", async () => {
	const last = (id: string, over: Partial<CustomerMessage>) =>
		ticket({ id, messages: [message(), message({ id: `${id}-m`, ...over })] });
	list([
		last("a", { body: "Fixed.\n\nTry again.", from: "dembrane", mine: false }),
		last("b", { body: "Still stuck." }),
		last("c", { author_name: "Ada Lovelace", body: "Me too.", mine: false }),
		last("d", { body: "Same.", mine: false }),
	]);
	await screen.findAllByTestId("support-ticket-row");
	expect(
		screen.getAllByTestId("support-last").map((x) => x.textContent),
	).toEqual([
		"dembrane: Fixed. Try again.",
		"You: Still stuck.",
		"Ada Lovelace: Me too.",
		"Someone from your team: Same.",
	]);
});

const groups = () =>
	screen.queryAllByRole("region").map((g) => [
		g.getAttribute("aria-label"),
		within(g)
			.getAllByTestId("support-ticket-row")
			.map((a) => a.getAttribute("href")),
	]);

it("groups open tickets: your turn first, then the ones we are on", async () => {
	list([
		ticket({ id: "o1", subject: "Upload stuck" }),
		ticket({ id: "o2", status: "waiting_on_customer", subject: "No audio" }),
		ticket({ id: "o3", subject: "Slow export" }),
	]);
	await screen.findByRole("link", { name: /Upload stuck/ });
	expect(groups()).toEqual([
		["Your turn", ["/en-US/support/o2"]],
		["We are on it", ["/en-US/support/o1", "/en-US/support/o3"]],
	]);
	expect(screen.getByText("Your turn").parentElement?.textContent).toBe(
		"Your turn1",
	);
});

const resolved = (over: Partial<CustomerTicket>) =>
	ticket({
		resolved_at: "2026-11-24T12:00:00.000Z",
		status: "resolved",
		...over,
	});
const shown = () =>
	screen
		.queryAllByRole("link")
		.map((a) => a.getAttribute("href"))
		.filter((href) => href?.startsWith("/en-US/support/"));
const checked = (subject: string) =>
	within(screen.getByRole("link", { name: new RegExp(subject) })).queryByTestId(
		"support-resolved-check",
	) !== null;

it("puts open tickets first and folds resolved ones away, marked", async () => {
	list([
		resolved({ id: "r1", subject: "Old export" }),
		ticket({ id: "o1", subject: "Upload stuck" }),
		resolved({ id: "r2", subject: "Login loop" }),
		ticket({ id: "o2", status: "waiting_on_customer", subject: "No audio" }),
	]);
	await screen.findByRole("link", { name: /Upload stuck/ });
	expect(shown()).toEqual(["/en-US/support/o2", "/en-US/support/o1"]);
	const fold = screen.getByRole("button", { name: "Resolved (2)" });
	expect(fold.getAttribute("aria-expanded")).toBe("false");
	fireEvent.click(fold);
	expect(fold.getAttribute("aria-expanded")).toBe("true");
	expect(shown()).toEqual([
		"/en-US/support/o2",
		"/en-US/support/o1",
		"/en-US/support/r1",
		"/en-US/support/r2",
	]);
	expect(
		["Old export", "Login loop", "Upload stuck", "No audio"].map(checked),
	).toEqual([true, true, false, false]);
});

it("says nothing is open when every ticket is resolved", async () => {
	list([resolved({ id: "r1" })]);
	expect(
		await screen.findByText(
			"No open tickets. Ask us anything, we answer here.",
		),
	).toBeTruthy();
	expect(screen.queryByText(/^No tickets yet/)).toBeNull();
	expect(shown()).toEqual([]);
	fireEvent.click(screen.getByRole("button", { name: "Resolved (1)" }));
	expect(shown()).toEqual(["/en-US/support/r1"]);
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
				<Route path=":ticketId" element={<SupportTicketRoute />} />
			</Route>
		</Routes>,
	);
}

const two = [
	ticket({ id: "t1", subject: "Upload stuck" }),
	ticket({ id: "t2", number: 13, subject: "No audio" }),
];

it("with a ticket open, keeps the list beside it and marks the open one", async () => {
	panels(two, "/en-US/support/t2");
	const conversation = await screen.findByRole("region", {
		name: "Conversation",
	});
	expect(
		await within(conversation).findByRole("heading", { name: "No audio" }),
	).toBeTruthy();
	const list = screen.getByTestId("support-list-panel");
	// The same list stays mounted and narrows to a column.
	expect(list.parentElement?.getAttribute("data-open")).toBe("true");
	const rows = await within(list).findAllByTestId("support-ticket-row");
	expect(rows.map((r) => r.getAttribute("aria-current"))).toEqual([
		null,
		"true",
	]);
	// Send is the one pill now, so New ticket steps down.
	expect(
		screen.getByTestId("support-new-ticket").getAttribute("data-variant"),
	).toBe("default");
	expect(
		(await screen.findByTestId("support-send")).getAttribute("data-variant"),
	).toBe("filled");
	await waitFor(() => expect(document.title).toBe("#13 No audio | dembrane"));
});

it("with no ticket open, the list is the page and New ticket is the pill", async () => {
	panels(two, "/en-US/support");
	await screen.findAllByTestId("support-ticket-row");
	expect(
		screen
			.getByTestId("support-list-panel")
			.parentElement?.hasAttribute("data-open"),
	).toBe(false);
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
	expect(
		screen.getByTestId("support-new-ticket").getAttribute("data-variant"),
	).toBe("filled");
	expect(document.title).toBe("Support | dembrane");
});

it("opens another ticket from the list, carrying where Support was opened from", async () => {
	panels(two, {
		pathname: "/en-US/support/t1",
		state: { back: "/en-US/o/x/overview", from: "/en-US/o/x/overview" },
	});
	fireEvent.click(await screen.findByRole("link", { name: /No audio/ }));
	expect(await screen.findByRole("heading", { name: "No audio" })).toBeTruthy();
	expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
		from: "/en-US/o/x/overview",
	});
	// From the list, the phone's Back goes to Support, not the page outside.
	expect(
		screen.getByRole("link", { name: "Support" }).getAttribute("href"),
	).toBe("/en-US/support");
});

it("unfolds Resolved when the open ticket is resolved", async () => {
	panels(
		[...two, ticket({ id: "r1", status: "resolved", subject: "Old export" })],
		"/en-US/support/r1",
	);
	const fold = await screen.findByRole("button", { name: "Resolved (1)" });
	await waitFor(() => expect(fold.getAttribute("aria-expanded")).toBe("true"));
	expect(
		screen
			.getByRole("link", { name: /Old export/ })
			.getAttribute("aria-current"),
	).toBe("true");
});

it("Esc closes the peek, keeping where Support was opened from", async () => {
	panels(two, { pathname: "/en-US/support/t1", state: { from: "/en-US/p" } });
	expect(await screen.findByTestId("support-peek")).toBeTruthy();
	fireEvent.keyDown(window, { key: "Escape" });
	await waitFor(() => expect(screen.queryByTestId("support-peek")).toBeNull());
	expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
		from: "/en-US/p",
	});
});

it("Close goes back to the whole-page list", async () => {
	panels(two, { pathname: "/en-US/support/t1", state: { from: "/en-US/p" } });
	fireEvent.click(await screen.findByRole("link", { name: "Close" }));
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	expect(
		screen
			.getByTestId("support-list-panel")
			.parentElement?.hasAttribute("data-open"),
	).toBe(false);
	expect(JSON.parse(screen.getByTestId("state").textContent ?? "")).toEqual({
		from: "/en-US/p",
	});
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
		await screen.findByRole("button", { name: "New ticket" });
		// Opening it again from Support keeps the page it came from.
		fireEvent.click(screen.getByRole("button", { name: "Support" }));
		fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
		fireEvent.click(await screen.findByRole("radio", { name: "A question" }));
		fireEvent.change(screen.getByLabelText("Subject"), {
			target: { value: "Exports" },
		});
		fireEvent.change(screen.getByLabelText("Tell us more"), {
			target: { value: "Where do I find them?" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Send" }));
		expect(await screen.findByText("/en-US/support/new-ticket")).toBeTruthy();
		await waitFor(() =>
			expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
				page_url: `${window.location.origin}/en-US/w/ws-a/projects`,
				workspace_id: "ws-a",
			}),
		);
	},
);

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

it("opens a new ticket filled in from an error once, then forgets it", async () => {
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
	expect(
		(screen.getByLabelText("Tell us more") as HTMLTextAreaElement).value,
	).toBe("");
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

it("an error's Contact support opens that form from the page it showed on", async () => {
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

it("a fresh error's form replaces one already open", async () => {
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
	fireEvent.click(await screen.findByRole("button", { name: "New ticket" }));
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
