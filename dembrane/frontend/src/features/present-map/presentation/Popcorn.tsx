import { plural, t } from "@lingui/core/macro";
import {
	Button,
	Group,
	Switch,
	Text,
	TextInput,
	UnstyledButton,
} from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import {
	CaretDownIcon,
	CaretUpIcon,
	ClockIcon,
	EqualizerIcon,
	ListBulletsIcon,
	MagnifyingGlassIcon,
	PauseIcon,
	PlayIcon,
	ShuffleIcon,
} from "@phosphor-icons/react";
import {
	type CSSProperties,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Keys, type WindowRange } from "./Keys";
import { accepts, describeMask, KindLegend, type KindMask } from "./KindLegend";
import classes from "./Popcorn.module.css";
import { type OnStage, type Player, programOf } from "./player";
import { type Cue, Stage } from "./Stage";
import { type Piece, type PlayOrder, timeline } from "./sequence";

/** Memory belongs to one open reader, never to a URL, story or shared tab. */
export interface PopcornSession {
	player?: Player;
	controls?: {
		groups: Set<string>;
		hidden: Set<string>;
		range: WindowRange;
		mask: KindMask;
		paused: boolean;
		order: PlayOrder;
	};
}

export function newSessions(): Record<
	"points" | "conversations",
	PopcornSession
> {
	return { conversations: {}, points: {} };
}

/** The host and the room have independent clocks. Only the current turn
 * crosses over. The room reader looks up its own words and measures them. */
export function currentTurn({ player, controls }: PopcornSession) {
	if (!player || !controls) return;
	return {
		order: controls.order,
		paused: controls.paused,
		program: programOf(player.live),
	};
}
export type StartingTurn = ReturnType<typeof currentTurn>;
interface PopcornProps {
	source?: "contributions" | "arguments" | "stakeholders";
	settings?: ReactNode;
	session?: PopcornSession;
	follow?: readonly OnStage[] | null;
	announce?: (program: OnStage[]) => void;
	items: Piece[];
	startId?: string | null;
	onSelect: (p: Piece) => void;
	onScope?: (ids: string[] | null) => void;
	suspended?: boolean;
	playback?: { paused: boolean; order: PlayOrder; cue: Cue | null };
	change?: (s: { paused: boolean; order: PlayOrder; cue: Cue | null }) => void;
}

function toggled(previous: Set<string>, id: string) {
	const next = new Set(previous);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	return next;
}

/** Stage, playable histogram and the searchable list are three positions on
 * one scroll. The same contributions, scope and playhead survive each one. */
