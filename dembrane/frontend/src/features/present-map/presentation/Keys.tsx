import { t } from "@lingui/core/macro";
import { ActionIcon, Button, Text, UnstyledButton } from "@mantine/core";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import {
	type CSSProperties,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import classes from "./Popcorn.module.css";
import type { Moment, Piece } from "./sequence";

export type WindowRange = [number, number];

export function windowOf(
	range: WindowRange,
	which: "start" | "end" | "both",
	delta: number,
): WindowRange {
	const [a, b] = range;
	const min = 0.01;
	if (which === "both") {
		const n = Math.max(-a, Math.min(1 - b, delta));
		return [a + n, b + n];
	}
	return which === "start"
		? [Math.min(b - min, Math.max(0, a + delta)), b]
		: [a, Math.max(a + min, Math.min(1, b + delta))];
}
const active = (r: WindowRange) => r[0] !== 0 || r[1] !== 1;

function Handle({
	which,
	range,
	move,
}: {
	which: "start" | "end" | "both";
	range: WindowRange;
	move: (range: WindowRange) => void;
}) {
	const drag = useRef<{
		start: number;
		range: WindowRange;
		width: number;
	} | null>(null);
	const value = which === "end" ? range[1] : range[0];
	return (
		<div
			className={classes.handle}
			data-side={which}
			tabIndex={0}
			role="slider"
			aria-label={
				which === "start"
					? t`Start of time window`
					: which === "end"
						? t`End of time window`
						: t`Move time window`
			}
			aria-valuemin={which === "end" ? Math.round(range[0] * 100) : 0}
			aria-valuemax={which === "start" ? Math.round(range[1] * 100) : 100}
			aria-valuenow={Math.round(value * 100)}
			onPointerDown={(e) => {
				e.currentTarget.setPointerCapture(e.pointerId);
				const width = e.currentTarget.parentElement?.parentElement?.clientWidth;
				if (width) drag.current = { range, start: e.clientX, width };
			}}
			onPointerMove={(e) => {
				if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId))
					return;
				const d = drag.current;
				move(windowOf(d.range, which, (e.clientX - d.start) / d.width));
			}}
			onLostPointerCapture={() => {
				drag.current = null;
			}}
			onKeyDown={(e) => {
				const delta = (
					{ ArrowLeft: -0.025, ArrowRight: 0.025, End: 1, Home: -1 } as Record<
						string,
						number
					>
				)[e.key];
				if (delta !== undefined) {
					e.preventDefault();
					e.stopPropagation();
					move(windowOf(range, which, delta));
				}
			}}
		/>
	);
}

function caption(p: Piece) {
	return p.text === p.label ? p.label : `${p.label} · ${p.text}`;
}

