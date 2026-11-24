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
import type { CustomerTicket } from "./api";
import {
	type Call,
	fakeApi,
	message,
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
	answer: (c: Call) => unknown = (c) =>
		c.method === "PATCH" ? { ...t, private: !t.private } : t,
) {
	const calls = fakeApi(answer);
	renderAt(
		`/en-US/support/${t.id}`,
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

it("marks an open ticket as solved", async () => {
	const calls = show(ticket());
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

it("lets the requester make the ticket private", async () => {
	const calls = show(ticket());
	await thread();
	expect(
		screen.getByText("You, your admins and dembrane can see this ticket."),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("radio", { name: /^Private/ }));
	await waitFor(() =>
		expect(calls.at(-1)).toMatchObject({
			body: { private: true },
			method: "PATCH",
			path: `/v2/support/tickets/${ticket().id}`,
		}),
	);
});

it("shows only the label to someone who cannot change who sees it", async () => {
	show(ticket({ can_change_privacy: false, mine: false }));
	await thread();
	expect(screen.getByText("Shared")).toBeTruthy();
	expect(screen.queryByRole("radio")).toBeNull();
	expect(
		screen.queryByText("You, your admins and dembrane can see this ticket."),
	).toBeNull();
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
