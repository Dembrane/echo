/**
 * Keeps a drawing of a tree flat while its cards move: a move is accepted only when none of the
 * moved card's lines then crosses another line, and the number of cards sitting on a line they
 * do not belong to does not grow. Started from a flat drawing, every accepted move leaves it flat.
 * Scaling every position by one factor keeps it flat too, so the overlap pass may still do that.
 */

type XY = { x: number; y: number };

export interface PlanarGuard {
	/**
	 * Moves node i to (x, y) when that keeps the drawing flat; returns whether it moved. With
	 * `fewer`, the move must also lower the count of cards on lines around node i.
	 */
	move(i: number, x: number, y: number, fewer?: boolean): boolean;
	/** Re-reads every position after a move made outside the guard (a shift or a scale). */
	sync(): void;
	/** Pairs of lines that cross. */
	crossings(): number;
	/** Each card on a line it does not end, as [line index, card index]. */
	hits(): Array<[number, number]>;
}

const cross = (o: XY, a: XY, b: XY) =>
	(a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Whether segments p1-p2 and p3-p4 cross at a point inside both. */
export function segmentsCross(p1: XY, p2: XY, p3: XY, p4: XY): boolean {
	if (
		Math.max(p1.x, p2.x) < Math.min(p3.x, p4.x) ||
		Math.max(p3.x, p4.x) < Math.min(p1.x, p2.x) ||
		Math.max(p1.y, p2.y) < Math.min(p3.y, p4.y) ||
		Math.max(p3.y, p4.y) < Math.min(p1.y, p2.y)
	)
		return false;
	return (
		cross(p1, p2, p3) * cross(p1, p2, p4) < 0 &&
		cross(p3, p4, p1) * cross(p3, p4, p2) < 0
	);
}

/** Whether the segment a-b passes through the box centred on c with half sizes hw, hh. */
export function segmentHitsBox(
	a: XY,
	b: XY,
	c: XY,
	hw: number,
	hh: number,
): boolean {
	const minX = c.x - hw;
	const maxX = c.x + hw;
	const minY = c.y - hh;
	const maxY = c.y + hh;
	if (
		Math.max(a.x, b.x) < minX ||
		Math.min(a.x, b.x) > maxX ||
		Math.max(a.y, b.y) < minY ||
		Math.min(a.y, b.y) > maxY
	)
		return false;
	let t0 = 0;
	let t1 = 1;
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const p = [-dx, dx, -dy, dy];
	const q = [a.x - minX, maxX - a.x, a.y - minY, maxY - a.y];
	for (let k = 0; k < 4; k++) {
		if (p[k] === 0) {
			if (q[k] < 0) return false;
			continue;
		}
		const r = q[k] / p[k];
		if (p[k] < 0) {
			if (r > t1) return false;
			if (r > t0) t0 = r;
		} else {
			if (r < t0) return false;
			if (r < t1) t1 = r;
		}
	}
	return t1 > t0;
}

/**
 * Lines and cards are kept in a grid of cells; a move checks only what shares a cell with the
 * moved card or its lines.
 */
export function planarGuard(
	nodes: XY[],
	edges: ReadonlyArray<readonly [number, number]>,
	card: { w: number; h: number },
	pad: number,
): PlanarGuard {
	const hw = card.w / 2 + pad;
	const hh = card.h / 2 + pad;
	const cell = 2 * Math.max(hw, hh);
	const incident: number[][] = nodes.map(() => []);
	edges.forEach(([a, b], e) => {
		incident[a].push(e);
		incident[b].push(e);
	});

	// Grid: cell key -> line ids and card ids; each item remembers the keys it is in.
	const lineCells = new Map<number, number[]>();
	const cardCells = new Map<number, number[]>();
	const lineKeys: number[][] = edges.map(() => []);
	const cardKeys: number[][] = nodes.map(() => []);
	const key = (cx: number, cy: number) => cx * 1_000_003 + cy;
	const keysOf = (minX: number, minY: number, maxX: number, maxY: number) => {
		const out: number[] = [];
		const x0 = Math.floor(minX / cell);
		const x1 = Math.floor(maxX / cell);
		const y0 = Math.floor(minY / cell);
		const y1 = Math.floor(maxY / cell);
		for (let cx = x0; cx <= x1; cx++)
			for (let cy = y0; cy <= y1; cy++) out.push(key(cx, cy));
		return out;
	};
	const lineBox = (e: number) => {
		const [a, b] = edges[e];
		const p = nodes[a];
		const q = nodes[b];
		return [
			Math.min(p.x, q.x),
			Math.min(p.y, q.y),
			Math.max(p.x, q.x),
			Math.max(p.y, q.y),
		] as const;
	};
	const place = (
		cells: Map<number, number[]>,
		keys: number[][],
		id: number,
		next: number[],
	) => {
		const previous = keys[id];
		if (
			previous.length === next.length &&
			previous.every((k, i) => k === next[i])
		)
			return;
		for (const k of previous) {
			const list = cells.get(k) as number[];
			const pos = list.indexOf(id);
			list[pos] = list[list.length - 1];
			list.pop();
		}
		for (const k of next) {
			const list = cells.get(k);
			if (list) list.push(id);
			else cells.set(k, [id]);
		}
		keys[id] = next;
	};
	const placeLine = (e: number) =>
		place(lineCells, lineKeys, e, keysOf(...lineBox(e)));
	const placeCard = (i: number) => {
		const n = nodes[i];
		place(
			cardCells,
			cardKeys,
			i,
			keysOf(n.x - hw, n.y - hh, n.x + hw, n.y + hh),
		);
	};
	const sync = () => {
		lineCells.clear();
		cardCells.clear();
		for (const keys of lineKeys) keys.length = 0;
		for (const keys of cardKeys) keys.length = 0;
		for (let e = 0; e < edges.length; e++) placeLine(e);
		for (let i = 0; i < nodes.length; i++) placeCard(i);
	};
	sync();

	// Stamps de-duplicate the items gathered from several cells.
	const lineSeen = new Int32Array(edges.length);
	const cardSeen = new Int32Array(nodes.length);
	let stamp = 0;
	const gather = (
		cells: Map<number, number[]>,
		seen: Int32Array,
		keys: number[],
		out: number[],
	) => {
		for (const k of keys)
			for (const id of cells.get(k) ?? [])
				if (seen[id] !== stamp) {
					seen[id] = stamp;
					out.push(id);
				}
	};

	const crossesAny = (i: number) => {
		for (const e of incident[i]) {
			const [a, b] = edges[e];
			stamp++;
			const near: number[] = [];
			gather(lineCells, lineSeen, keysOf(...lineBox(e)), near);
			for (const f of near) {
				if (f === e) continue;
				const [c, d] = edges[f];
				if (c === a || c === b || d === a || d === b) continue;
				if (segmentsCross(nodes[a], nodes[b], nodes[c], nodes[d])) return true;
			}
		}
		return false;
	};

	/** Cards on lines that involve node i: its lines over other cards, other lines over its card. */
	const hitsOf = (i: number) => {
		let hits = 0;
		for (const e of incident[i]) {
			const [a, b] = edges[e];
			const [x0, y0, x1, y1] = lineBox(e);
			stamp++;
			const near: number[] = [];
			// Cards already occupy every cell their padded box touches.
			gather(cardCells, cardSeen, keysOf(x0, y0, x1, y1), near);
			for (const k of near) {
				if (k === a || k === b) continue;
				if (segmentHitsBox(nodes[a], nodes[b], nodes[k], hw, hh)) hits++;
			}
		}
		const n = nodes[i];
		stamp++;
		const near: number[] = [];
		gather(
			lineCells,
			lineSeen,
			keysOf(n.x - hw, n.y - hh, n.x + hw, n.y + hh),
			near,
		);
		for (const f of near) {
			const [c, d] = edges[f];
			if (c === i || d === i) continue;
			if (segmentHitsBox(nodes[c], nodes[d], n, hw, hh)) hits++;
		}
		return hits;
	};

	const reindex = (i: number) => {
		placeCard(i);
		for (const e of incident[i]) placeLine(e);
	};

	return {
		crossings() {
			let crossings = 0;
			for (let e = 0; e < edges.length; e++) {
				const [a, b] = edges[e];
				for (let f = e + 1; f < edges.length; f++) {
					const [c, d] = edges[f];
					if (c === a || c === b || d === a || d === b) continue;
					if (segmentsCross(nodes[a], nodes[b], nodes[c], nodes[d]))
						crossings++;
				}
			}
			return crossings;
		},
		hits() {
			const out: Array<[number, number]> = [];
			edges.forEach(([a, b], e) => {
				for (let k = 0; k < nodes.length; k++)
					if (
						k !== a &&
						k !== b &&
						segmentHitsBox(nodes[a], nodes[b], nodes[k], hw, hh)
					)
						out.push([e, k]);
			});
			return out;
		},
		move(i, x, y, fewer = false) {
			if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
			const node = nodes[i];
			const ox = node.x;
			const oy = node.y;
			const before = hitsOf(i);
			node.x = x;
			node.y = y;
			// Both predicates query other cards and non-incident lines. A
			// rejected move never needs to touch the spatial index.
			if (crossesAny(i) || hitsOf(i) > before - (fewer ? 1 : 0)) {
				node.x = ox;
				node.y = oy;
				return false;
			}
			reindex(i);
			return true;
		},
		sync,
	};
}
