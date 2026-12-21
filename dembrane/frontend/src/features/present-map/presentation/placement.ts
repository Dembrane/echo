import { type Piece, tilt } from "./sequence";

export interface Surface {
	width: number;
	height: number;
}
export interface Seat extends Surface {
	x: number;
	y: number;
	scale: number;
	angle: number;
}
export interface Space {
	canvas: Surface;
	measure: (
		piece: Piece,
		words: string,
		lead: boolean,
		compact: boolean,
	) => Surface;
}
const padding = 12;
export const wordCount = (text: string) =>
	text.trim().split(/\s+/u).filter(Boolean).length;
export function intersects(a: Seat, b: Seat) {
	return (
		Math.abs(a.x - b.x) * 2 < a.width + b.width + padding * 2 &&
		Math.abs(a.y - b.y) * 2 < a.height + b.height + padding * 2
	);
}

export function seatOf(
	space: Space,
	piece: Piece,
	lead: boolean,
	manual: boolean,
	taken: readonly Seat[],
	seed: number,
): Seat | null {
	const { width: w, height: h } = space.canvas;
	if (w < 80 || h < 50) return null;
	const inset = Math.min(18, h * 0.06);
	const long = wordCount(piece.text) > 12;
	const angle = tilt(piece.id);
	const rand = (i: number) =>
		Math.sin((seed + 1) * 121.13 + i * 29) * 0.5 + 0.5;
	const positions: Array<[number, number]> = [];
	if (lead) positions.push([0.5, 0.5]);
	// The first voice takes centre stage. Then stagger the rest above and below it.
	const bands = long ? [0.32, 0.68] : [0.16, 0.5, 0.84];
	const offset = Math.floor(rand(2) * bands.length);
	for (let i = 0; i < bands.length; i++) {
		const y = bands[(i + offset) % bands.length] ?? 0.5;
		positions.push([0.38 + 0.24 * rand(i), y + (rand(i + 4) - 0.5) * 0.045]);
	}
	if (manual)
		for (let i = 0; i < 25; i++)
			positions.push([0.09 + rand(i + 9) * 0.82, 0.11 + rand(i + 35) * 0.78]);
	// Find the actual rendered bounds of the highlighted lines. Reserve room for
	// the source label and for every language face, including longer translations.
	for (const compact of [false, true]) {
		const faces = [
			piece.text,
			...(piece.translations ?? []).map((f) => f.text),
		];
		const sizes = faces.map((text) =>
			space.measure(piece, text, lead, compact),
		);
		const width = Math.max(...sizes.map((s) => s.width));
		const height = Math.max(...sizes.map((s) => s.height));
		if (width <= 0 || height <= 0) return null;
		const sin = Math.sin((Math.abs(angle) * Math.PI) / 180);
		const rotated = {
			height: height + sin * width,
			width: width + sin * height,
		};
		const fit = Math.min(
			1,
			(w - 2 * inset) / rotated.width,
			(h - 2 * inset) / rotated.height,
		);
		if (fit < 1 && !compact) continue;
		const box = { height: rotated.height * fit, width: rotated.width * fit };
		const clamp = (n: number, v: number, max: number) =>
			Math.max(inset + v / 2, Math.min(n * max, max - v / 2 - inset));
		for (const [u, v] of positions) {
			const seat = {
				...box,
				angle,
				scale: fit * (compact ? 0.8 : 1),
				x: clamp(u, box.width, w),
				y: clamp(v, box.height, h),
			};
			if (!taken.some((s) => intersects(s, seat))) return seat;
		}
	}
	return null;
}
