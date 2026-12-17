import { expect, it } from "vitest";
import { staffLink } from "./staffLink";

const origin = "https://staff.example.org";

it("keeps self-hosted installations and ordinary members in echo", () => {
	expect(staffLink(undefined, true)).toBeNull();
	expect(staffLink(origin, false)).toBeNull();
	for (const bad of [
		"http://staff.example.org",
		"https://user@staff.example.org",
		"javascript:void(0)",
		`${origin}/path`,
		"not a URL",
	]) {
		expect(staffLink(bad, true)).toBeNull();
	}
});

it("takes a staff member to an existing ticket without copying a token or changing the host", () => {
	expect(staffLink(origin, true, "/nl-NL/admin/support/a-1")).toBe(
		`${origin}/admin/support/a-1`,
	);
	for (const path of [
		"/admin//evil.example",
		"/admin/support/../account",
		"/admin/support/a?token=example",
		"/admin/accounts/one#private",
		"/admin/accounts/%2f",
		"/admin/accounts/new\\evil",
		"/en-US/admin",
	]) {
		expect(staffLink(origin, true, path)).toBe(`${origin}/`);
	}
});
