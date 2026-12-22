// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NewCodes } from "./NewCodes";

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia = ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
	document.elementFromPoint = () => null;
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});

describe("new recovery codes", () => {
	it("asks for the code first when this login never gave one, then makes them", async () => {
		let proven = false;
		const sent: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const url = String(input);
				sent.push(url.slice(url.indexOf("/two-factor/")));
				if (url.endsWith("/two-factor/verify-backup-code")) {
					proven = true;
					return json({ token: "t" });
				}
				return proven
					? json({ backupCodes: ["abcde-fghij"] })
					: json(
							{
								code: "TWO_STEP_CODE_REQUIRED",
								message: "Enter your two-step sign-in code first",
							},
							403,
						);
			}),
		);
		render(
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<NewCodes hasPassword={false} onDone={() => {}} />
				</MantineProvider>
			</I18nProvider>,
		);
		fireEvent.click(await screen.findByTestId("recovery-codes-make"));
		fireEvent.click(await screen.findByTestId("two-step-code-switch"));
		fireEvent.change(screen.getByTestId("two-step-recovery-input"), {
			target: { value: "mnopq-rstuv" },
		});
		fireEvent.click(screen.getByTestId("two-step-code-submit"));
		expect(await screen.findByText("abcde-fghij")).toBeTruthy();
		expect(sent).toEqual([
			"/two-factor/generate-backup-codes",
			"/two-factor/verify-backup-code",
			"/two-factor/generate-backup-codes",
		]);
	});
});
