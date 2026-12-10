// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useMyTicket, useMyTickets, useUnreadReplies } from "./api";
import { useStaffTicket } from "./staff/api";
import { fakeApi, ticket } from "./testing";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

function wrapper() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
}

const missing = () =>
	new Response(JSON.stringify({ code: "support.ticket_not_found" }), {
		headers: { "Content-Type": "application/json" },
		status: 404,
	});

it("the ticket list is asked again when the unread count goes up", async () => {
	let unread = 0;
	const calls = fakeApi((c) =>
		c.path === "/v2/support/summary"
			? { unread }
			: { more: false, next: null, tickets: [ticket()] },
	);
	const lists = () =>
		calls.filter((c) => c.path === "/v2/support/tickets").length;
	const { result } = renderHook(
		() => ({ list: useMyTickets(), unread: useUnreadReplies() }),
		{ wrapper: wrapper() },
	);
	await waitFor(() => expect(result.current.unread.data).toBe(0));
	await waitFor(() => expect(lists()).toBe(1));
	unread = 1;
	await act(() => result.current.unread.refetch());
	await waitFor(() => expect(lists()).toBe(2));
	// The same count again changes nothing.
	await act(() => result.current.unread.refetch());
	expect(lists()).toBe(2);
});

it("a ticket that answers 404 is not asked again, the customer's or staff's", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	const calls = fakeApi(() => missing());
	const id = "0199a1bd-0000-7000-8000-0000000000a9";
	const { result } = renderHook(
		() => ({ mine: useMyTicket(id), staff: useStaffTicket(id) }),
		{ wrapper: wrapper() },
	);
	await waitFor(() => expect(result.current.mine.isError).toBe(true));
	await waitFor(() => expect(result.current.staff.isError).toBe(true));
	const before = calls.length;
	await act(() => vi.advanceTimersByTimeAsync(95_000));
	expect(calls.length).toBe(before);
});

it("a ticket that answers keeps being asked every 30 seconds", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	const calls = fakeApi(() => ticket());
	const { result } = renderHook(() => useMyTicket(ticket().id), {
		wrapper: wrapper(),
	});
	await waitFor(() => expect(result.current.isSuccess).toBe(true));
	const before = calls.length;
	await act(() => vi.advanceTimersByTimeAsync(31_000));
	expect(calls.length).toBeGreaterThan(before);
});
