import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Popover,
	SegmentedControl,
	Text,
	Title,
	UnstyledButton,
	VisuallyHidden,
} from "@mantine/core";
import {
	type CSSProperties,
	type ReactNode,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import type { MapEngine } from "@/features/report-v2/types";
import { Hud, type ZoomFeed } from "@/features/report-v2/ui/Hud";
import { MapZoom } from "../workspace/Tools";
import {
	buildCells,
	type Cell,
	pairKey,
	type Quote,
	type StakeholderData,
} from "./model";
import { Network } from "./Network";
import {
	RELATION_COLORS,
	relationship,
	TONES,
	toneName,
	voice,
} from "./relationship";
import classes from "./StakeholderViews.module.css";

type View = "grid" | "network";

// Only scroll the table. The sticky corner covers the part of the viewport
// occupied by the row and column names, including when a name wraps.
function revealPair(grid: HTMLElement, button: HTMLElement) {
	const corner = grid.querySelector("thead td")?.getBoundingClientRect();
	if (!corner) return;
	const box = button.getBoundingClientRect();
	const frame = grid.getBoundingClientRect();
	const right = frame.left + grid.clientWidth;
	const bottom = frame.top + grid.clientHeight;
	if (box.left < corner.right || box.right > right)
		grid.scrollLeft += (box.left + box.right - corner.right - right) / 2;
	if (box.top < corner.bottom || box.bottom > bottom)
		grid.scrollTop += (box.top + box.bottom - corner.bottom - bottom) / 2;
}

/** The grid and the map share pair selection and the same evidence panel. */
export function StakeholderViews({
	data,
	workspace,
}: {
	data: StakeholderData;
	workspace?: {
		view: View;
		selected: string | null;
		onSelect: (key: string) => void;
		onConversation: (id: string) => void;
		person?: string | null;
		onPerson?: (id: string | null, showList?: boolean) => void;
		render: (layers: {
			stage: ReactNode;
			footer?: ReactNode;
			detail: ReactNode;
			key: ReactNode;
		}) => ReactNode;
	};
}) {
	const { t, i18n } = useLingui();
	const [localView, setView] = useState<View>("grid");
	const [localSelection, setSelected] = useState<string | null>(null);
	const view = workspace?.view ?? localView;
	const selected = workspace ? workspace.selected : localSelection;
	const [hover, setHover] = useState<string | null>(null);
	const summaryId = useId();
	const panelRef = useRef<HTMLElement>(null);
	const groups = data.stakeholders;
	const { cells, pairsOf } = useMemo(() => buildCells(data), [data]);
	const pairs = useMemo(() => [...cells.values()], [cells]);
	const engine = useRef<MapEngine | null>(null);
	const zoomFeed = useRef<ZoomFeed>({ k: 1, write: null });
	const zoom = {
		recenter: () => engine.current?.fitAll(),
		zoom: (factor: number) => engine.current?.zoomBy(factor),
		zoomFeed,
	};
	const [localPerson, setPerson] = useState<string | null>(null);
	const person = workspace ? (workspace.person ?? null) : localPerson;
	const active = groups.find((g) => g.id === person);
	const gridRef = useRef<HTMLDivElement>(null);
	const cell = selected ? cells.get(selected) : undefined;
	useLayoutEffect(() => {
		const grid = gridRef.current;
		if (!cell || view !== "grid" || !grid) return;
		const button = grid.querySelector<HTMLElement>(
			'button[aria-pressed="true"]',
		);
		if (!button) return;
		const reveal = () => revealPair(grid, button);
		reveal();
		const resize = new ResizeObserver(reveal);
		resize.observe(grid);
		return () => resize.disconnect();
	}, [cell, view]);
	if (groups.length < 2) return null;
	const highlight = cells.get(hover ?? selected ?? "");
	// On a phone the passages sit below the views: render them, then bring them into sight.
	const select = (key: string) => {
		setHover(null);
		if (workspace) {
			workspace.onSelect(key);
			return;
		}
		flushSync(() => {
			setSelected(key);
			setPerson(null);
		});
		panelRef.current?.scrollIntoView?.({ block: "nearest" });
	};
	const pairName = (c: Cell) => `${groups[c.a].name} · ${groups[c.b].name}`;
	const cited = (c: Cell) =>
		c.conversations
			? t`${plural(c.conversations, { one: "# conversation cited", other: "# conversations cited" })}`
			: t`Relationship found, no passage cited`;
	const sharedWords = t`Shares a passage with another pair`;
	const describe = (c: Cell) => {
		const { keyword, word } = relationship(c);
		return [
			pairName(c),
			keyword,
			keyword !== word && word,
			cited(c),
			c.shared && sharedWords,
		]
			.filter(Boolean)
			.join(", ");
	};
	const people = (list: StakeholderData["stakeholders"]) => (
		<dl className={classes.names}>
			{list.map((g) => (
				<div key={g.id}>
					<dt>{g.name}</dt>
					<dd>{voice(g.rung)}</dd>
				</div>
			))}
		</dl>
	);
	const pairButton = (c: Cell) => {
		const { keyword, tone, color } = relationship(c);
		return (
			<UnstyledButton
				aria-label={describe(c)}
				onPointerEnter={() => setHover(c.key)}
				onPointerLeave={() => setHover(null)}
				onFocus={(event) => {
					setHover(c.key);
					if (gridRef.current && event.currentTarget.matches(":focus-visible"))
						revealPair(gridRef.current, event.currentTarget);
				}}
				onBlur={() => setHover(null)}
				aria-pressed={selected === c.key}
				className={classes.pair}
				data-cited={c.conversations > 0 || undefined}
				onClick={() => select(c.key)}
				data-tone={tone}
				style={{ "--relation": color } as CSSProperties}
			>
				<span dir="auto">{keyword}</span>
				{c.shared && (
					<span aria-hidden="true" className={classes.mark}>
						*
					</span>
				)}
			</UnstyledButton>
		);
	};
	const scale = (
		<ul className={classes.legend} aria-label={t`Relationship colours`}>
			{TONES.map((tone) => (
				<li key={tone}>
					<span
						className={classes.swatch}
						style={{ backgroundColor: RELATION_COLORS[tone] }}
					/>
					{toneName(tone)}
				</li>
			))}
			{pairs.some((c) => !relationship(c).tone) && (
				<li>
					<span className={classes.swatch} />
					{t`Unrated or mixed`}
				</li>
			)}
		</ul>
	);
	const explanation = (
		<div className={classes.explanation}>
			<Text size="sm">{t`A language model identified these relationships. Select a pair to check the cited passages.`}</Text>
			{scale}
			{pairs.some((c) => c.shared) && (
				<Text
					size="xs"
					c="dimmed"
				>{t`* A passage is also cited for another pair.`}</Text>
			)}
			{pairs.some((c) => !c.conversations) && (
				<Text
					size="xs"
					c="dimmed"
				>{t`A dashed line means no passage was cited for that relationship.`}</Text>
			)}
			<Text
				size="xs"
				c="dimmed"
			>{t`An empty square means no relationship was found. There may still be one.`}</Text>
		</div>
	);
	const grid = (
		<>
			<div className={classes.scroll} ref={gridRef}>
				<table aria-labelledby={summaryId} className={classes.grid}>
					<thead>
						<tr>
							<td className={classes.corner} />
							{groups.slice(0, -1).map((g, i) => (
								<th
									data-lit={highlight?.a === i || undefined}
									className={classes.col}
									key={g.id}
									scope="col"
								>
									<span>{g.name}</span>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{groups.slice(1).map((row, r) => (
							<tr key={row.id}>
								<th
									data-lit={highlight?.b === r + 1 || undefined}
									className={classes.row}
									scope="row"
								>
									{row.name}
								</th>
								{groups.slice(0, r + 1).map((col) => {
									const c = cells.get(pairKey(row.id, col.id));
									return (
										<td className={classes.cell} key={col.id}>
											{c ? (
												pairButton(c)
											) : (
												<span className={classes.empty}>
													<VisuallyHidden>{t`No relationship found`}</VisuallyHidden>
												</span>
											)}
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<div className={classes.gridKey}>
				{scale}
				{pairs.some((c) => c.shared) && (
					<Text
						size="xs"
						c="dimmed"
					>{t`* A passage is also cited for another pair.`}</Text>
				)}
			</div>
		</>
	);

	const visiblePairs = active
		? pairs.filter((c) => groups[c.a] === active || groups[c.b] === active)
		: pairs;
	const pairList = (
		<ul aria-label={t`Relationships`} className={classes.pairs}>
			{visiblePairs.map((c) => {
				const { keyword, word, color } = relationship(c);
				return (
					<li key={c.key}>
						<UnstyledButton
							aria-pressed={selected === c.key}
							className={`app-do app-choice ${classes.item}`}
							aria-label={describe(c)}
							onPointerEnter={() => setHover(c.key)}
							onPointerLeave={() => setHover(null)}
							onFocus={() => setHover(c.key)}
							onBlur={() => setHover(null)}
							data-selected={selected === c.key || undefined}
							onClick={() => select(c.key)}
							style={{ "--relation": color } as CSSProperties}
						>
							<span>{pairName(c)}</span>
							<Text c="dimmed" component="span" size="xs">
								{[...new Set([keyword, word])].join(" · ")}
							</Text>
						</UnstyledButton>
					</li>
				);
			})}
		</ul>
	);
	const choose = (id: string | null) => {
		if (workspace) workspace.onPerson?.(id);
		else {
			setSelected(null);
			setPerson(id);
		}
	};
	const network = (
		<Network
			key={i18n.locale}
			groups={groups}
			pairs={pairs}
			person={person}
			selected={highlight}
			onLink={select}
			onGroup={choose}
			engine={engine}
			onZoom={(k) => {
				zoomFeed.current.k = k;
				zoomFeed.current.write?.(k);
			}}
		/>
	);
	const byConversation = new Map<string, Quote[]>();
	for (const q of cell?.quotes ?? [])
		byConversation.set(q.conversationId, [
			...(byConversation.get(q.conversationId) ?? []),
			q,
		]);

	const detail = (
		<section
			aria-label={t`Cited passages`}
			className={classes.panel}
			data-inset={workspace ? true : undefined}
			ref={panelRef}
		>
			<VisuallyHidden aria-live="polite">
				{cell ? describe(cell) : ""}
			</VisuallyHidden>
			{!cell ? (
				<Text c="dimmed" size="sm">
					{t`Select a pair to read the passages cited for it.`}
				</Text>
			) : (
				<>
					{people([groups[cell.a], groups[cell.b]])}
					<div className={classes.tone}>
						<span
							className={classes.swatch}
							style={{ backgroundColor: relationship(cell).color }}
						/>
						{relationship(cell).tags.slice(0, 2).join(" · ")}
					</div>
					{cell.relations
						.filter((r) => r.label)
						.map((r) => (
							<Text key={r.id} size="sm">
								{t`A language model described this relationship as “${r.label.replace(/[.]$/, "")}”.`}
							</Text>
						))}
					<Text c="dimmed" size="xs">
						{cell.conversations
							? cited(cell)
							: t`No passage is cited for this relationship. Check the conversations before you rely on it.`}
					</Text>
					{[...byConversation].map(([id, quotes]) => (
						<div className={classes.source} key={id}>
							<Text c="dimmed" size="xs">
								{workspace ? (
									<Anchor
										component="button"
										type="button"
										size="sm"
										onClick={() => workspace.onConversation(id)}
									>{t`Conversation ${String(quotes[0].conversationNumber).padStart(2, "0")}`}</Anchor>
								) : (
									t`Conversation ${String(quotes[0].conversationNumber).padStart(2, "0")}`
								)}
							</Text>
							{quotes.map((q) => {
								const others = [...(pairsOf.get(q.id) ?? [])].filter(
									(k) => k !== cell.key,
								);
								return (
									<figure className={classes.passage} key={q.id}>
										<blockquote dir="auto">{q.text}</blockquote>
										{others.length > 0 && (
											<figcaption>
												{t`The same passage is cited for these pairs. Check which relationships it supports.`}
												{others.map((k) => {
													const other = cells.get(k);
													return (
														other && (
															<Anchor
																component="button"
																key={k}
																onClick={() => select(k)}
																size="xs"
																type="button"
															>
																{pairName(other)}
															</Anchor>
														)
													);
												})}
											</figcaption>
										)}
									</figure>
								);
							})}
						</div>
					))}
				</>
			)}
		</section>
	);
	const roster = (
		<section className={classes.key}>
			{active ? (
				<>
					{people([active])}
					<Button
						size="xs"
						variant="subtle"
						color="gray"
						onClick={() =>
							workspace ? workspace.onPerson?.(null, true) : setPerson(null)
						}
					>{t`All groups`}</Button>
				</>
			) : (
				<>
					<Title order={5}>{t`Who spoke`}</Title>
					{people(groups)}
				</>
			)}
			{workspace && pairList}
		</section>
	);
	const title = (
		<VisuallyHidden
			id={summaryId}
		>{t`Stakeholder relationships`}</VisuallyHidden>
	);
	if (workspace)
		return workspace.render({
			detail: cell ? detail : null,
			footer: (
				<>
					<Popover position="top-start" width={328} withArrow>
						<Popover.Target>
							<Button size="xs" color="gray" variant="subtle">{t`Key`}</Button>
						</Popover.Target>
						<Popover.Dropdown maw="calc(100vw - 24px)">
							{explanation}
						</Popover.Dropdown>
					</Popover>
					{view === "network" && <MapZoom map={zoom} />}
				</>
			),
			key: roster,
			stage: (
				<div
					className={`${classes.root} ph-no-capture`}
					data-integrated
					data-layout={view}
				>
					{title}
					{view === "grid" ? grid : network}
				</div>
			),
		});
	return (
		<div className={`${classes.root} ph-no-capture`}>
			<SegmentedControl
				aria-label={t`View`}
				className={classes.switch}
				data={[
					{ label: t`Grid`, value: "grid" },
					{ label: t`Network`, value: "network" },
				]}
				onChange={(value) => setView(value as View)}
				size="xs"
				value={view}
			/>
			{title}
			<Text
				c="dimmed"
				size="xs"
			>{t`A language model identified these relationships. Select a pair to check the cited passages.`}</Text>
			{view === "grid" ? (
				grid
			) : (
				<>
					{network}
					<Hud
						zoomFeed={zoomFeed}
						onFit={zoom.recenter}
						onZoomOut={() => zoom.zoom(1 / 1.35)}
						onZoomIn={() => zoom.zoom(1.35)}
					/>
					{scale}
					{pairList}
				</>
			)}
			{detail}
			{roster}
		</div>
	);
}
