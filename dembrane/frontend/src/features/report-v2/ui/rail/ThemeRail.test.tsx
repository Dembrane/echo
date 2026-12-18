// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { tinyArtifact } from "../../contract/tiny.gen";
import { buildIndex } from "../../model/index";
import type { EntityMode } from "../../types";
import { ThemeRail } from "./ThemeRail";

describe("ThemeRail tabs", () => {
	const index = buildIndex(tinyArtifact);
	const theme = [...index.themes.values()][0];

	beforeAll(() => {
		i18n.load("en-US", {});
		i18n.activate("en-US");
		if (!window.matchMedia) {
			Object.defineProperty(window, "matchMedia", {
				value: () => ({
					addEventListener: () => {},
					addListener: () => {},
					matches: false,
					removeEventListener: () => {},
					removeListener: () => {},
				}),
			});
		}
	});
	afterEach(cleanup);

	const view = (mode: EntityMode, onMode = vi.fn()) => (
		<MantineProvider>
			<I18nProvider i18n={i18n}>
				<ThemeRail
					entityMode={mode}
					index={index}
					onEntityModeChange={onMode}
					onSelect={vi.fn()}
					theme={theme}
				/>
			</I18nProvider>
		</MantineProvider>
	);

	it("switches the map when a tab is clicked, and follows the map", () => {
		const onMode = vi.fn();
		const { rerender } = render(view("popcorns", onMode));
		const [popcornsTab, conversationsTab] = screen.getAllByRole("tab");
		fireEvent.click(conversationsTab);
		expect(onMode).toHaveBeenCalledWith("conversations");

		rerender(view("conversations", onMode));
		expect(conversationsTab.getAttribute("aria-selected")).toBe("true");
		rerender(view("popcorns", onMode));
		expect(popcornsTab.getAttribute("aria-selected")).toBe("true");
	});
});
