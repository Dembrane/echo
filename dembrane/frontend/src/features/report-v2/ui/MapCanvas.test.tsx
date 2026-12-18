// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RECEIPT_KINDS } from "../contract/contract.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import { buildIndex } from "../model/index";
import type { EngineView, MapEngine } from "../types";
import { MapCanvas } from "./MapCanvas";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

afterEach(() => {
	cleanup();
});

describe("MapCanvas", () => {
	it("mounts one canvas with role=img, hidden iconHost with all Phosphor kind icons, and engineRef", () => {
		const index = buildIndex(tinyArtifact);
		const view: EngineView = {
			arrangeIds: null,
			belowHorizon: "dim",
			colorBy: "theme",
			entityMode: "popcorns",
			focusIds: null,
			highlightEdges: [],
			highlightIds: new Set(),
			matchIds: null,
			selectedId: null,
			spotlightIds: [],
			viewId: "mst",
		};

		const onSelect = vi.fn();
		const onCamera = vi.fn();
		const received: { current: MapEngine | null } = { current: null };
		const engineRef = vi.fn((engine: MapEngine | null) => {
			received.current = engine;
		});

		const { container, unmount } = render(
			<I18nProvider i18n={i18n}>
				<MapCanvas
					index={index}
					view={view}
					camera={{ type: "fit_all" }}
					animate={false}
					onSelect={onSelect}
					onCamera={onCamera}
					engineRef={engineRef}
					label="Interactive map of Tiny town listening"
				/>
			</I18nProvider>,
		);

		const canvas = screen.getByRole("img", {
			name: "Interactive map of Tiny town listening",
		});
		expect(canvas.tagName).toBe("CANVAS");

		const kindSlots = container.querySelectorAll("[data-kind]");
		expect(kindSlots.length).toBe(RECEIPT_KINDS.length);
		for (const slot of kindSlots) {
			expect(slot.querySelector("svg")).not.toBeNull();
		}

		const convSprite = container.querySelector('[data-sprite="conversation"]');
		expect(convSprite?.querySelector("svg")).not.toBeNull();

		expect(received.current).not.toBeNull();
		expect(received.current?.positions().size).toBe(index.popcorns.size);

		unmount();
		expect(engineRef).toHaveBeenLastCalledWith(null);
	});
});
