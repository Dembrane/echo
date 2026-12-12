// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/config";
import { watchStaffActivity } from "./staffActivity";
import { fetchV2Me, staffDeadline, V2_ME_KEY, type V2MeData } from "./useV2Me";

const start = Date.UTC(2026, 11, 12, 12);
const staff = {
	directus_user_id: "one",
	email: "person@example.test",
	is_staff: true,
	staff_policies: ["staff:accounts"],
	staff_read_only: ["staff:accounts"],
};
let stop: (() => void) | undefined;

function active() {
	const client = new QueryClient();
	const deadline = Date.now() + 5000;
	client.setQueryData(V2_ME_KEY, { ...staff, staffIdleDeadline: deadline });
	const on = vi.spyOn(window, "addEventListener");
	stop = watchStaffActivity(client, "one", deadline);
	// jsdom creates only untrusted synthetic events. Call the captured
	// callback directly to simulate a browser-delivered input.
	const input = on.mock.calls.find(
		([type]) => type === "keydown",
	)?.[1] as EventListener;
	const gesture = () => input({ isTrusted: true, type: "keydown" } as Event);
	const read = () => client.getQueryData<V2MeData>(V2_ME_KEY);
	return { client, deadline, gesture, read };
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(start);
	vi.spyOn(document, "hidden", "get").mockReturnValue(false);
});

afterEach(() => {
	stop?.();
	stop = undefined;
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("uses the duration at request start rather than trusting the computer clock or network delay", async () => {
	vi.stubGlobal("fetch", async () => {
		vi.advanceTimersByTime(2000);
		return Response.json({ ...staff, staff_idle_ms: 60_000 });
	});
	const profile = await fetchV2Me();
	expect(profile?.staffIdleDeadline).toEqual(start + 60_000);
	expect(staffDeadline(start, 5_000_000)).toBe(start + 600_000);
	for (const bad of [Number.NaN, -200, "600000", null])
		expect(staffDeadline(start, bad)).toBe(start);
});

it("ignores focus, visibility and scripted events, then removes all staff grants at the deadline", () => {
	const send = vi.fn();
	vi.stubGlobal("fetch", send);
	const { read } = active();
	window.dispatchEvent(new Event("focus"));
	document.dispatchEvent(new Event("visibilitychange"));
	window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
	vi.advanceTimersByTime(4999);
	expect(read()?.is_staff).toBe(true);
	vi.advanceTimersByTime(1);
	expect(read()).toMatchObject({
		directus_user_id: "one",
		email: staff.email,
		is_staff: false,
		staff_locked: true,
		staff_policies: [],
		staff_read_only: [],
	});
	expect(send).not.toHaveBeenCalled();
});

it("sends no key or record details, throttles repeated input and renews only on acknowledgement", async () => {
	const send = vi
		.fn()
		.mockResolvedValue(Response.json({ staff_idle_ms: 600_000 }));
	vi.stubGlobal("fetch", send);
	const { read, gesture, deadline } = active();
	gesture();
	gesture();
	expect(read()?.staffIdleDeadline).toBe(deadline);
	await vi.advanceTimersByTimeAsync(0);
	expect(send).toHaveBeenCalledOnce();
	expect(send).toHaveBeenCalledWith(
		`${API_BASE_URL}/v2/admin/access/activity`,
		expect.objectContaining({
			body: "{}",
			credentials: "include",
			method: "POST",
		}),
	);
	expect(read()?.staffIdleDeadline).toBe(start + 600_000);
	vi.advanceTimersByTime(5000);
	expect(read()?.is_staff).toBe(true);
});

it("never restores access on late acknowledgement or after the identity changes", async () => {
	const send = vi
		.fn()
		.mockResolvedValue(Response.json({ staff_idle_ms: 600_000 }));
	vi.stubGlobal("fetch", send);
	const { read, gesture, client } = active();
	gesture();
	client.setQueryData(V2_ME_KEY, {
		...staff,
		directus_user_id: "two",
		staffIdleDeadline: start + 3500,
	});
	await vi.advanceTimersByTimeAsync(0);
	expect(read()?.staffIdleDeadline).toBe(start + 3500);
	expect(read()?.directus_user_id).toBe("two");
});

it("does not grant more time for offline or hidden input or after a suspended tab wakes", async () => {
	const send = vi.fn().mockRejectedValue(new Error("offline"));
	vi.stubGlobal("fetch", send);
	const { read, gesture } = active();
	vi.spyOn(document, "hidden", "get").mockReturnValue(true);
	gesture();
	expect(send).not.toHaveBeenCalled();
	vi.spyOn(document, "hidden", "get").mockReturnValue(false);
	gesture();
	await vi.advanceTimersByTimeAsync(0);
	expect(send).toHaveBeenCalledOnce();
	vi.setSystemTime(start + 900_000);
	window.dispatchEvent(new Event("pageshow"));
	expect(read()?.staff_locked).toBe(true);
	gesture();
	expect(send).toHaveBeenCalledOnce();
});

it("locks on a server refusal without waiting for the local timer", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue(new Response(null, { status: 403 })),
	);
	const { read, gesture } = active();
	gesture();
	await vi.advanceTimersByTimeAsync(0);
	expect(read()?.staff_locked).toBe(true);
});
