// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Camera } from "./camera";
import { type PanZoom, usePanZoom } from "./usePanZoom";

let api: PanZoom | null = null;

const Stage = ({
	enabled = true,
	onChange,
	onTap,
}: {
	enabled?: boolean;
	onChange: (c: Camera) => void;
	onTap?: (target: EventTarget | null) => boolean;
}) => {
	const ref = useRef<HTMLDivElement>(null);
	api = usePanZoom(ref, {
		enabled,
		initial: { k: 1, x: 0, y: 0 },
		max: 2.4,
		min: 0.4,
		onChange,
		onTap,
	});
	return (
		<div ref={ref} data-testid="stage">
			<span data-testid="card" />
		</div>
	);
};

const setup = (props: Partial<Parameters<typeof Stage>[0]> = {}) => {
	const onChange = vi.fn<(c: Camera) => void>();
	const view = render(<Stage onChange={onChange} {...props} />);
	return { onChange, stage: view.getByTestId("stage"), view };
};

const last = (fn: { mock: { calls: [Camera][] } }) =>
	fn.mock.calls[fn.mock.calls.length - 1]?.[0];

const at = (pointerId: number, clientX: number, clientY: number) => ({
	clientX,
	clientY,
	pointerId,
});

afterEach(() => {
	cleanup();
	api = null;
});

describe("usePanZoom", () => {
	it("pans by a one-pointer drag's delta", () => {
		const { stage, onChange } = setup();
		fireEvent.pointerDown(stage, at(1, 10, 10));
		fireEvent.pointerMove(stage, at(1, 40, 30));
		fireEvent.pointerUp(stage, at(1, 40, 30));
		expect(last(onChange)).toEqual({ k: 1, x: 30, y: 20 });
	});

	it("ignores a right click, and a lost capture ends the drag", () => {
		const { stage, onChange } = setup();
		fireEvent.pointerDown(stage, {
			...at(1, 10, 10),
			button: 2,
			pointerType: "mouse",
		});
		fireEvent.pointerMove(stage, at(1, 40, 30));
		expect(onChange).not.toHaveBeenCalled();
		fireEvent.pointerDown(stage, {
			...at(2, 10, 10),
			button: 0,
			pointerType: "mouse",
		});
		fireEvent(
			stage,
			Object.assign(new Event("lostpointercapture"), { pointerId: 2 }),
		);
		fireEvent.pointerMove(stage, at(2, 40, 30));
		expect(onChange).not.toHaveBeenCalled();
	});

	it("zooms around the midpoint when two pointers move apart", () => {
		const { stage, onChange } = setup();
		fireEvent.pointerDown(stage, at(1, 90, 100));
		fireEvent.pointerDown(stage, at(2, 110, 100));
		fireEvent.pointerMove(stage, at(2, 130, 100));
		// The pointers were 20 apart and are 40 apart: k doubles. The first midpoint (100,
		// 100) stays under the fingers, then the midpoint's own move (to 110) pans.
		const cam = last(onChange) as Camera;
		expect(cam.k).toBeCloseTo(2);
		expect((100 - (cam.x - 10)) / cam.k).toBeCloseTo(100);
		expect((100 - cam.y) / cam.k).toBeCloseTo(100);
	});

	it("zooms around the cursor with the wheel, and k stays in range", () => {
		const { stage, onChange } = setup();
		fireEvent.wheel(stage, { clientX: 50, clientY: 60, deltaY: -100 });
		const cam = last(onChange) as Camera;
		expect(cam.k).toBeCloseTo(Math.exp(0.15));
		expect((50 - cam.x) / cam.k).toBeCloseTo(50);
		expect((60 - cam.y) / cam.k).toBeCloseTo(60);
		fireEvent.wheel(stage, {
			clientX: 0,
			clientY: 0,
			ctrlKey: true,
			deltaY: -5000,
		});
		expect(last(onChange)?.k).toBe(2.4);
		fireEvent.wheel(stage, { clientX: 0, clientY: 0, deltaY: 50000 });
		expect(last(onChange)?.k).toBe(0.4);
	});

	it("reports a press under 6 px as a tap, with what was pressed", () => {
		const onTap = vi.fn(() => true);
		const { view } = setup({ onTap });
		const card = view.getByTestId("card");
		fireEvent.pointerDown(card, at(1, 10, 10));
		fireEvent.pointerMove(card, at(1, 13, 12));
		fireEvent.pointerUp(card, at(1, 13, 12));
		expect(onTap).toHaveBeenCalledTimes(1);
		expect((onTap.mock.calls[0] as unknown[])[0]).toBe(card);
	});

	it("does nothing while disabled", () => {
		const { stage, onChange } = setup({ enabled: false });
		fireEvent.pointerDown(stage, at(1, 10, 10));
		fireEvent.pointerMove(stage, at(1, 40, 30));
		fireEvent.wheel(stage, { clientX: 0, clientY: 0, deltaY: -100 });
		fireEvent.keyDown(stage, { key: "+" });
		expect(onChange).not.toHaveBeenCalled();
	});

	it("moves programmatically even while gestures are off", () => {
		const { onChange } = setup({ enabled: false });
		api?.set({ k: 2, x: 5, y: 6 });
		expect(last(onChange)).toEqual({ k: 2, x: 5, y: 6 });
		expect(api?.camera()).toEqual({ k: 2, x: 5, y: 6 });
	});
});
