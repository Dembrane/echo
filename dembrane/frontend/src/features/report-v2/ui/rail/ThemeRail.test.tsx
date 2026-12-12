// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { tinyArtifact } from "../../contract/tiny.gen";
import { buildIndex } from "../../model/index";
import type { EntityMode } from "../../types";
import { countPosition, ThemeEvidence } from "./ThemeEvidence";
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

	function fixture() {
		const report = structuredClone(tinyArtifact);
		const current = report.themes[0];
		const [a, b, c] = report.conversations;
		const [one, extra] = report.popcorns.filter(
			(p) => p.conversationId === a.id,
		);
		const two = report.popcorns.find((p) => p.conversationId === b.id);
		const counter = report.popcorns.find((p) => p.conversationId === c.id);
		if (!two || !counter) throw new Error("Missing test conversations");
		const cards = [one, extra, two, counter];
		for (const card of cards) {
			card.themeId = current.id;
			card.verified = true;
		}
		current.popcornIds = cards.map((p) => p.id);
		current.position = {
			complete: true,
			oppose: [counter.id],
			support: [one.id, extra.id, two.id],
		};
		one.phrase = "Run the bus through the night";
		counter.phrase = "Keep the last bus at eleven";
		return { counter, current, extra, one, report, two };
	}

	it("counts distinct conversations once, including when both positions were heard", () => {
		const { current, one, extra, two, counter, report } = fixture();
		const counts = () => countPosition(current, buildIndex(report));
		expect(counts()).toMatchObject({
			both: 0,
			majority: "support",
			oppose: 1,
			other: 0,
			support: 2,
			total: 3,
		});
		current.position = {
			complete: true,
			oppose: [extra.id, counter.id],
			support: [one.id, two.id],
		};
		expect(counts()).toMatchObject({
			both: 1,
			majority: null,
			oppose: 1,
			support: 1,
			total: 3,
		});
		current.position = {
			complete: true,
			oppose: [two.id, counter.id],
			support: [one.id],
		};
		expect(counts()?.majority).toBe("oppose");
		current.position = {
			complete: true,
			oppose: [counter.id],
			support: [one.id, extra.id],
		};
		expect(counts()).toMatchObject({
			majority: null,
			oppose: 1,
			other: 1,
			support: 1,
		});
		current.position = {
			complete: true,
			oppose: [],
			support: [one.id, two.id],
		};
		report.conversations.push({
			...report.conversations[0],
			id: "a-fourth-conversation",
		});
		expect(counts()).toMatchObject({
			majority: null,
			oppose: 0,
			other: 2,
			support: 2,
			total: 4,
		});
	});

	it("withholds the label for samples and drops stale or conflicting citations", () => {
		const { current, one, extra, two, counter, report } = fixture();
		const counts = () => countPosition(current, buildIndex(report));
		if (!current.position) throw new Error("Missing position");
		current.position.complete = false;
		expect(counts()?.majority).toBeNull();
		current.position.complete = true;
		report.meta.capped = true;
		expect(counts()?.majority).toBeNull();
		report.meta.capped = false;
		extra.verified = false;
		expect(counts()).toBeNull();
		current.position = {
			complete: true,
			oppose: [counter.id],
			support: [one.id, two.id],
		};
		expect(counts()?.majority).toBeNull();
		extra.verified = true;
		current.position.oppose = [one.id, counter.id];
		expect(counts()).toBeNull();
		current.position.oppose = ["missing"];
		expect(counts()).toBeNull();
		current.position = undefined;
		expect(counts()).toBeNull();
	});

	it("shows the sample warning before the counts and never classifies unexamined conversations", () => {
		const { current, report, one, counter } = fixture();
		current.position = {
			complete: false,
			oppose: [counter.id],
			support: [one.id],
		};
		render(
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<ThemeEvidence
						theme={current}
						index={buildIndex(report)}
						onSelect={vi.fn()}
					/>
				</I18nProvider>
			</MantineProvider>,
		);
		const note = screen.getByText(/Only a selection/);
		expect(
			note.compareDocumentPosition(screen.getByText("Support only")) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(screen.queryByText(/Across all/)).toBeNull();
		expect(screen.queryByText("No position identified")).toBeNull();
		expect(screen.queryByText(/majority/)).toBeNull();
		expect(document.querySelector("dd [aria-hidden]")).toBeNull();
		expect(screen.getByText(counter.phrase)).toBeTruthy();
	});

	it("links both the proposition and the counterpoint to the original confirmed cards", () => {
		const { current, one, counter, report } = fixture();
		const onSelect = vi.fn();
		render(
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<ThemeEvidence
						theme={current}
						index={buildIndex(report)}
						onSelect={onSelect}
					/>
				</I18nProvider>
			</MantineProvider>,
		);
		expect(
			screen.getByText("Support in a majority of conversations"),
		).toBeTruthy();
		expect(screen.getByText("Across all 3 conversations")).toBeTruthy();
		expect(
			screen.getByText(/A language model grouped confirmed Popcorns/),
		).toBeTruthy();
		const lengths = [
			...document.querySelectorAll<HTMLElement>("dd [aria-hidden] > span"),
		].map((node) => Number.parseFloat(node.style.width));
		expect(lengths).toHaveLength(2);
		expect(lengths[0]).toBeCloseTo(200 / 3);
		expect(lengths[1]).toBeCloseTo(100 / 3);
		fireEvent.click(screen.getByText(one.phrase));
		expect(onSelect).toHaveBeenLastCalledWith({ id: one.id, type: "popcorn" });
		fireEvent.click(screen.getByText(counter.phrase));
		expect(onSelect).toHaveBeenLastCalledWith({
			id: counter.id,
			type: "popcorn",
		});
		fireEvent.click(screen.getByText("Check the evidence"));
		expect(screen.getAllByRole("button")).toHaveLength(6);
	});
});
