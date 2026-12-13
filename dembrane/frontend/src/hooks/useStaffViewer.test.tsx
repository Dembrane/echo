// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useStaffViewer } from "./useStaffViewer";
import { V2_ME_KEY } from "./useV2Me";

const staff = {
	directus_user_id: "one",
	is_staff: true,
	staff_policies: ["staff:accounts", "staff:support"],
	staff_read_only: [],
};
const privateKeys = [
	["accounts", "staff", "card", "company"],
	["accounts", "doc", "company", "id", "staff"],
	["accounts", "fields", "company", "id"],
	["accounts", "data-room", "company", "share-links"],
	["accounts", "shared-room", "company"],
	["accounts", "demo", "demo-id"],
	["support", "staff", "ticket", "case"],
	["feedback", "responses", "admin", { page: 2 }],
	["v2", "admin", "accounts"],
	["admin", "free-limits"],
	["v2", "ai-providers", "staff", "company"],
	["v2", "notifications"],
	["v2", "notifications", "unread-count"],
	["staff", "gtm", "overview"],
	["staff", "automations"],
];
const member = ["accounts", "doc", "company", "id", "member"];

function start() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	client.setQueryData(V2_ME_KEY, staff);
	client.setQueryData(member, "customer");
	const fetch = vi.fn().mockResolvedValueOnce(Response.json(staff));
	vi.stubGlobal("fetch", fetch);
	const open = () =>
		renderHook(() => useStaffViewer(), {
			wrapper: ({ children }: { children: ReactNode }) => (
				<QueryClientProvider client={client}>{children}</QueryClientProvider>
			),
		});
	const seed = () => {
		for (const k of privateKeys) client.setQueryData(k, "private");
	};
	const cleared = () => {
		for (const k of privateKeys) expect(client.getQueryData(k)).toBeUndefined();
		expect(client.getQueryData(member)).toBe("customer");
	};
	return { cleared, client, fetch, open, seed };
}
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("waits for a fresh identity and clears open staff records on a downgrade or failed refresh", async () => {
	const { client, fetch, open, seed, cleared } = start();
	seed();
	const { result } = open();
	expect(result.current.data).toBeUndefined();
	await waitFor(() => expect(result.current.data).toEqual(staff));
	cleared();
	seed();
	const lower = { ...staff, staff_read_only: ["staff:accounts"] };
	act(() => {
		client.setQueryData(V2_ME_KEY, lower);
	});
	await waitFor(() => expect(result.current.data).toEqual(lower));
	cleared();
	seed();
	fetch.mockRejectedValueOnce(new Error("network unavailable"));
	await act(async () => {
		await client.invalidateQueries({ queryKey: V2_ME_KEY });
	});
	await waitFor(() => expect(result.current.isError).toBe(true));
	expect(result.current.data).toBeUndefined();
	cleared();
});

it("keeps a viewer's data when navigating and clears it before showing a different viewer", async () => {
	const { fetch, open, seed, client, cleared } = start();
	const initial = open();
	await waitFor(() => expect(initial.result.current.data).toEqual(staff));
	seed();
	initial.unmount();
	fetch.mockResolvedValueOnce(Response.json(staff));
	const account = open();
	await waitFor(() => expect(account.result.current.data).toEqual(staff));
	for (const k of privateKeys) expect(client.getQueryData(k)).toBe("private");
	account.unmount();
	const other = { ...staff, directus_user_id: "two" };
	fetch.mockResolvedValueOnce(Response.json(other));
	const next = open();
	expect(next.result.current.data).toBeUndefined();
	await waitFor(() => expect(next.result.current.data).toEqual(other));
	cleared();
});
