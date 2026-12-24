import { t } from "@lingui/core/macro";
import { UnstyledButton } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import motion from "@/features/report-v2/contract/popcorn-motion.gen.module.css";
import { KIND_ICON } from "@/features/report-v2/ui/labels";
import { kindLabel } from "@/lib/receiptKind";
import classes from "./Popcorn.module.css";
import type { Space } from "./placement";
import {
	type Appearance,
	type OnStage,
	openingOffset,
	Player,
	programOf,
} from "./player";
import type { Piece, PlayOrder } from "./sequence";

export interface Cue {
	id: string;
	serial: number;
	toggle: boolean;
}
interface StageProps {
	session?: { player?: Player };
	follow?: readonly OnStage[] | null;
	announce?: (program: OnStage[]) => void;
	pieces: Piece[];
	startId?: string | null;
	cue: Cue | null;
	paused: boolean;
	order: PlayOrder;
	select: (piece: Piece) => void;
	onScreen: (ids: string[]) => void;
}

function Phrase({
	a,
	p,
	select,
	hold,
	frozen,
}: {
	a: Appearance;
	p: Piece;
	select: StageProps["select"];
	hold: (on: boolean) => void;
	frozen: boolean;
}) {
	const { x, y, angle, scale } = a.seat;
	const style = {
		"--marker": p.marker,
		"--scale": scale,
		"--tilt": `${angle}deg`,
		animationDelay:
			a.entering && openingOffset(a.serial)
				? `-${openingOffset(a.serial)}ms`
				: undefined,
		animationPlayState: frozen ? "paused" : undefined,
		left: x,
		top: y,
	} as CSSProperties;
	const Icon = p.kind && KIND_ICON[p.kind];
	// At 36% of the original flip the phrase is edge-on. Swap faces there.
	const [side, setSide] = useState(a.face);
	useLayoutEffect(() => {
		if (!a.flip) {
			setSide(a.face);
			return;
		}
		if (frozen) return;
		const timer = window.setTimeout(() => setSide(a.face), 620 * 0.36);
		return () => window.clearTimeout(timer);
	}, [a.flip, a.face, frozen]);
	const face = p.translations?.[side - 1];
	return (
		<>
			{a.entering && (
				<span
					aria-hidden
					className={`${classes.kernel} ${motion.kernel}`}
					data-lead={a.lead || undefined}
					style={style}
				/>
			)}
			<UnstyledButton
				className={[
					classes.appearance,
					a.entering ? motion.enter : a.flip ? motion.flip : "",
				].join(" ")}
				data-lead={a.lead || undefined}
				data-fading={a.fading || undefined}
				style={style}
				data-testid="popcorn-phrase"
				onPointerEnter={(e) => {
					if (e.pointerType === "mouse") hold(true);
				}}
				onPointerLeave={(e) => {
					if (
						e.pointerType === "mouse" &&
						!e.currentTarget.matches(":focus-visible")
					)
						hold(false);
				}}
				onFocus={() => hold(true)}
				onBlur={() => hold(false)}
				onClick={() => select(p)}
			>
				<span className={classes.size}>
					<span className={classes.phrase} lang={face?.language}>
						{Icon && p.kind && (
							<>
								<Icon
									aria-label={kindLabel(p.kind)}
									alt={kindLabel(p.kind)}
									size=".82em"
									className={classes.kind}
								/>
								{"\u00a0"}
							</>
						)}
						{face?.text ?? p.text}
						{face && (
							<span
								className={classes.lang}
								lang={document.documentElement.lang}
							>
								{" "}
								{t`Translation · ${face.language}`}
							</span>
						)}
					</span>
					<span className={classes.attribution}>
						{p.label !== p.text && p.label}
					</span>
				</span>
			</UnstyledButton>
		</>
	);
}

