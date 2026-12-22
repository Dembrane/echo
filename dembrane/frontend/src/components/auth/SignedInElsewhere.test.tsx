// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it } from "vitest";
import type { OtherDevice } from "@/lib/auth";
import { SignedInElsewhere } from "./SignedInElsewhere";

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

const device = (
	id: string,
	browser: string,
	platform: string,
): OtherDevice => ({
	browser,
	id,
	lastActiveAt: "2026-12-10T08:00:00.000Z",
	platform,
});

const show = (devices: OtherDevice[]) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<SignedInElsewhere
					devices={devices}
					loading={false}
					onConfirm={() => {}}
					onCancel={() => {}}
				/>
			</MantineProvider>
		</I18nProvider>,
	);

it("with two devices, the other one stays signed in", () => {
	show([device("a", "Chrome", "Windows"), device("b", "Safari", "iPhone")]);
	expect(
		screen.getByText("The other device will stay signed in."),
	).toBeTruthy();
});

it("over the limit, it names the one device that stays and says the rest go", () => {
	// Most recently active first, as the server lists them.
	show([
		device("a", "Chrome", "Windows"),
		device("b", "Safari", "iPhone"),
		device("c", "Firefox", "Linux"),
	]);
	expect(
		screen.getByText(
			"Only your most recently active other device will stay signed in.",
		),
	).toBeTruthy();
	fireEvent.click(screen.getByLabelText(/Chrome on Windows/));
	expect(
		screen.getByText(
			"Safari on iPhone will stay signed in. Your other devices will be signed out.",
		),
	).toBeTruthy();
	fireEvent.click(screen.getByLabelText(/Firefox on Linux/));
	expect(
		screen.getByText(
			"Chrome on Windows will stay signed in. Your other devices will be signed out.",
		),
	).toBeTruthy();
});
