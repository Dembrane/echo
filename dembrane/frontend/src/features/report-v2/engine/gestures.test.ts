// @vitest-environment jsdom
import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { attachGestures, type GestureHandlers } from "./gestures";

function mounted() {
	const canvas = document.createElement("canvas");
	const actions = {
		onClick: vi.fn(),
		onEscape: vi.fn(),
		onFitAll: vi.fn(),
		onGlide: vi.fn(),
		onHover: vi.fn(),
		onInteractStart: vi.fn(),
		onKeyPan: vi.fn(),
		onKeyZoom: vi.fn(),
		onPan: vi.fn(),
		onPinch: vi.fn(),
		onWheelZoom: vi.fn(),
	} satisfies GestureHandlers;
	const detach = attachGestures(canvas, actions);
	return { actions, canvas, detach };
}

const at = (pointerId: number, clientX: number, clientY: number) => ({
	clientX,
	clientY,
	pointerId,
	pointerType: "touch",
});

describe("report and receipt canvas gestures", () => {
	it("takes a small movement as a tap and never selects a point after a drag", () => {
		const { canvas, actions } = mounted();
		fireEvent.pointerDown(canvas, at(1, 21, 30));
		fireEvent.pointerMove(canvas, at(1, 24, 30));
		fireEvent.pointerUp(canvas, at(1, 24, 30));
		expect(actions.onClick).toHaveBeenCalledWith(24, 30);
		fireEvent.pointerDown(canvas, at(2, 34, 41));
		fireEvent.pointerMove(canvas, at(2, 40, 52));
		fireEvent.pointerUp(canvas, at(2, 40, 52));
		expect(actions.onPan).toHaveBeenCalledWith(6, 11);
		expect(actions.onClick).toHaveBeenCalledTimes(1);
	});
	it("zooms around the fingers and returns to a one-finger drag", () => {
		const { canvas, actions } = mounted();
		fireEvent.pointerDown(canvas, at(1, 10, 20));
		fireEvent.pointerDown(canvas, at(2, 30, 20));
		fireEvent.pointerMove(canvas, at(2, 50, 20));
		expect(actions.onPinch).toHaveBeenCalledWith(2, 20, 20, 10, 0);
		fireEvent.pointerUp(canvas, at(2, 50, 20));
		fireEvent.pointerMove(canvas, at(1, 10, 36));
		expect(actions.onPan).toHaveBeenCalledWith(0, 16);
		fireEvent.pointerUp(canvas, at(1, 10, 36));
		expect(actions.onClick).not.toHaveBeenCalled();
	});
	it("drops cancelled touches and ignores secondary clicks", () => {
		const { canvas, actions } = mounted();
		fireEvent.pointerDown(canvas, {
			...at(1, 8, 2),
			button: 2,
			pointerType: "mouse",
		});
		fireEvent.pointerMove(canvas, at(1, 30, 24));
		fireEvent.pointerDown(canvas, at(2, 50, 20));
		fireEvent.lostPointerCapture(canvas, at(2, 50, 20));
		fireEvent.pointerMove(canvas, at(2, 70, 30));
		expect(actions.onPan).not.toHaveBeenCalled();
		expect(actions.onPinch).not.toHaveBeenCalled();
	});
	it("anchors the wheel to the cursor and detaches cleanly", () => {
		const { canvas, actions, detach } = mounted();
		fireEvent.wheel(canvas, { clientX: 21, clientY: 45, deltaY: -40 });
		const [factor, x, y] = actions.onWheelZoom.mock.calls[0];
		expect(factor).toBeGreaterThan(1);
		expect([x, y]).toEqual([21, 45]);
		detach();
		fireEvent.wheel(canvas, { deltaY: -40 });
		expect(actions.onWheelZoom).toHaveBeenCalledTimes(1);
	});
});
