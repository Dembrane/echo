// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useCardGestures } from "./useCardGestures";

const handlers = () => ({
	onDown: vi.fn(),
	onLeft: vi.fn(),
	onRight: vi.fn(),
	onUp: vi.fn(),
});

const Card = ({
	canVertical,
	on,
}: {
	canVertical: boolean;
	on: ReturnType<typeof handlers>;
}) => {
	const ref = useRef<HTMLDivElement>(null);
	useCardGestures(ref, { canVertical, enabled: true, ...on });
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

const drag = (
	canVertical: boolean,
	to: [number, number],
	from: "card" | "button" = "card",
) => {
	const on = handlers();
	const { getByTestId, getByRole } = render(
		<Card canVertical={canVertical} on={on} />,
	);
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

it("fires each direction once past 68 px", () => {
	expect(fired(drag(true, [80, 0]))).toEqual(["onRight:1"]);
	expect(fired(drag(true, [-80, 0]))).toEqual(["onLeft:1"]);
	expect(fired(drag(true, [0, -80]))).toEqual(["onUp:1"]);
	expect(fired(drag(true, [0, 80]))).toEqual(["onDown:1"]);
});

it("fires nothing under 68 px", () => {
	expect(fired(drag(true, [60, 0]))).toEqual([]);
});

it("fires nothing on a diagonal drag", () => {
	expect(fired(drag(true, [90, 80]))).toEqual([]);
});

it("fires nothing on a vertical drag while the stage scrolls", () => {
	expect(fired(drag(false, [0, -90]))).toEqual([]);
});

it("fires nothing on a drag that starts on a button", () => {
	expect(fired(drag(true, [90, 0], "button"))).toEqual([]);
});

it("follows only the finger that started the drag", () => {
	const on = handlers();
	const { getByTestId } = render(<Card canVertical on={on} />);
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
	const { getByTestId } = render(<Card canVertical on={on} />);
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