export function Keys({
	moments,
	range,
	move,
	showing,
	enabled,
	play,
}: {
	moments: Moment[];
	range: WindowRange;
	move: (range: WindowRange) => void;
	showing: Set<string>;
	enabled: Set<string>;
	play: (id: string, toggle: boolean) => void;
}) {
	const track = useRef<HTMLFieldSetElement>(null);
	const [width, setWidth] = useState(600);
	const [focus, setFocus] = useState<string | null>(null);
	const dwell = useRef<number | null>(null);
	const stop = useCallback(() => {
		if (dwell.current !== null) window.clearTimeout(dwell.current);
		dwell.current = null;
	}, []);
	useEffect(() => {
		const node = track.current;
		if (!node) return;
		const resize = new ResizeObserver(() => setWidth(node.clientWidth));
		resize.observe(node);
		return () => {
			stop();
			resize.disconnect();
		};
	}, [stop]);
	// Narrow the bins before shrinking individual dots. A large, busy workshop
	// must still leave the stage in view above the keyboard.
	const count = Math.max(
		12,
		Math.min(
			240,
			Math.floor(width / 4),
			Math.max(Math.floor(width / 18), Math.ceil(moments.length / 8)),
		),
	);
	const bins = Array.from({ length: count }, () => [] as Moment[]);
	for (const m of moments)
		bins[Math.min(count - 1, Math.floor(m.position * count))]?.push(m);
	const tallest = Math.max(1, ...bins.map((b) => b.length));
	const dot = Math.max(
		2,
		Math.min(14, (width - 8) / count - 2, Math.max(2, 82 / tallest - 1)),
	);
	const reachable = moments.filter((m) => enabled.has(m.piece.id));
	const current = reachable.find((m) => m.piece.id === focus) ?? reachable[0];
	const seek = (by: number) => {
		if (!current) return;
		const i = reachable.indexOf(current);
		const pick = reachable[Math.min(reachable.length - 1, Math.max(0, i + by))];
		if (!pick) return;
		setFocus(pick.piece.id);
		const list =
			track.current?.querySelectorAll<HTMLButtonElement>("[data-key]");
		if (list)
			for (const button of list)
				if (button.dataset.key === pick.piece.id)
					button.focus({ preventScroll: true });
	};
	const onKey = (e: KeyboardEvent) => {
		const by = (
			{
				ArrowLeft: -1,
				ArrowRight: 1,
				End: Number.POSITIVE_INFINITY,
				Home: Number.NEGATIVE_INFINITY,
			} as Record<string, number>
		)[e.key];
		if (by !== undefined) {
			e.preventDefault();
			e.stopPropagation();
			seek(by);
		}
	};
	// Dates are the precision of the room feed. Never derive or show a time
	// of day from the day-only value.
	const dates = moments.filter((m) => m.at !== null);
	const day = (m: Moment | undefined) =>
		m?.at != null
			? new Intl.DateTimeFormat(
					document.documentElement.lang || undefined,
					m.piece.at.includes("T")
						? { dateStyle: "short", timeStyle: "short" }
						: { dateStyle: "medium", timeZone: "UTC" },
				).format(m.at)
			: "";
	const first = day(dates[0]);
	const last = day(dates.at(-1));
	// Give each sitting its own label wherever it fits. Keep the two edges
	// readable on a phone and avoid labelling the same date twice.
	const labels: { label: string; position: number }[] = [];
	let edge = first.length * 8 + 22;
	for (const date of dates) {
		if (!date.startsSitting) continue;
		const label = day(date);
		const left = width * date.position;
		const size = label.length * 8 + 22;
		if (
			label !== first &&
			label !== last &&
			left - size / 2 >= edge &&
			left + size / 2 < width - (last.length * 8 + 22)
		) {
			labels.push({ label, position: date.position });
			edge = left + size / 2;
		}
	}
	return (
		<div className={classes.keys} data-testid="popcorn-keys">
			<fieldset
				className={classes.track}
				ref={track}
				aria-label={t`Play a contribution`}
				style={{ "--dot": `${dot}px` } as CSSProperties}
			>
				{bins.map((bin, i) => (
					<div key={i / count} className={classes.bin}>
						{bin.map(({ piece: p }) => (
							<UnstyledButton
								key={p.id}
								data-key={p.id}
								aria-label={caption(p)}
								aria-pressed={showing.has(p.id)}
								className={classes.dot}
								tabIndex={current?.piece.id === p.id ? 0 : -1}
								disabled={!enabled.has(p.id)}
								style={{ "--marker": p.marker } as CSSProperties}
								onPointerEnter={(e) => {
									stop();
									if (
										e.pointerType === "mouse" &&
										!showing.has(p.id) &&
										enabled.has(p.id)
									)
										dwell.current = window.setTimeout(
											() => play(p.id, false),
											120,
										);
								}}
								onPointerLeave={stop}
								onPointerDown={stop}
								onFocus={() => setFocus(p.id)}
								onKeyDown={onKey}
								onClick={() => {
									stop();
									play(p.id, true);
								}}
							/>
						))}
					</div>
				))}
				<div
					className={classes.window}
					data-cropped={active(range) || undefined}
					style={{
						left: `${range[0] * 100}%`,
						right: `${(1 - range[1]) * 100}%`,
					}}
				>
					<Handle which="start" range={range} move={move} />
					{active(range) && <Handle which="both" range={range} move={move} />}
					<Handle which="end" range={range} move={move} />
				</div>
			</fieldset>
			<div className={classes.dates} aria-hidden="true">
				<span>{first}</span>
				{labels.map(({ label, position }) => (
					<span
						key={position}
						className={classes.sitting}
						style={{ left: `${position * 100}%` }}
					>
						{label}
					</span>
				))}
				<span>{first !== last && last}</span>
			</div>
			<div className={classes.help}>
				<div className={classes.touchKeys}>
					<ActionIcon
						size="lg"
						color="gray"
						variant="subtle"
						disabled={!current || current === reachable[0]}
						aria-label={t`Previous`}
						onClick={() => seek(-1)}
					>
						<CaretLeftIcon />
					</ActionIcon>
					<Button
						size="sm"
						color="gray"
						variant="subtle"
						disabled={!current}
						onClick={() => current && play(current.piece.id, true)}
					>
						{current?.piece.text ?? t`No matches`}
					</Button>
					<ActionIcon
						size="lg"
						color="gray"
						variant="subtle"
						disabled={!current || current === reachable.at(-1)}
						aria-label={t`Next`}
						onClick={() => seek(1)}
					>
						<CaretRightIcon />
					</ActionIcon>
				</div>
				<Text
					size="xs"
					c="dimmed"
					className={classes.hoverHint}
				>{t`Hover over a dot to play it. Drag the handles to choose a time window.`}</Text>
				{active(range) && (
					<Button
						size="xs"
						variant="subtle"
						color="gray"
						onClick={() => move([0, 1])}
					>{t`Reset window`}</Button>
				)}
			</div>
		</div>
	);
}
