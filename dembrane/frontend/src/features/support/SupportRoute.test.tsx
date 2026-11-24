// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { CustomerTicket } from "./api";
import { fakeApi, renderAt, setupDom, ticket } from "./testing";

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

function list(
	tickets: CustomerTicket[],
	url = "/en-US/support",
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

it("lists each ticket with its number, place, where it started and status", async () => {
	list([ticket({ status: "waiting_on_customer" })]);
	const row = await screen.findByRole("link", { name: /Upload stuck/ });
	expect(row.getAttribute("href")).toBe(`/en-US/support/${ticket().id}`);
	for (const text of [
		"#12",
		"Gemeente Testdorp (Testdorp) · Support page",
		"We replied",
	])
		expect(row.textContent).toContain(text);
});

it("names who raised a teammate's ticket, and not on your own", async () => {
	list([
		ticket({ id: "t1", mine: false, requester_name: "Ada Lovelace" }),
		ticket({ id: "t2", subject: "My own" }),
	]);
	const theirs = await screen.findByRole("link", { name: /Upload stuck/ });
	expect(theirs.textContent).toContain("Support page · by Ada Lovelace ·");
	expect(
		screen.getByRole("link", { name: /My own/ }).textContent,
	).not.toContain("by ");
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
	expect(shown()).toEqual(["/en-US/support/o1", "/en-US/support/o2"]);
	const fold = screen.getByRole("button", { name: "Resolved (2)" });
	expect(fold.getAttribute("aria-expanded")).toBe("false");
	fireEvent.click(fold);
	expect(fold.getAttribute("aria-expanded")).toBe("true");
	expect(shown()).toEqual([
		"/en-US/support/o1",
		"/en-US/support/o2",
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
