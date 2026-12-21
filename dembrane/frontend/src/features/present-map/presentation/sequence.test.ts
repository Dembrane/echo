import { describe, expect, it } from "vitest";
import { tinyPublicArtifact } from "@/features/report-v2/contract/tiny.gen";
import { buildIndex } from "@/features/report-v2/model/index";
import { accepts, cycle } from "./KindLegend";
import { intersects, type Space } from "./placement";
import { Player, programOf, stageFocusId } from "./player";
import {
	marker,
	openingLine,
	type Piece,
	relatedFocus,
	Sequence,
	timeline,
} from "./sequence";

const item = (id: string, group: string, at = ""): Piece => ({
	at,
	group,
	id,
	label: group,
	marker: marker(1),
	text: id,
});
const a = item("first", "a");
const b = item("second", "a");
const c = item("third", "b");
const d = item("fourth", "c");
const rows = [a, b, c, d];
const space: Space = {
	canvas: { height: 600, width: 980 },
	measure: () => ({ height: 62, width: 400 }),
};

describe("Room playback", () => {
	it("retains a visible turn when the original lead fades", () => {
		const live = [
			{ fading: true, id: "first", lead: true },
			{ fading: false, id: "active", lead: false },
		];
		expect(stageFocusId(live)).toBe("active");
		expect(stageFocusId(live.slice(0, 1))).toBeUndefined();
		expect(
			stageFocusId([...live, { fading: false, id: "new", lead: true }]),
		).toBe("new");
	});
	it("keeps the original point in view across content changes, within the current filter", () => {
		const index = buildIndex(tinyPublicArtifact);
		const point = "tiny-pop-102";
		const owner = "tiny-conv-01";
		expect(relatedFocus(index, null, "conversations", point)).toBe(owner);
		expect(relatedFocus(index, null, "points", owner, point)).toBe(point);
		const allowed = new Set([owner, "tiny-pop-103"]);
		expect(relatedFocus(index, allowed, "points", owner, point)).toBe(
			"tiny-pop-103",
		);
		expect(
			relatedFocus(index, allowed, "points", "tiny-conv-02", point),
		).toBeNull();
		expect(relatedFocus(index, allowed, "conversations", "removed")).toBeNull();
	});

	it("opens directly on the first pop and keeps the original build-up for later turns", () => {
		const player = new Player();
		player.update(rows, "time", space, false);
		player.advance(500);
		expect(player.live[0]).toMatchObject({ entering: false, id: a.id });
		player.advance(2000);
		player.advance(500);
		expect(player.live[1]).toMatchObject({ entering: true, id: b.id });
		player.advance(850);
		expect(player.live[1]?.entering).toBe(false);
	});

	it("uses an actual line of the approved summary when a title is missing", () => {
		expect(openingLine("- A quiet wait.\n- No shelter.")).toBe("A quiet wait.");
		const long = "A longer wait ".repeat(20);
		const excerpt = openingLine(long);
		expect(excerpt.length).toBeLessThanOrEqual(160);
		expect(excerpt.endsWith("…")).toBe(true);
		expect(long.startsWith(excerpt.slice(0, -1))).toBe(true);
	});
	it("starts a separate preview at the paused turn using only authorised ids", () => {
		const live = new Player();
		live.update(rows, "time", space, false, c.id);
		live.advance(2500);
		const turns = programOf(live.live);
		expect(turns.map((t) => t.id)).toEqual([c.id, d.id]);
		const next = new Player(turns);
		next.update([a, c], "time", space, false);
		expect(next.live.map((p) => p.id)).toEqual([c.id]);
		expect(next.live[0]?.entering).toBe(false);
		next.advance(2700);
		expect(next.live.map((p) => p.id)).toEqual([c.id, a.id]);
		expect(programOf(live.live)).toEqual(turns);
		const revoked = new Player(turns);
		revoked.update([b], "time", space, true);
		expect(revoked.live.map((p) => p.id)).toEqual([b.id]);
	});
	it("resumes a detour on the same turn, with the current wording and no withdrawn phrases", () => {
		const player = new Player();
		player.update(rows, "time", space, true);
		player.advance(2500);
		player.hold(a.id, true);
		const turn = player.live.map((p) => p.serial);
		player.park();
		player.update(rows, "time", space, true);
		expect(player.live.map((p) => p.serial)).toEqual(turn);
		expect(player.live.every((p) => !p.held)).toBe(true);
		player.park();
		player.update([b, c, d], "time", space, true);
		expect(player.live.map((p) => p.id)).toEqual([b.id]);
		player.advance(2500);
		expect(player.live.map((p) => p.id)).toEqual([b.id, c.id]);
	});
	it("plays one kind, everything else (including unclassified phrases), then all types", () => {
		const input = [
			{ ...a, kind: "objection" as const },
			{ ...b, kind: "idea" as const },
			c,
		];
		const only = cycle(null, "objection");
		expect(input.filter((p) => accepts(only, p))).toEqual([input[0]]);
		const except = cycle(only, "objection");
		expect(input.filter((p) => accepts(except, p))).toEqual(input.slice(1));
		expect(cycle(except, "idea")).toEqual({ kind: "idea", mode: "only" });
		expect(cycle(except, "objection")).toBeNull();
	});
	it("leaves a readable phrase when paused just as it appears, including a manual cue", () => {
		const player = new Player();
		player.update(rows, "time", space, false);
		expect(player.live[0]?.entering).toBe(true);
		player.settle();
		player.key(d.id, true);
		player.settle();
		expect(player.live.map((p) => p.id)).toEqual([a.id, d.id]);
		expect(player.live.every((p) => !p.entering && !p.fading && !p.flip)).toBe(
			true,
		);
	});
	it("can join mid-turn with a different stage size, then take over playback locally", () => {
		const host = new Player();
		const room = new Player();
		host.update(rows, "time", space, false);
		host.advance(2500);
		host.key(d.id, false);
		const turns = programOf(host.live);
		expect(turns.length).toBeGreaterThan(1);
		const big = { ...space, canvas: { height: 1000, width: 1700 } };
		room.update(rows, "time", big, true, null, turns);
		expect(room.live.map((a) => a.id)).toEqual(turns.map((a) => a.id));
		expect(room.live.every((a) => !a.entering)).toBe(true);
		expect(room.live[0]?.seat.x).toBe(850);
		room.update(rows, "time", big, true);
		room.advance(5000);
		expect(room.live.map((a) => a.id)).not.toEqual(turns.map((a) => a.id));
	});

	it("will not replay a withdrawn point, unknown cue, or duplicate from the presenter", () => {
		const host = new Player();
		const room = new Player();
		host.update(rows, "time", space, false);
		host.advance(2500);
		const turns = programOf(host.live);
		room.update([b], "time", space, false, null, [...turns, ...turns]);
		expect(room.live.map((a) => a.id)).toEqual([b.id]);
		room.update([c], "time", space, false, null, turns);
		expect(room.live).toHaveLength(0);
	});
	it("gives other tables a turn before repeating the busiest one", () => {
		const seq = new Sequence();
		const play = (set: Piece[]) => {
			const p = seq.next(set, new Set(), "shuffle");
			if (p) seq.land(p);
			return p?.id;
		};
		expect(rows.map(() => play(rows))).toEqual([
			"first",
			"third",
			"fourth",
			"second",
		]);
		expect(play(rows)).toBe("third");
		expect(play([...rows, item("new", "a")])).toBe("new");
	});
	it("doesn't skip a long contribution when two bands are unavailable", () => {
		const player = new Player();
		const items = [
			a,
			c,
			{
				...b,
				text: "one two three four five six seven eight nine ten eleven twelve thirteen",
			},
			d,
		];
		player.update(items, "time", space, true);
		player.advance(2400);
		expect(player.live.map((p) => p.id)).toEqual(["first", "third"]);
		player.hold(a.id, true);
		player.advance(2400);
		expect(player.live.map((p) => p.id)).toEqual(["first", "third"]);
		player.advance(1200);
		expect(player.live.map((p) => p.id)).toEqual(["first", "second"]);
	});
	it("leads with one centred contribution and fits subsequent ones without overlap", () => {
		const player = new Player();
		player.update(rows, "shuffle", space, false);
		expect(player.live).toHaveLength(1);
		expect(player.live[0]?.seat).toMatchObject({ x: 490, y: 300 });
		for (let i = 0; i < 100; i++) {
			player.advance(200);
			for (const a of player.live)
				for (const b of player.live)
					if (b !== a) expect(intersects(a.seat, b.seat)).toBe(false);
		}
	});
	it("removes a hidden point immediately, including when held", () => {
		const player = new Player();
		player.update(rows, "time", space, true);
		player.hold(a.id, true);
		player.update([b, c, d], "time", space, true);
		expect(player.live.map((p) => p.id)).toEqual(["second"]);
		player.key(d.id, true);
		expect(player.live.at(-1)).toMatchObject({ id: d.id, keyed: true });
		player.key(d.id, true);
		expect(player.live.map((p) => p.id)).toEqual(["second"]);
	});
	it("doesn't reseat a playing contribution when more data arrives", () => {
		const player = new Player();
		player.update([a], "time", space, true);
		const first = player.live[0];
		player.advance(5400);
		player.update(rows, "time", space, true);
		expect(player.live[0]?.serial).toBe(first?.serial);
		expect(player.live.map((p) => p.id)).toEqual(["first", "second"]);
		player.advance(4000);
		expect(player.live.map((p) => p.id)).not.toContain("first");
	});
	it("changes language on the same spot and preserves reading time without motion", () => {
		const player = new Player();
		player.update(
			[{ ...a, translations: [{ language: "nl", text: "een bijdrage" }] }],
			"time",
			space,
			true,
		);
		const first = player.live[0];
		player.advance(3499);
		expect(player.live[0]?.face).toBe(0);
		player.advance(1);
		expect(player.live[0]).toMatchObject({
			face: 1,
			flip: 0,
			seat: first?.seat,
			serial: first?.serial,
		});
	});
	it("orders recorded days, compresses breaks, and never invents a date", () => {
		const result = timeline([
			d,
			item("next", "b", "2026-03-20"),
			item("start", "c", "2026-03-05"),
			item("again", "c", "2026-03-05"),
		]);
		expect(result.map((e) => e.piece.id)).toEqual([
			"start",
			"again",
			"next",
			"fourth",
		]);
		expect(result[3]?.at).toBeNull();
		expect(result[3]?.position).toBeCloseTo(1);
		expect(new Set(result.map((e) => e.position))).toHaveLength(4);
	});
	it("interleaves simultaneous tables and labels the next sitting without inventing spoken times", () => {
		const start = "2026-03-05T10:00:00Z";
		const played = timeline([
			{ ...item("early", "a", start), offsetMs: 2000 },
			{ ...item("late", "a", start), offsetMs: 480_000 },
			item("middle", "b", "2026-03-05T10:02:00Z"),
			item("afternoon", "c", "2026-03-05T14:00:00Z"),
		]);
		expect(played.map((m) => m.piece.id)).toEqual([
			"early",
			"middle",
			"late",
			"afternoon",
		]);
		expect(played.map((m) => m.startsSitting)).toEqual([
			true,
			false,
			false,
			true,
		]);
		expect(played[2]?.at).toEqual(Date.parse(start));
	});
	it("reserves the next fair turn for a translation arriving after its original left", () => {
		const player = new Player();
		player.update(rows, "shuffle", space, true);
		player.advance(2400);
		player.advance(1100);
		expect(player.live.map((p) => p.id)).toEqual([c.id]);
		const late = {
			...a,
			translations: [{ language: "nl", text: "een bijdrage" }],
		};
		player.update([late, b, c, d], "shuffle", space, true);
		player.advance(1400);
		expect(player.live.find((f) => f.id === a.id)?.face).toBe(1);
		player.advance(3600);
		player.update(
			[
				{ ...late, translations: [{ language: "nl", text: "een bijdrage" }] },
				b,
				c,
				d,
			],
			"shuffle",
			space,
			true,
		);
		player.advance(600);
		expect(player.live.find((f) => f.id === a.id)).toBeUndefined();
	});

	it("never squeezes an extra language into an exhausted 24 second reading budget", () => {
		const player = new Player();
		const multilingual = {
			...a,
			text: "voice ".repeat(24),
			translations: [{ language: "nl", text: "stem ".repeat(24) }],
		};
		player.update([multilingual], "shuffle", space, true);
		const serial = player.live[0]?.serial;
		player.advance(15000);
		expect(player.live[0]).toMatchObject({ face: 1, id: a.id });
		expect(player.live[0]?.serial).not.toBe(serial);
	});
});
