import { describe, expect, it } from "vitest";
import { withoutPermission, withPermission } from "./permissions";

const requires = {
	"chat:use": ["conversation:read"],
	"conversation:read": ["project:read"],
	"report:view": ["project:read"],
};

describe("picking permissions", () => {
	it("ticks what a permission depends on, all the way down", () => {
		expect(withPermission([], "chat:use", requires).sort()).toEqual([
			"chat:use",
			"conversation:read",
			"project:read",
		]);
	});

	it("unticks what depends on the one removed, and nothing else", () => {
		expect(
			withoutPermission(
				["project:read", "conversation:read", "chat:use", "report:view"],
				"conversation:read",
				requires,
			),
		).toEqual(["project:read", "report:view"]);
	});
});
