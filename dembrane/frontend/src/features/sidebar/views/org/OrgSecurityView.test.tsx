// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SECURITY_TABS } from "@/components/security/paths";
import { RailProvider } from "../../shell/rail";
import { OrgSecurityView } from "./OrgSecurityView";

const me = vi.hoisted(() => ({ role: "owner" }));

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({ data: { orgs: [{ id: "o1", role: me.role }] } }),
}));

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

afterEach(() => {
	cleanup();
	me.role = "owner";
});

const open = (page: string, inRail = false) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<MemoryRouter
					initialEntries={[`/en-US/o/o1/settings/security/${page}`]}
				>
					<RailProvider inRail={inRail}>
						<Routes>
							<Route
								path="/:language/o/:organisationId/*"
								element={<OrgSecurityView />}
							/>
						</Routes>
					</RailProvider>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

const NAMES = {
	access: "Access report",
	"audit-log": "Audit log",
	"deleted-data": "Deleted data",
	overview: "Overview",
	roles: "Roles",
	"sign-in": "Sign-in",
};

const current = () =>
	screen
		.getAllByRole("link")
		.filter((link) => link.getAttribute("aria-current") === "page")
		.map((link) => link.textContent);

describe("Security and privacy's menu", () => {
	it("leads back to the organisation's settings, then lists the pages in order", () => {
		open("overview");
		const links = screen.getAllByRole("link");
		expect(links.map((link) => link.textContent)).toEqual([
			"Security and privacy",
			...SECURITY_TABS.map((tab) => NAMES[tab]),
		]);
		expect(links[0].getAttribute("href")).toBe("/en-US/o/o1/settings/general");
	});

	it.each(SECURITY_TABS)("marks %s as the page that is open", (tab) => {
		open(tab);
		expect(current()).toEqual([NAMES[tab]]);
	});

	it("keeps every page's own address", () => {
		open("overview");
		for (const tab of SECURITY_TABS) {
			expect(
				screen.getByRole("link", { name: NAMES[tab] }).getAttribute("href"),
			).toBe(`/en-US/o/o1/settings/security/${tab}`);
		}
	});

	it("is the same as a rail", () => {
		open("roles", true);
		expect(current()).toEqual(["Roles"]);
	});

	it("is not offered to anyone who is not an owner or admin", () => {
		me.role = "member";
		open("overview");
		expect(screen.queryByRole("link", { name: "Sign-in" })).toBeNull();
	});
});
