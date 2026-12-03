import { describe, expect, it } from "vitest";
import {
	DEFAULT_RECEIPT_TEMPLATE,
	fieldKey,
	receiptTemplateProblem,
	resolveReceiptTemplate,
} from "./receiptTemplate";

const KEY = /^[a-z0-9_]{1,40}$/;

describe("fieldKey", () => {
	it("makes a key the platform accepts, unique among the keys there", () => {
		expect(fieldKey("Age group", [])).toBe("age_group");
		expect(fieldKey("Age group!", ["age_group"])).toBe("age_group_2");
		expect(fieldKey("Вік", [])).toBe("field");
		expect(fieldKey("Стать", ["field"])).toBe("field_2");
		const long = fieldKey("x".repeat(60), ["x".repeat(40)]);
		expect(long).toMatch(KEY);
		expect(long).not.toBe("x".repeat(40));
	});
});

describe("DEFAULT_RECEIPT_TEMPLATE", () => {
	it("matches the platform: title and summary on, popcorns off with every kind, who took part off", () => {
		expect(DEFAULT_RECEIPT_TEMPLATE).toEqual({
			demographics: { fields: [], on: false },
			popcorns: {
				kinds: [
					"need",
					"observation",
					"distinction",
					"practice",
					"idea",
					"objection",
					"question",
					"decision",
					"todo",
				],
				on: false,
				prompt: null,
			},
			summary: { on: true },
			title: { on: true, prompt: null },
			v: 1,
		});
		expect(receiptTemplateProblem(DEFAULT_RECEIPT_TEMPLATE)).toBeNull();
	});
});

describe("resolveReceiptTemplate", () => {
	it("reads null or an invalid template as the default", () => {
		expect(resolveReceiptTemplate(null)).toEqual(DEFAULT_RECEIPT_TEMPLATE);
		expect(
			resolveReceiptTemplate({
				...DEFAULT_RECEIPT_TEMPLATE,
				demographics: { fields: [], on: true },
			}),
		).toEqual(DEFAULT_RECEIPT_TEMPLATE);
	});

	it("keeps a valid one", () => {
		const own = {
			...DEFAULT_RECEIPT_TEMPLATE,
			demographics: { fields: [{ key: "age", label: "Age" }], on: true },
		};
		expect(resolveReceiptTemplate(own)).toEqual(own);
		expect(receiptTemplateProblem(own)).toBeNull();
	});
});
