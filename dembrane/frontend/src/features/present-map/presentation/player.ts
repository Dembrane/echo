import { type Seat, type Space, seatOf, wordCount } from "./placement";
import { type Piece, type PlayOrder, Sequence } from "./sequence";

const enterMs = 1300;
// In the original keyframes the words stay invisible while the kernel
// swells. Open on the pop itself, then play the full sequence from turn two.
export const openingOffset = (serial: number) =>
	serial === 1 ? enterMs * 0.62 : 0;
const flipMs = 620;
const fadeMs = 400;
const gapMs = 2400;
const readTime = (s: string) => Math.min(24_000, 3000 + 500 * wordCount(s));

export interface Appearance {
	id: string;
	serial: number;
	seat: Seat;
	lead: boolean;
	keyed: boolean;
	entering: boolean;
	fading: boolean;
	flip: number;
	face: number;
	until: number;
	arrived: number;
	held: boolean;
}

export type OnStage = Pick<
	Appearance,
	"id" | "serial" | "lead" | "keyed" | "face" | "entering" | "fading"
>;

/** Keep the visible subject when the original lead is fading out. */
export function stageFocusId(
	live?: readonly Pick<OnStage, "id" | "lead" | "fading">[] | null,
) {
	return (
		live?.find((p) => p.lead && !p.fading)?.id ??
		live?.find((p) => !p.fading)?.id
	);
}

/** Leave layout, device motion preferences and the words themselves local. */
export function programOf(live: readonly Appearance[]): OnStage[] {
	return live.map(({ id, serial, lead, keyed, face, entering, fading }) => ({
		entering,
		face,
		fading,
		id,
		keyed,
		lead,
		serial,
	}));
}

/** One playhead for automatic and manually triggered appearances. Only advance
 * it while the stage is visible. Opening a slide freezes it at this instant. */
export class Player {
	private opening?: readonly OnStage[];

	constructor(opening?: readonly OnStage[]) {
		this.opening = opening;
	}

	private sequence = new Sequence();
	private now = 0;
	private last = Number.NEGATIVE_INFINITY;
	private serial = 0;
	private nextFace = new Map<string, number>();
	private played = new Map<string, Map<string, string>>();
	private order: PlayOrder = "shuffle";
	private queue: Piece[] = [];
	private items = new Map<string, Piece>();
	private reduced = false;
	private space: Space | null = null;
	private pendingKey: string | null = null;
	live: Appearance[] = [];

	/** Pause between Map surfaces. Keep the turn, timing and ids, never the
	 * words or a measurement closure pointing at a detached document. The
	 * next update checks every id against the new, authorised set of pieces. */
	park() {
		this.space = null;
		this.items.clear();
		this.queue = [];
		this.played.clear();
		this.nextFace.clear();
		this.pendingKey = null;
		this.live = this.live
			.filter((a) => !a.fading)
			.map((a) => ({
				...a,
				entering: false,
				face: 0,
				flip: 0,
				held: false,
			}));
		return this;
	}

