import { describe, expect, it } from "vitest";
import { SECURITY_TABS, securityAddress, securityPath } from "./paths";

const read = (path: string) => securityAddress(path.split("/").filter(Boolean));

describe("the Security and privacy addresses", () => {
	it.each(SECURITY_TABS)("show the %s tab at its own address", (tab) => {
		expect(securityPath("o1", tab)).toBe(`/o/o1/settings/security/${tab}`);
		expect(read(`settings/security/${tab}`)).toEqual({ redirect: false, tab });
	});

	it.each([
		["settings/roles", "roles"],
		["settings/access-report", "access"],
		["settings/deletion", "deleted-data"],
		["settings/security", "sign-in"],
		["roles", "roles"],
		["access-report", "access"],
		["deletion", "deleted-data"],
		["security", "sign-in"],
	])("lead %s to the %s tab", (path, tab) => {
		expect(read(path)).toEqual({ redirect: true, tab });
	});

	it("put an unknown tab on the overview", () => {
		expect(read("settings/security/nonsense")).toEqual({
			redirect: true,
			tab: "overview",
		});
		expect(read("settings/security/access/more")).toEqual({
			redirect: true,
			tab: "access",
		});
	});

	it.each([
		"",
		"overview",
		"members",
		"settings",
		"settings/general",
		"settings/usage",
		"settings/billing",
		"settings/agents",
		"settings/constructor",
	])("leave %j to the organisation's other pages", (path) => {
		expect(read(path)).toBeNull();
	});
});
