// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { IncognitoFrame } from "./IncognitoFrame";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("shows the notice on demand without replacing an active recorder", async () => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	vi.stubGlobal("matchMedia", () => ({
		addEventListener: vi.fn(),
		matches: false,
		removeEventListener: vi.fn(),
	}));
	const frame = (active: boolean) => (
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<IncognitoFrame active={active}>
					<button type="button">Record</button>
				</IncognitoFrame>
			</MantineProvider>
		</I18nProvider>
	);
	const { rerender } = render(frame(false));
	const recorder = screen.getByRole("button", { name: "Record" });
	expect(screen.queryByText("Incognito mode")).toBeNull();
	rerender(frame(true));
	const notice = screen.getByRole("button", { name: "Incognito mode" });
	expect(screen.getByRole("main").nextElementSibling).toBe(notice);
	fireEvent.click(notice);
	expect(await screen.findByText("Pseudonymized transcripts")).toBeTruthy();
	expect(
		screen.getByText(/No one can listen back to the recording in dembrane/),
	).toBeTruthy();
	expect(screen.getByText("Record")).toBe(recorder);
	rerender(frame(false));
	expect(screen.queryByText("Incognito mode")).toBeNull();
	expect(screen.getByText("Record")).toBe(recorder);
});