	update(
		items: Piece[],
		order: PlayOrder,
		space: Space,
		reduced: boolean,
		startId?: string | null,
		follow?: readonly OnStage[] | null,
	) {
		const resized =
			this.space?.canvas.width !== space.canvas.width ||
			this.space.canvas.height !== space.canvas.height;
		const restart = this.order !== order;
		if (restart) {
			this.sequence = new Sequence();
			this.live = [];
			this.last = Number.NEGATIVE_INFINITY;
			this.nextFace.clear();
			this.played.clear();
			this.pendingKey = null;
		}
		if (!this.serial && startId) this.sequence.request(startId);
		this.order = order;
		this.queue = items;
		this.sequence.prune(items);
		this.space = space;
		this.reduced = reduced;
		const previous = this.items;
		this.items = new Map(items.map((p) => [p.id, p]));
		for (const id of this.nextFace.keys())
			if (!this.items.has(id)) this.nextFace.delete(id);
		for (const id of this.played.keys()) {
			const now = this.items.get(id);
			const was = previous.get(id);
			if (!now || was?.text !== now.text) {
				this.played.delete(id);
				this.nextFace.delete(id);
				continue;
			}
			if (was.translations === now.translations) continue;
			const owed = this.owed(now);
			if (owed < 0) this.nextFace.delete(id);
			else if (!this.live.some((a) => a.id === id && !a.fading))
				this.nextFace.set(id, owed + 1);
		}
		if (follow) {
			this.opening = undefined;
			this.follow(follow, space);
			return;
		}
		if (this.opening && space.canvas.width && space.canvas.height) {
			const start = this.opening.filter(
				(a) => !a.fading && this.items.has(a.id),
			);
			this.opening = undefined;
			if (start.length) {
				this.follow(
					start.map((a) => ({ ...a, entering: false })),
					space,
				);
				if (this.live.length) return;
			}
		}
		const placed: Appearance[] = [];
		for (const old of this.live) {
			const piece = this.items.get(old.id);
			if (!piece) continue;
			const was = previous.get(old.id);
			const changed =
				!!was && (was.text !== piece.text || was.kind !== piece.kind);
			const languages =
				was?.translations !== piece.translations &&
				JSON.stringify(was?.translations) !==
					JSON.stringify(piece.translations);
			if (changed || resized || languages) {
				const seat = seatOf(
					space,
					piece,
					old.lead,
					old.keyed,
					placed.map((p) => p.seat),
					old.serial,
				);
				if (!seat) {
					if (languages && piece.translations?.length)
						this.nextFace.set(old.id, 1);
					continue;
				}
				const prev = was?.translations?.[old.face - 1];
				const next = prev
					? (piece.translations?.findIndex(
							(f) => f.language === prev.language && f.text === prev.text,
						) ?? -1)
					: -1;
				const face = changed ? 0 : next + 1;
				const refresh = changed || (old.face !== 0 && face === 0);
				const until = refresh
					? this.now + readTime(piece.text)
					: old.until === Number.POSITIVE_INFINITY && languages
						? this.now + gapMs
						: old.until;
				placed.push({
					...old,
					face,
					seat,
					until,
					...(refresh ? { fading: false, flip: 0 } : {}),
				});
			} else
				placed.push(
					old.until === Number.POSITIVE_INFINITY && items.length > 1
						? { ...old, until: this.now + gapMs }
						: old,
				);
		}
		this.live = placed;
		this.advance(0);
	}

	/** Reproduce the current turn even when the projector opened late. Prefer
	 * legible, non-overlapping lines if a small screen cannot fit every phrase.
	 * The ordinary clock resumes here when the reader takes over. */
	private follow(program: readonly OnStage[], space: Space) {
		const next: Appearance[] = [];
		this.pendingKey = null;
		for (const turn of program) {
			const p = this.items.get(turn.id);
			if (!p || next.some((a) => a.id === turn.id)) continue;
			const prior = this.live.find(
				(a) => a.id === turn.id && a.serial === turn.serial,
			);
			const seat = seatOf(
				space,
				p,
				turn.lead,
				true,
				next.map((a) => a.seat),
				turn.serial,
			);
			if (!seat) continue;
			const face = p.translations?.[turn.face - 1] ? turn.face : 0;
			if (!prior) this.sequence.land(p, turn.keyed);
			this.serial = Math.max(this.serial, turn.serial);
			next.push({
				...turn,
				arrived: this.now,
				entering: !this.reduced && turn.entering,
				face,
				flip: prior && prior.face !== face && !this.reduced ? this.now : 0,
				held: false,
				seat,
				until: this.now + (turn.fading ? fadeMs : readTime(p.text)),
			});
		}
		this.live = next;
		this.last = this.now;
	}

	private owed(piece: Piece) {
		const shown = this.played.get(piece.id);
		return (
			piece.translations?.findIndex((f) => f.text !== shown?.get(f.language)) ??
			-1
		);
	}

	private mark(piece: Piece, face: number) {
		const shown = this.played.get(piece.id) ?? new Map<string, string>();
		const f = piece.translations?.[face - 1];
		if (f) shown.set(f.language, f.text);
		else if (this.owed(piece) < 0) shown.clear();
		this.played.set(piece.id, shown);
	}

