// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useCardGestures } from "./useCardGestures";

const handlers = () => ({
	onLeft: vi.fn(),
	onRight: vi.fn(),
});

const Card = ({ on }: { on: ReturnType<typeof handlers> }) => {
	const ref = useRef<HTMLDivElement>(null);
	useCardGestures(ref, { enabled: true, ...on });
	return (
		<div ref={ref} data-testid="card">
			<button type="button">Keep</button>
		</div>
	);
};

/** jsdom has no PointerEvent: a MouseEvent named like one carries the coordinates. */
const pointer = (
	target: Element,
	type: string,
	x: number,
	y: number,
	pointerId = 1,
) =>
	act(() => {
		const event = new MouseEvent(type, {
			bubbles: true,
			clientX: x,
			clientY: y,
		});
		Object.defineProperty(event, "pointerId", { value: pointerId });
		target.dispatchEvent(event);
	});

const drag = (to: [number, number], from: "card" | "button" = "card") => {
	const on = handlers();
	const { getByTestId, getByRole } = render(<Card on={on} />);
	const card = getByTestId("card");
	const target = from === "card" ? card : getByRole("button");
	pointer(target, "pointerdown", 100, 100);
	pointer(card, "pointermove", 100 + to[0] / 2, 100 + to[1] / 2);
	pointer(card, "pointermove", 100 + to[0], 100 + to[1]);
	pointer(card, "pointerup", 100 + to[0], 100 + to[1]);
	cleanup();
	return on;
};

afterEach(cleanup);

const fired = (on: ReturnType<typeof handlers>) =>
	Object.entries(on)
		.filter(([, fn]) => fn.mock.calls.length > 0)
		.map(([name, fn]) => `${name}:${fn.mock.calls.length}`);

it("fires left and right once past 68 px", () => {
	expect(fired(drag([80, 0]))).toEqual(["onRight:1"]);
	expect(fired(drag([-80, 0]))).toEqual(["onLeft:1"]);
});

it("fires nothing under 68 px", () => {
	expect(fired(drag([60, 0]))).toEqual([]);
});

it("fires nothing on a diagonal drag", () => {
	expect(fired(drag([90, 80]))).toEqual([]);
});

it("leaves a vertical drag to the scroll, up or down", () => {
	expect(fired(drag([0, -120]))).toEqual([]);
	expect(fired(drag([0, 120]))).toEqual([]);
});

it("does not lock or tint the card on a vertical drag", () => {
	const on = handlers();
	const { getByTestId } = render(<Card on={on} />);
	const card = getByTestId("card");
	pointer(card, "pointerdown", 100, 100);
	pointer(card, "pointermove", 100, 200);
	// A sideways turn after the drag went vertical still does nothing.
	pointer(card, "pointermove", 250, 200);
	expect(card.dataset.dragging).toBeUndefined();
	expect(card.dataset.intent).toBeUndefined();
	pointer(card, "pointerup", 250, 200);
	expect(fired(on)).toEqual([]);
});

it("fires nothing on a drag that starts on a button", () => {
	expect(fired(drag([90, 0], "button"))).toEqual([]);
});

it("follows only the finger that started the drag", () => {
	const on = handlers();
	const { getByTestId } = render(<Card on={on} />);
	const card = getByTestId("card");
	pointer(card, "pointerdown", 100, 100, 1);
	// A second finger lands and lifts far to the left: nothing fires, the drag goes on.
	pointer(card, "pointerdown", 300, 100, 2);
	pointer(card, "pointermove", 140, 100, 1);
	pointer(card, "pointermove", 0, 100, 2);
	pointer(card, "pointerup", 0, 100, 2);
	expect(fired(on)).toEqual([]);
	expect(card.dataset.intent).toBe("right");
	pointer(card, "pointerup", 190, 100, 1);
	expect(fired(on)).toEqual(["onRight:1"]);
});

it("springs back when the browser takes the pointer away", () => {
	const on = handlers();
	const { getByTestId } = render(<Card on={on} />);
	const card = getByTestId("card");
	pointer(card, "pointerdown", 100, 100);
	pointer(card, "pointermove", 190, 100);
	expect(card.dataset.dragging).toBe("");
	pointer(card, "lostpointercapture", 190, 100);
	expect(card.dataset.dragging).toBeUndefined();
	expect(card.style.transform).toBe("");
	pointer(card, "pointerup", 190, 100);
	expect(fired(on)).toEqual([]);
});
