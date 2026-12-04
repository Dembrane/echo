import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vitest";
import { formatDay, formatTimestamp } from "./formatDate";

const speak = (locale: string) => {
	i18n.load(locale, {});
	i18n.activate(locale);
};

afterEach(() => speak("en-US"));

describe("a date", () => {
	it("is written in the interface language", () => {
		speak("nl-NL");
		expect(formatDay("2026-12-30")).toBe("30 dec 2026");
		expect(formatTimestamp("2026-12-30T12:00:00", "short")).toBe(
			"30 dec 2026, 12:00",
		);
	});

	it("keeps the browser's regional order in English", () => {
		speak("en-US");
		expect(formatDay("2026-12-30")).toBe(
			new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
				new Date(2026, 11, 30),
			),
		);
	});

	it("is shown as it came when it cannot be read", () => {
		expect(formatDay("soon")).toBe("soon");
		expect(formatTimestamp("soon")).toBe("soon");
	});
});
