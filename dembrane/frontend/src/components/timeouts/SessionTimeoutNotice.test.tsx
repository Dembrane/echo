// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
	isTimeoutReason,
	SessionTimeoutNotice,
} from "@/components/timeouts/SessionTimeoutNotice";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
});

afterEach(cleanup);

describe("SessionTimeoutNotice", () => {
	it("knows only the two time-out reasons", () => {
		expect(isTimeoutReason("idle_timeout")).toBe(true);
		expect(isTimeoutReason("absolute_timeout")).toBe(true);
		expect(isTimeoutReason("INVALID_CREDENTIALS")).toBe(false);
		expect(isTimeoutReason(null)).toBe(false);
	});

	it("says which limit signed the person out", async () => {
		for (const [reason, words] of [
			["idle_timeout", "no activity"],
			["absolute_timeout", "time limit"],
		] as const) {
			render(
				<I18nProvider i18n={i18n}>
					<MantineProvider>
						<SessionTimeoutNotice reason={reason} />
					</MantineProvider>
				</I18nProvider>,
			);
			const notice = await screen.findByTestId(`auth-login-${reason}`);
			expect(notice.textContent).toContain(words);
			cleanup();
		}
	});
});
