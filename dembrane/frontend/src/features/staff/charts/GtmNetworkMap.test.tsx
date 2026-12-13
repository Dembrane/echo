// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { GtmNetworkNode, GtmNetworkResponse } from "@/features/staff/gtm";
import { GtmNetworkMap } from "./GtmNetworkMap";

beforeAll(() => {
	// D3 reads the browser's SVG viewport for zoom gestures. jsdom has no layout.
	Object.defineProperties(SVGSVGElement.prototype, {
		height: { configurable: true, value: { baseVal: { value: 560 } } },
		width: { configurable: true, value: { baseVal: { value: 900 } } },
	});
	return () => {
		Reflect.deleteProperty(SVGSVGElement.prototype, "width");
		Reflect.deleteProperty(SVGSVGElement.prototype, "height");
	};
});

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia ??= ((media: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as typeof window.matchMedia;
	globalThis.ResizeObserver ??= class {
		disconnect() {}
		observe() {}
		unobserve() {}
	};
});
afterEach(cleanup);

function org(
	key: string,
	status: GtmNetworkNode["status"],
	links: number,
): GtmNetworkNode {
	return {
		community: 1,
		customer_links: 0,
		group: 1,
		is_customer: status === "customer",
		key,
		links,
		momentum: 2,
		momentum_change: 0,
		momentum_weekly: [2],
		name: key,
		org_id: key,
		region: null,
		sector: null,
		status,
	};
}

const network: GtmNetworkResponse = {
	edges: [
		{ a: "A", b: "B", kinds: ["email"], weight: 1 },
		{ a: "A", b: "C", kinds: ["meeting"], weight: 1 },
	],
	groups: [],
	nodes: [
		org("A", "prospect", 2),
		org("B", "customer", 1),
		org("C", "other", 1),
	],
	week_starts: ["2026-12-07"],
	weeks: 1,
};
function mount(data: GtmNetworkResponse = network) {
	const { container } = render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<GtmNetworkMap data={data} />
			</MantineProvider>
		</I18nProvider>,
	);
	return {
		card: (name: string) => screen.getByRole("button", { name }),
		container,
		toggle: () =>
			fireEvent.click(
				screen.getByLabelText("Show organisations with one link"),
			),
	};
}

describe("GTM map interaction", () => {
	it("starts at the outermost visible step and keeps links with their farther endpoint", () => {
		const keys = ["A", "B", "C", "D", "E", "F"];
		const { container, card } = mount({
			...network,
			edges: keys.slice(1).map((b, i) => ({
				a: keys[i],
				b,
				kinds: ["email"],
				weight: 1,
			})),
			nodes: keys.map((key, i) =>
				org(key, "customer", i === 0 || i === keys.length - 1 ? 1 : 2),
			),
		});
		const layer = card("A").parentElement;
		const outer = () => layer?.style.getPropertyValue("--gtm-outer-hop");
		const hops = (selector: string) =>
			Array.from(container.querySelectorAll(selector), (el) =>
				el.getAttribute("data-hop"),
			);

		fireEvent.pointerOver(card("A"));
		expect(outer()).toBe("5");
		expect(hops("[data-card]")).toEqual(["0", "1", "2", "3", "4", null]);
		expect(hops("line[data-a]")).toEqual(["1", "2", "3", "4", null]);

		// Moving straight to the middle shortens the fade and brings F back into range.
		fireEvent.pointerOver(card("D"));
		expect(outer()).toBe("3");
		expect(hops("[data-card]")).toEqual(["3", "2", "1", "0", "1", "2"]);
		expect(hops("line[data-a]")).toEqual(["3", "2", "1", "1", "2"]);
		fireEvent.pointerLeave(card("D"));
		expect(outer()).toBe("");
		expect(container.querySelector("[data-hop]")).toBeNull();
	});

	it("uses one Tab stop and lets the keyboard move between visible cards", () => {
		const { container, card } = mount();
		const a = card("A");
		const b = card("B");
		const current = () =>
			container.querySelectorAll('[data-card][tabindex="0"]');
		expect(current()).toHaveLength(1);
		expect(current()[0]).toBe(a);
		fireEvent.keyDown(a, { key: "ArrowRight" });
		expect(document.activeElement).toBe(b);
		expect(current()).toHaveLength(1);
		expect(current()[0]).toBe(b);
		fireEvent.keyDown(b, { key: "Enter" });
		expect(b.getAttribute("aria-pressed")).toBe("true");
		fireEvent.keyDown(b, { key: "Home" });
		expect(document.activeElement).toBe(a);
		fireEvent.keyDown(a, { key: "ArrowUp" });
		expect(document.activeElement).toBe(b);
		fireEvent.keyDown(b, { key: "Escape" });
		expect(b.getAttribute("aria-pressed")).toBe("false");
	});
	it("releases the highlight when keyboard focus leaves a dismissed card", () => {
		const { container, card } = mount();
		const a = card("A");
		fireEvent.focus(a);
		fireEvent.keyDown(a, { key: "Enter" });
		expect(card("Close")).toBeTruthy();
		fireEvent.keyDown(a, { key: "Escape" });
		expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
		expect(a.getAttribute("data-hop")).toBe("0");
		fireEvent.blur(a, { relatedTarget: document.body });
		expect(container.querySelector("[data-focus]")).toBeNull();
	});
	it("keeps a pinned card and its neighbours when a temporary focus leaves", () => {
		const { card } = mount();
		const a = card("A");
		const b = card("B");
		fireEvent.keyDown(a, { key: "Enter" });
		fireEvent.focus(b);
		expect(b.getAttribute("data-hop")).toBe("0");
		fireEvent.blur(b, { relatedTarget: document.body });
		expect(a.getAttribute("data-hop")).toBe("0");
		expect(b.getAttribute("data-hop")).toBe("1");
	});
	it("forgets a selection when a filter removes its card", () => {
		const { container, card, toggle } = mount();
		toggle();
		const c = card("C");
		fireEvent.focus(c);
		fireEvent.keyDown(c, { key: " " });
		expect(card("Close")).toBeTruthy();
		toggle();
		expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
		expect(container.querySelector("[data-focus]")).toBeNull();
		toggle();
		expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
	});
});