export function Popcorn({
	settings: viewSettings,
	source = "contributions",
	session,
	items,
	startId,
	onSelect,
	onScope,
	suspended,
	playback,
	change,
	announce,
	follow,
}: PopcornProps) {
	const [range, setRange] = useState<WindowRange>(
		() => session?.controls?.range ?? [0, 1],
	);
	const [hidden, setHidden] = useState(
		() => session?.controls?.hidden ?? new Set<string>(),
	);
	const [groups, setGroups] = useState(
		() => session?.controls?.groups ?? new Set<string>(),
	);
	const [mask, setMask] = useState<KindMask>(
		() => session?.controls?.mask ?? null,
	);
	const [showing, setShowing] = useState<string[]>([]);
	const [local, setLocal] = useState<NonNullable<PopcornProps["playback"]>>({
		cue: null,
		order: session?.controls?.order ?? "shuffle",
		paused: session?.controls?.paused ?? false,
	});
	const settings = playback ?? local;
	const { cue, order, paused } = settings;
	useLayoutEffect(() => {
		if (session)
			session.controls = { groups, hidden, mask, order, paused, range };
	}, [session, range, hidden, groups, mask, order, paused]);
	const edit = (patch: Partial<typeof settings>) =>
		(change ?? setLocal)({ ...settings, ...patch });
	const [q, setQ] = useState("");
	const [fold, setFold] = useState(0);
	const root = useRef<HTMLDivElement>(null);
	const keys = useRef<HTMLDivElement>(null);
	const search = useRef<HTMLInputElement>(null);
	const reduced = useReducedMotion();
	const moments = useMemo(() => timeline(items), [items]);
	const visible = useMemo(
		() =>
			moments
				.filter(
					({ piece: p, position }) =>
						position >= range[0] &&
						position <= range[1] &&
						!hidden.has(p.id) &&
						!groups.has(p.group) &&
						accepts(mask, p),
				)
				.map((m) => m.piece),
		[hidden, groups, moments, range, mask],
	);
	const enabled = useMemo(() => new Set(visible.map((p) => p.id)), [visible]);
	const eligible = visible.length;
	const changed = eligible !== items.length;
	const custom =
		!!mask ||
		!!hidden.size ||
		!!groups.size ||
		range[0] !== 0 ||
		range[1] !== 1;
	const subset = useMemo(
		() => (changed ? [...enabled] : null),
		[changed, enabled],
	);
	useLayoutEffect(() => {
		onScope?.(subset);
	}, [onScope, subset]);
	const grouped = useMemo(() => {
		const m = new Map<string, Piece[]>();
		for (const { piece } of moments) {
			if (!accepts(mask, piece)) continue;
			if (
				q.trim() &&
				!`${piece.label} ${piece.text}`
					.toLocaleLowerCase()
					.includes(q.trim().toLocaleLowerCase())
			)
				continue;
			const g = m.get(piece.group) ?? [];
			g.push(piece);
			m.set(piece.group, g);
		}
		return [...m.values()];
	}, [moments, q, mask]);
	const go = (part: number) => {
		const target = root.current;
		if (!target) return;
		target.scrollTo({
			behavior: reduced ? "instant" : "smooth",
			top:
				part === 2
					? target.clientHeight + (keys.current?.offsetHeight ?? 0)
					: part === 1
						? (keys.current?.offsetHeight ?? 0)
						: 0,
		});
		if (part === 2) search.current?.focus({ preventScroll: true });
	};
	const play = (id: string, toggle: boolean) =>
		edit({ cue: { id, serial: (cue?.serial ?? 0) + 1, toggle } });
	const tail = fold === 2;
	useEffect(() => {
		const keyboard = keys.current;
		const scroller = root.current;
		if (!keyboard || !scroller) return;
		const sync = () =>
			scroller.style.setProperty("--keys-height", `${keyboard.offsetHeight}px`);
		sync();
		const observer = new ResizeObserver(sync);
		observer.observe(keyboard);
		return () => observer.disconnect();
	}, []);
	const reset = () => {
		setMask(null);
		setGroups(new Set());
		setHidden(new Set());
		setRange([0, 1]);
	};
	return (
		<div className={classes.root} data-testid="map-popcorn">
			<div
				className={classes.scroll}
				ref={root}
				onScroll={(e) => {
					const y = e.currentTarget.scrollTop;
					const h = keys.current?.offsetHeight ?? 0;
					setFold(
						y > h + e.currentTarget.clientHeight * 0.38
							? 2
							: y > h * 0.35
								? 1
								: 0,
					);
				}}
			>
				<div className={classes.fold}>
					<div className={classes.stage} data-keys={fold === 1 || undefined}>
						<Stage
							session={session}
							pieces={visible}
							startId={startId}
							paused={paused || tail || !!suspended}
							order={order}
							cue={cue}
							select={onSelect}
							onScreen={setShowing}
							announce={announce}
							follow={follow}
						/>
					</div>
					<div className={classes.keysSlot} ref={keys}>
						<Keys
							moments={moments}
							range={range}
							move={setRange}
							enabled={enabled}
							showing={new Set(showing)}
							play={play}
						/>
					</div>
				</div>
				<div className={classes.tail} data-testid="popcorn-list">
					<div className={classes.search}>
						<TextInput
							type="search"
							ref={search}
							value={q}
							onChange={(e) => setQ(e.currentTarget.value)}
							placeholder={t`Find a contribution`}
							aria-label={t`Find a contribution`}
							leftSection={<MagnifyingGlassIcon size={18} aria-hidden />}
						/>
						<Text size="sm" c="dimmed">
							{source === "contributions"
								? t`Select a phrase or a conversation to hide it from playback. Select again to bring it back.`
								: t`Select an item to hide it from playback. Select again to bring it back.`}
						</Text>
						{custom && (
							<Button
								size="sm"
								color="gray"
								variant="subtle"
								onClick={reset}
							>{t`Show all`}</Button>
						)}
					</div>
					<KindLegend items={items} mask={mask} change={setMask} />
					{!grouped.length && <Text role="status">{t`No matches`}</Text>}
					{grouped.map((list) => {
						const first = list[0];
						if (!first) return null;
						const off = groups.has(first.group);
						return (
							<section
								key={first.group}
								className={classes.group}
								style={{ "--marker": first.marker } as CSSProperties}
							>
								<UnstyledButton
									className={classes.groupLabel}
									aria-pressed={off}
									onClick={() => setGroups((g) => toggled(g, first.group))}
								>
									{first.label}
									<span>{list.length}</span>
								</UnstyledButton>
								<div className={classes.lines}>
									{list.map((p) => (
										<UnstyledButton
											key={p.id}
											className={classes.line}
											data-out={!enabled.has(p.id) || undefined}
											disabled={off}
											aria-pressed={hidden.has(p.id)}
											onClick={() => setHidden((h) => toggled(h, p.id))}
										>
											{p.text}
										</UnstyledButton>
									))}
								</div>
							</section>
						);
					})}
					<Text size="sm" c="dimmed" maw="62ch">
						{source === "stakeholders"
							? t`Open a stakeholder to see who described them and the relationships mentioned.`
							: source === "arguments"
								? t`Open an argument to see the reasoning and cited passages.`
								: t`Each colour is a conversation. Quotation marks mean the words match the transcript. Other phrases may be paraphrases.`}
					</Text>
				</div>
			</div>
			<footer className={classes.bar}>
				{viewSettings}
				<Button
					size="sm"
					color="gray"
					variant="subtle"
					className={classes.transport}
					onClick={() => edit({ paused: !paused })}
					leftSection={
						paused ? (
							<PlayIcon aria-hidden size={18} />
						) : (
							<PauseIcon aria-hidden size={18} />
						)
					}
				>
					{paused ? t`Play` : t`Pause`}
				</Button>
				<Switch
					size="md"
					label={order === "time" ? t`In order` : t`Shuffle`}
					aria-label={t`Shuffle`}
					checked={order === "shuffle"}
					onChange={(e) =>
						edit({
							cue: null,
							order: e.currentTarget.checked ? "shuffle" : "time",
						})
					}
					thumbIcon={
						order === "time" ? (
							<ClockIcon size={13} aria-hidden />
						) : (
							<ShuffleIcon size={13} aria-hidden />
						)
					}
				/>
				{mask && (
					<Button
						aria-label={t`Clear type filter`}
						size="xs"
						color="gray"
						variant="subtle"
						className={classes.mask}
						onClick={() => setMask(null)}
					>
						{describeMask(mask)} ×
					</Button>
				)}
				<div className={classes.tally} aria-live="polite">
					<Text size="xs" c="dimmed">
						{changed
							? t`${eligible} of ${items.length}`
							: source === "stakeholders"
								? plural(eligible, {
										one: "# stakeholder",
										other: "# stakeholders",
									})
								: source === "arguments"
									? plural(eligible, {
											one: "# argument",
											other: "# arguments",
										})
									: plural(eligible, {
											one: "# contribution",
											other: "# contributions",
										})}
					</Text>
				</div>
				<Group gap={0} wrap="nowrap" ms="auto">
					<Button
						size="sm"
						variant="subtle"
						color="gray"
						leftSection={
							fold ? (
								<CaretUpIcon size={18} aria-hidden />
							) : (
								<EqualizerIcon size={18} aria-hidden />
							)
						}
						aria-expanded={fold === 1}
						onClick={() => go(fold ? 0 : 1)}
					>
						{fold
							? t`Stage`
							: source === "contributions"
								? t`Timeline`
								: t`Sequence`}
					</Button>
					<Button
						size="sm"
						variant="subtle"
						color="gray"
						leftSection={
							tail ? (
								<CaretDownIcon size={18} aria-hidden />
							) : (
								<ListBulletsIcon size={18} aria-hidden />
							)
						}
						aria-expanded={tail}
						onClick={() => go(tail ? 1 : 2)}
					>
						{tail ? t`Timeline` : t`List`}
					</Button>
				</Group>
			</footer>
		</div>
	);
}
