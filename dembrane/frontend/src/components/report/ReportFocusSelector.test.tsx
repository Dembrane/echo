// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { dateFnsLocale } from "@/lib/dateLocale";
import { messages as enMessages } from "@/locales/en-US";
import { messages as nlMessages } from "@/locales/nl-NL";
import { ReportFocusSelector } from "./ReportFocusSelector";

beforeAll(() => {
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
	i18n.load("en-US", enMessages);
	i18n.load("nl-NL", nlMessages);
	i18n.activate("en-US");
});

afterEach(cleanup);

describe("ReportFocusSelector locale handling", () => {
	it("renders Dutch preset labels when language has region tag like nl-NL", () => {
		render(
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<ReportFocusSelector
						value=""
						onChange={() => {}}
						language="nl-NL"
					/>
				</I18nProvider>
			</MantineProvider>,
		);

		expect(screen.getByText("Focus op het proces")).toBeTruthy();
		expect(screen.getByText("Focus op resultaten")).toBeTruthy();
		expect(screen.getByText("Identificeer belangrijke thema's")).toBeTruthy();
	});

	it("renders German preset labels when language has region tag like de-DE", () => {
		render(
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<ReportFocusSelector
						value=""
						onChange={() => {}}
						language="de-DE"
					/>
				</I18nProvider>
			</MantineProvider>,
		);

		expect(screen.getByText("Fokus auf den Prozess")).toBeTruthy();
		expect(screen.getByText("Fokus auf Ergebnisse")).toBeTruthy();
	});

	it("renders Dutch custom instruction checkbox in Dutch workspace setting", () => {
		i18n.activate("nl-NL");
		render(
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<ReportFocusSelector
						value=""
						onChange={() => {}}
						language="nl-NL"
					/>
				</I18nProvider>
			</MantineProvider>,
		);

		expect(screen.getByText("Of schrijf je eigen")).toBeTruthy();
		i18n.activate("en-US");
	});

	it("dateFnsLocale handles both region-tagged and 2-letter language codes", () => {
		expect(dateFnsLocale("nl-NL").code).toBe("nl");
		expect(dateFnsLocale("nl").code).toBe("nl");
		expect(dateFnsLocale("en-US").code).toBe("en-US");
		expect(dateFnsLocale("en").code).toBe("en-US");
	});
});
