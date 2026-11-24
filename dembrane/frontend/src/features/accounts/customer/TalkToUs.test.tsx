// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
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

it("lists the person's tickets for this organisation, every scope, open first, resolved folded", async () => {
	fakeApi(() => ({
		tickets: [
			ticket({ id: "t-ws", number: 1, subject: "Upload stuck" }),
			ticket({
				id: "t-done",
				number: 2,
				resolved_at: "2026-11-24T12:00:00.000Z",
				scope: "account",
				source: "accounts",
				status: "resolved",
				subject: "Invoice address",
				workspace: null,
			}),
			ticket({
				id: "t-account",
				number: 3,
				scope: "account",
				source: "accounts",
				subject: "Contract question",
				workspace: null,
			}),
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
	renderAt(
		"/en-US/o/x",
		<Routes>
			<Route path="/:language/o/x" element={<TalkToUs orgId={ORG} />} />
		</Routes>,
	);
	await screen.findByRole("link", { name: /Upload stuck/ });
	const links = () =>
		screen
			.queryAllByRole("link")
			.map((a) => a.getAttribute("href"))
			.filter((href) => href?.startsWith("/en-US/support/"));
	expect(links()).toEqual(["/en-US/support/t-ws", "/en-US/support/t-account"]);
	fireEvent.click(screen.getByRole("button", { name: "Resolved (1)" }));
	expect(links()).toEqual([
		"/en-US/support/t-ws",
		"/en-US/support/t-account",
		"/en-US/support/t-done",
	]);
});

it("shows no list when the person has no ticket for this organisation", async () => {
	const calls = fakeApi(() => ({ tickets: [ticket({ org: null })] }));
	renderAt(
		"/en-US/o/x",
		<Routes>
			<Route path="/:language/o/x" element={<TalkToUs orgId={ORG} />} />
		</Routes>,
	);
	await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
	expect(screen.getByTestId("ask-question")).toBeTruthy();
	expect(screen.queryAllByRole("link")).toEqual([]);
});