export function Stage({
	session,
	pieces,
	startId,
	cue,
	paused,
	order,
	select,
	onScreen,
	follow,
	announce,
}: StageProps) {
	const [player] = useState(() => session?.player ?? new Player());
	useLayoutEffect(() => {
		if (session) session.player = player;
		return () => {
			if (session) session.player = player.park();
		};
	}, [session, player]);
	const [live, setLive] = useState<Appearance[]>([]);
	const node = useRef<HTMLDivElement>(null);
	const probe = useRef<HTMLDivElement>(null);
	const lastCue = useRef<number | null>(null);
	const [hidden, setHidden] = useState(() => document.hidden);
	const reduced = !!useReducedMotion(undefined, {
		getInitialValueInEffect: false,
	});
	// A room may be in front of this tab. The presenter owns the clock.
	const freeze = (hidden && !announce) || paused;
	const publish = useCallback(() => {
		if (freeze) player.settle();
		setLive(player.live);
	}, [freeze, player]);
	useEffect(() => {
		const change = () => setHidden(document.hidden);
		document.addEventListener("visibilitychange", change);
		return () => document.removeEventListener("visibilitychange", change);
	}, []);
	// Measure settled text in the stage's own container. No animation frame
	// is involved in sizing, even while the Map or Ask panel is resizing.
	useLayoutEffect(() => {
		const canvas = node.current;
		const ghost = probe.current;
		if (!canvas || !ghost) return;
		const measureStage = () => {
			if (!canvas.clientWidth || !canvas.clientHeight) return;
			const space: Space = {
				canvas: { height: canvas.clientHeight, width: canvas.clientWidth },
				measure: (p, words, lead, compact) => {
					if (lead) ghost.dataset.lead = "true";
					else delete ghost.dataset.lead;
					const span = ghost.firstElementChild;
					if (span) {
						const language = p.translations?.find(
							(face) => face.text === words,
						)?.language;
						span.textContent =
							(p.kind && KIND_ICON[p.kind] ? "●\u00a0" : "") +
							words +
							(language ? ` ${t`Translation · ${language}`}` : "");
					}
					const scale = compact ? 0.8 : 1;
					return {
						height: (ghost.offsetHeight + 6) * scale,
						width: (ghost.offsetWidth + 6) * scale,
					};
				},
			};
			player.update(pieces, order, space, reduced, startId, follow);
			publish();
		};
		measureStage();
		const resize = new ResizeObserver(measureStage);
		resize.observe(canvas);
		return () => resize.disconnect();
	}, [player, pieces, order, reduced, startId, follow, publish]);
	useEffect(() => {
		if (!cue || lastCue.current === cue.serial) return;
		lastCue.current = cue.serial;
		if (follow) return;
		player.key(cue.id, cue.toggle);
		publish();
	}, [player, cue, follow, publish]);
	useEffect(() => {
		if (freeze || follow) return;
		let last = performance.now();
		const timer = window.setInterval(() => {
			const now = performance.now();
			const previous = player.live;
			player.advance(Math.min(announce ? 1500 : 500, now - last));
			last = now;
			if (previous !== player.live) publish();
		}, 100);
		return () => window.clearInterval(timer);
	}, [player, freeze, follow, announce, publish]);
	useEffect(() => {
		announce?.(programOf(live));
	}, [live, announce]);
	useEffect(() => {
		onScreen(live.filter((a) => !a.fading).map((a) => a.id));
	}, [onScreen, live]);
	const visible = new Map(pieces.map((p) => [p.id, p]));
	return (
		<div className={classes.surface} data-testid="popcorn-stage" ref={node}>
			<div
				aria-hidden="true"
				ref={probe}
				className={`${classes.appearance} ${classes.probe}`}
			>
				<span className={classes.phrase} />
				<span className={classes.attribution} />
			</div>
			{live.map((a) => {
				const piece = visible.get(a.id);
				return (
					piece && (
						<Phrase
							key={a.serial}
							a={a}
							p={piece}
							select={select}
							frozen={freeze}
							hold={(on) => {
								if (!follow) {
									player.hold(a.id, on);
									publish();
								}
							}}
						/>
					)
				);
			})}
			{!pieces.length && (
				<output>{t`No contributions in this selection.`}</output>
			)}
		</div>
	);
}