	private put(piece: Piece, keyed: boolean) {
		if (
			!this.space ||
			this.live.length >= 5 ||
			this.live.some((p) => p.id === piece.id)
		)
			return false;
		const lead = !this.live.length;
		const bands = this.live.reduce(
			(n, a) =>
				n +
				(a.keyed
					? 0
					: wordCount(this.items.get(a.id)?.text ?? "") > 12
						? 2
						: 1),
			0,
		);
		if (!keyed && bands + (wordCount(piece.text) > 12 ? 2 : 1) > 3)
			return false;
		const seat = seatOf(
			this.space,
			piece,
			lead,
			keyed,
			this.live.map((p) => p.seat),
			this.serial + 1,
		);
		if (!seat) return false;
		const face = keyed ? 0 : (this.nextFace.get(piece.id) ?? 0);
		this.mark(piece, face);
		const words = piece.translations?.[face - 1]?.text ?? piece.text;
		const serial = ++this.serial;
		this.live = [
			...this.live,
			{
				arrived: this.now,
				entering: !this.reduced,
				face,
				fading: false,
				flip: 0,
				held: false,
				id: piece.id,
				keyed,
				lead,
				seat,
				serial,
				until:
					this.now +
					(this.reduced ? 0 : enterMs * 0.7 - openingOffset(serial)) +
					(keyed ? 30_000 : readTime(words)),
			},
		];
		this.nextFace.delete(piece.id);
		this.sequence.land(piece, keyed);
		this.last = this.now;
		return true;
	}

	/** Pause on words people can read, even during a pop or a language flip.
	 * A key played while paused also goes straight to its reading position. */
	settle() {
		if (this.live.some((a) => a.entering || a.fading || a.flip))
			this.live = this.live.map((a) => ({
				...a,
				entering: false,
				fading: false,
				flip: 0,
			}));
	}

	/** One key never displaces a phrase the reader is holding. */
	key(id: string, toggle: boolean) {
		const piece = this.items.get(id);
		if (!piece) return;
		const old = this.live.find((p) => p.id === id);
		if (old) {
			this.live = toggle
				? this.live.filter((p) => p !== old)
				: this.live.map((p) =>
						p === old
							? { ...p, fading: false, keyed: true, until: this.now + 30_000 }
							: p,
					);
			return;
		}
		if (this.put(piece, true)) return;
		const evicted = this.live.find((p) => !p.held);
		if (!evicted) return;
		this.live = this.live.filter((p) => p !== evicted);
		if (!this.put(piece, true)) this.pendingKey = id;
	}

	hold(id: string, on: boolean) {
		this.live = this.live.map((p) =>
			p.id !== id
				? p
				: {
						...p,
						fading: false,
						held: on,
						until: Math.max(p.until, this.now + 1800),
					},
		);
	}

	advance(ms: number) {
		this.now += ms;
		const remaining: Appearance[] = [];
		let changed = false;
		for (const a of this.live) {
			const piece = this.items.get(a.id);
			if (!piece) {
				changed = true;
				continue;
			}
			if (
				a.entering &&
				this.now >= a.arrived + enterMs - openingOffset(a.serial)
			) {
				remaining.push({ ...a, entering: false });
				changed = true;
				continue;
			}
			if (a.flip > 0 && this.now >= a.flip + flipMs) {
				remaining.push({ ...a, flip: 0 });
				changed = true;
				continue;
			}
			if (a.held || this.now < a.until) {
				remaining.push(a);
				continue;
			}
			changed = true;
			if (a.fading) continue;
			// A late language may precede the current face in the list.
			const index = this.owed(piece);
			const translation = piece.translations?.[index];
			if (translation) {
				const read = readTime(translation.text);
				if (
					this.now - a.arrived + read + (this.reduced ? 0 : flipMs) <=
					24000
				) {
					this.mark(piece, index + 1);
					remaining.push({
						...a,
						face: index + 1,
						flip: this.reduced ? 0 : this.now,
						until: this.now + read + (this.reduced ? 0 : flipMs),
					});
					continue;
				}
				this.nextFace.set(piece.id, index + 1);
			}
			// A lone phrase can be read in peace, with no fade-and-repeat flicker.
			if (this.queue.length === 1 && !piece.translations?.length) {
				remaining.push({ ...a, until: Number.POSITIVE_INFINITY });
			} else if (!this.reduced)
				remaining.push({ ...a, fading: true, until: this.now + fadeMs });
		}
		if (changed) this.live = remaining;
		if (this.pendingKey) {
			const next = this.items.get(this.pendingKey);
			if (!next || this.put(next, true)) this.pendingKey = null;
			else return;
		}
		if (
			!this.queue.length ||
			(this.live.length && this.now - this.last < gapMs)
		)
			return;
		const active = new Set(this.live.map((a) => a.id));
		const next = this.sequence.next(
			this.queue,
			active,
			this.order,
			this.nextFace,
		);
		if (next) this.put(next, false);
	}
}
