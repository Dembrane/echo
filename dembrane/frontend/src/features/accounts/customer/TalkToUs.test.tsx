// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	fakeApi,
	renderAt,
	setupDom,
	ticket,
} from "@/features/support/testing";

vi.mock("@/components/feedback/ReportIssueModal", () => ({
	ReportIssueModal: () => null,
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

it("lists only this account's open conversations and links to Support for the rest", async () => {
	fakeApi(() => ({
		tickets: [
			ticket({ id: "t-ws", number: 1, subject: "Upload stuck" }),
			question(2, {
				resolved_at: "2026-11-24T12:00:00.000Z",
				status: "resolved",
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
	expect(supportLinks()).toEqual(["/en-US/support/t-q3"]);
	expect(screen.queryByRole("button", { name: /Resolved/ })).toBeNull();
	const all = screen.getByTestId("all-tickets");
	expect(all.textContent).toBe("All tickets (2 open)");
	expect(all.getAttribute("href")).toBe("/en-US/support");
});

it("shows at most three open conversations", async () => {
	fakeApi(() => ({ tickets: [1, 2, 3, 4].map((n) => question(n)) }));
	render();
	await screen.findByRole("link", { name: /Question 1/ });
	expect(supportLinks()).toEqual([
		"/en-US/support/t-q1",
		"/en-US/support/t-q2",
		"/en-US/support/t-q3",
	]);
	expect(screen.getByTestId("all-tickets").textContent).toBe(
		"All tickets (4 open)",
	);
});

it("links to Support without a count when nothing else is open", async () => {
	fakeApi(() => ({
		tickets: [
			question(1, {
				resolved_at: "2026-11-24T12:00:00.000Z",
				status: "resolved",
			}),
		],
	}));
	render();
	const all = await screen.findByTestId("all-tickets");
	expect(all.textContent).toBe("All tickets");
	expect(supportLinks()).toEqual([]);
});

it("has no Support link when every ticket is already listed", async () => {
	fakeApi(() => ({ tickets: [question(1)] }));
	render();
	await screen.findByRole("link", { name: /Question 1/ });
	expect(screen.queryByTestId("all-tickets")).toBeNull();
});

it("shows no list when the person has no ticket for this organisation", async () => {
	const calls = fakeApi(() => ({ tickets: [ticket({ org: null })] }));
	render();
	await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
	expect(screen.getByTestId("ask-question")).toBeTruthy();
	expect(
		screen.getByText(/Our answer appears here, on this page/),
	).toBeTruthy();
	expect(screen.queryAllByRole("link")).toEqual([]);
});
