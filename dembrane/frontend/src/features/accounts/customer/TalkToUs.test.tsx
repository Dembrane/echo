// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	fakeApi,
	message,
	renderAt,
	setupDom,
	ticket,
} from "@/features/support/testing";

vi.mock("@/components/feedback/ReportIssueModal", () => ({
	ReportIssueModal: () => null,
}));
vi.mock("@/components/common/UserAvatar", () => ({
	PersonAvatar: () => null,
	UserAvatar: () => null,
}));

const { TalkToUs } = await import("./TalkToUs");

beforeAll(setupDom);
afterEach(cleanup);

const ORG = "0199a1bd-0000-7000-8000-0000000000c1";
const OTHER = "0199a1bd-0000-7000-8000-0000000000c2";

const render = () =>
	renderAt(
		"/en-US/o/x",
		<Routes>
			<Route path="/:language/o/x" element={<TalkToUs orgId={ORG} />} />
		</Routes>,
	);

const supportLinks = () =>
	screen
		.queryAllByRole("link")
		.map((a) => a.getAttribute("href"))
		.filter((href) => href?.startsWith("/en-US/support/"));

const question = (n: number, extra = {}) =>
	ticket({
		id: `t-q${n}`,
		number: n,
		scope: "account",
		source: "accounts",
		subject: `Question ${n}`,
		workspace: null,
		...extra,
	});

it("lists this account's recent conversations, open first, and links to Support for the rest", async () => {
	fakeApi(() => ({
		tickets: [
			ticket({ id: "t-ws", number: 1, subject: "Upload stuck" }),
			question(2, {
				resolved_at: "2026-11-24T12:00:00.000Z",
				status: "resolved",
				updated_at: "2026-11-24T12:00:00.000Z",
			}),
			question(3),
			ticket({
				id: "t-other",
				number: 4,
				org: { id: OTHER, name: "Elsewhere" },
				subject: "Other org",
			}),
			ticket({
				id: "t-loose",
				number: 5,
				org: null,
				scope: "unplaced",
				subject: "No org",
				workspace: null,
			}),
		],
	}));
	render();
	await screen.findByRole("link", { name: /Question 3/ });
	expect(supportLinks()).toEqual([
		"/en-US/support/t-q3",
		"/en-US/support/t-q2",
	]);
	const all = screen.getByTestId("all-tickets");
	expect(all.textContent).toBe("All tickets (2 open)");
	expect(all.getAttribute("href")).toBe("/en-US/support");
});

it("previews the last message, naming dembrane when we spoke last", async () => {
	fakeApi(() => ({
		tickets: [
			question(1, {
				messages: [
					message(),
					message({
						body: "Yes,\nper quarter works.",
						from: "dembrane",
						mine: false,
					}),
				],
				status: "waiting_on_customer",
			}),
		],
	}));
	render();
	expect(
		await screen.findByText("dembrane: Yes, per quarter works."),
	).toBeTruthy();
});

it("shows at most three conversations", async () => {
	fakeApi(() => ({ tickets: [1, 2, 3, 4].map((n) => question(n)) }));
	render();
	await screen.findByRole("link", { name: /Question 1/ });
	expect(supportLinks()).toHaveLength(3);
	expect(screen.getByTestId("all-tickets").textContent).toBe(
		"All tickets (4 open)",
	);
});

it("links to Support without a count when nothing is open", async () => {
	fakeApi(() => ({
		tickets: [
			ticket({ resolved_at: "2026-11-24T12:00:00.000Z", status: "resolved" }),
		],
	}));
	render();
	const all = await screen.findByTestId("all-tickets");
	expect(all.textContent).toBe("All tickets");
	expect(screen.queryByTestId("recent")).toBeNull();
});

it("has no Support link when every ticket is already listed", async () => {
	fakeApi(() => ({ tickets: [question(1)] }));
	render();
	await screen.findByRole("link", { name: /Question 1/ });
	expect(screen.queryByTestId("all-tickets")).toBeNull();
});

it("leaves out Recent conversations when there are none", async () => {
	const calls = fakeApi(() => ({ tickets: [ticket({ org: null })] }));
	render();
	await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
	expect(screen.getByTestId("ask-question")).toBeTruthy();
	expect(screen.getByTestId("give-feedback")).toBeTruthy();
	expect(screen.queryByTestId("recent")).toBeNull();
	expect(screen.queryAllByRole("link")).toEqual([]);
});

it("asks in a dialog, then marks the new conversation in Recent", async () => {
	const NEW = "0199a1bd-0000-7000-8000-0000000000f1";
	let sent = false;
	const calls = fakeApi((call) => {
		if (call.method === "POST") {
			sent = true;
			return {
				created_at: "2026-11-25T10:00:00.000Z",
				id: NEW,
				messages: [],
				resolved_at: null,
				status: "waiting_on_dembrane",
				subject: "Invoices",
				updated_at: "2026-11-25T10:00:00.000Z",
			};
		}
		return {
			tickets: sent ? [question(9, { id: NEW, subject: "Invoices" })] : [],
		};
	});
	render();
	fireEvent.click(await screen.findByTestId("ask-question"));
	fireEvent.change(await screen.findByTestId("question-subject"), {
		target: { value: "Invoices" },
	});
	fireEvent.change(screen.getByTestId("question-body"), {
		target: { value: "Per quarter?" },
	});
	fireEvent.click(screen.getByTestId("question-send"));
	const row = await screen.findByRole("link", { name: /Invoices/ });
	expect(row.getAttribute("data-fresh")).toBe("true");
	expect(calls.find((c) => c.method === "POST")?.body).toEqual({
		body: "Per quarter?",
		subject: "Invoices",
	});
	await vi.waitFor(() =>
		expect(screen.queryByTestId("question-subject")).toBeNull(),
	);
});
