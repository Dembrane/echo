import { expect, it, vi } from "vitest";
import { getVisitorId } from "./visitorId";

it("keeps a distinct visitor ID per project when local storage is unavailable", () => {
	vi.stubGlobal("localStorage", {
		getItem() {
			throw new Error("storage blocked");
		},
	});
	try {
		const first = getVisitorId("__proto__");
		const second = getVisitorId("constructor");
		expect(typeof first).toBe("string");
		expect(typeof second).toBe("string");
		expect(second).not.toBe(first);
		expect(getVisitorId("__proto__")).toBe(first);
		expect(getVisitorId("constructor")).toBe(second);
	} finally {
		vi.unstubAllGlobals();
	}
});
