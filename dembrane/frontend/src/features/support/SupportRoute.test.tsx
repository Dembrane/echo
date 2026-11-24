// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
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
});

it("lists each ticket with its number, place, status and who sees it", async () => {
	list([ticket({ private: true, status: "waiting_on_customer" })]);
	const row = await screen.findByRole("link", { name: /Upload stuck/ });
	expect(row.getAttribute("href")).toBe(`/en-US/support/${ticket().id}`);
	for (const text of ["#12", "Gemeente Testdorp", "We replied", "Private"])
		expect(row.textContent).toContain(text);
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
