// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SECURITY_TABS } from "@/components/security/paths";
import { RailProvider } from "../../shell/rail";
import { OrgSettingsView } from "./OrgSettingsView";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({ data: { orgs: [{ id: "o1", role: "owner" }] } }),
}));
vi.mock("../../primitives/BackButton", () => ({ BackButton: () => null }));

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
});

afterEach(cleanup);

const open = (page: string, inRail = false) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<MemoryRouter initialEntries={[`/en-US/o/o1/settings/${page}`]}>
					<RailProvider inRail={inRail}>
						<Routes>
							<Route
								path="/:language/o/:organisationId/*"
								element={<OrgSettingsView />}
							/>
						</Routes>
					</RailProvider>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

/** The names of the rows marked as the page that is open. */
const current = () =>
	screen
		.getAllByRole("link")
		.filter((link) => link.getAttribute("aria-current") === "page")
		.map((link) => link.textContent);

describe("an organisation's settings menu", () => {
	describe.each([
		["open", false],
		["as a rail", true],
	])("%s", (_, inRail) => {
		it.each(SECURITY_TABS)(
			"marks Security and privacy as the current page on %s",
			(tab) => {
				open(`security/${tab}`, inRail);
				expect(current()).toEqual(["Security and privacy"]);
			},
		);

		it("does not mark it on another page", () => {
			open("general", inRail);
			expect(current()).toEqual(["General"]);
		});
	});
});
