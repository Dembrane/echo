// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PARTICIPANT_BASE_URL } from "@/config";
import {
	clearReceiptHandoff,
	readReceiptHandoff,
	receiptLinkOf,
	saveReceiptHandoff,
	takeReceiptRedirect,
} from "./receiptHandoff";

const PROJECT = "0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c";
const TOKEN = `r1.${"A1b2-C3d4_".repeat(5)}xyz`;
const T0 = Date.parse("2026-12-03T10:00:00.000Z");

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(T0);
	localStorage.clear();
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

it("round-trips a handoff, and a newer one replaces it", () => {
	expect(saveReceiptHandoff(PROJECT, TOKEN)).toBe(true);
	expect(readReceiptHandoff()).toEqual({
		at: T0,
		projectId: PROJECT,
		redirected: false,
		token: TOKEN,
	});
	const other = "1c7a3d2f-7e4b-4d9f-8b2c-3a5e6f7a8b9d";
	saveReceiptHandoff(other, TOKEN);
	expect(readReceiptHandoff()?.projectId).toBe(other);
});

it("refuses a malformed project id or token and stores nothing", () => {
	for (const [p, k] of [
		["not-a-uuid", TOKEN],
		[PROJECT, "r2.abcdefghijklmnopqrstuvwxyz"],
		[PROJECT, "r1.short"],
		[PROJECT, `r1.${"a".repeat(30)}.extra`],
		[PROJECT, `${TOKEN}&next=/x`],
	]) {
		expect(saveReceiptHandoff(p, k)).toBe(false);
		expect(readReceiptHandoff()).toBeNull();
	}
});

it("is gone after two hours, and removed", () => {
	saveReceiptHandoff(PROJECT, TOKEN);
	vi.setSystemTime(T0 + 2 * 60 * 60 * 1000 - 1);
	expect(readReceiptHandoff()).not.toBeNull();
	vi.setSystemTime(T0 + 2 * 60 * 60 * 1000);
	expect(readReceiptHandoff()).toBeNull();
	expect(localStorage.length).toBe(0);
});

it("drops a tampered stored value", () => {
	localStorage.setItem("dembrane_receipt_handoff", "{not json");
	expect(readReceiptHandoff()).toBeNull();
	localStorage.setItem(
		"dembrane_receipt_handoff",
		JSON.stringify({ at: T0, projectId: PROJECT, token: "javascript:x" }),
	);
	expect(readReceiptHandoff()).toBeNull();
	expect(localStorage.length).toBe(0);
});

it("steers a sign-in once, and still fills in Create project after", () => {
	expect(takeReceiptRedirect()).toBe(false);
	saveReceiptHandoff(PROJECT, TOKEN);
	expect(takeReceiptRedirect()).toBe(true);
	expect(takeReceiptRedirect()).toBe(false);
	expect(readReceiptHandoff()).toMatchObject({
		projectId: PROJECT,
		redirected: true,
	});
	clearReceiptHandoff();
	expect(readReceiptHandoff()).toBeNull();
});

it("gives null, false and no throw when storage throws", () => {
	saveReceiptHandoff(PROJECT, TOKEN);
	const boom = () => {
		throw new Error("blocked");
	};
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(boom);
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(boom);
	vi.spyOn(Storage.prototype, "removeItem").mockImplementation(boom);
	expect(readReceiptHandoff()).toBeNull();
	expect(saveReceiptHandoff(PROJECT, TOKEN)).toBe(false);
	expect(takeReceiptRedirect()).toBe(false);
	expect(() => clearReceiptHandoff()).not.toThrow();
});

it("links the read-only receipt on the portal", () => {
	expect(receiptLinkOf({ projectId: PROJECT, token: TOKEN })).toBe(
		`${PARTICIPANT_BASE_URL}/${PROJECT}/receipt?k=${TOKEN}`,
	);
});
