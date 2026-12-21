import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	Anchor,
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
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import {
	buildCells,
	type Cell,
	pairKey,
	type Quote,
	type Rung,
	type StakeholderData,
} from "./model";
import classes from "./StakeholderViews.module.css";

type View = "grid" | "network";

/** One scale for every cell: 6% fill for one conversation up to 36% for all of them.
 * At 36% the printed number keeps 6.6:1 contrast in light and 5.2:1 in dark. */
const heat = (count: number, total: number) =>
	({
		"--heat": `${6 + Math.round(30 * Math.min(1, count / Math.max(1, total)))}%`,
	}) as CSSProperties;

/** Groups on an even circle, as percentages of a square box. */
const onCircle = (i: number, n: number, compact: boolean) => {
	const angle = -Math.PI / 2 + (2 * Math.PI * i) / n;
	return {
		x: 50 + (compact ? 42 : 33) * Math.cos(angle),
		y: 50 + (compact ? 42 : 38) * Math.sin(angle),
	};
};

/** The stakeholder pairs of one project as a half grid of conversations cited, with a
 * network of the same pairs. The selected pair, and its passages, stay across views. */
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
		render: (layers: {
			stage: ReactNode;
			detail: ReactNode;
			key: ReactNode;
		}) => ReactNode;
	};
}) {
	const { t } = useLingui();
	const [localView, setView] = useState<View>("grid");
	const [localSelection, setSelected] = useState<string | null>(null);
	const view = workspace?.view ?? localView;
	const selected = workspace ? workspace.selected : localSelection;
	const [hover, setHover] = useState<string | null>(null);
	const summaryId = useId();
	const panelRef = useRef<HTMLElement>(null);
	const groups = data.stakeholders;
	if (groups.length < 2) return null;

	const { cells, pairsOf } = buildCells(data);
	const pairs = [...cells.values()];
	const highlight = cells.get(hover ?? selected ?? "");
	const cell = selected ? cells.get(selected) : undefined;
	// On a phone the passages sit below the views: render them, then bring them into sight.
	const select = (key: string) => {
		if (workspace) {
			workspace.onSelect(key);
			return;
		}
		flushSync(() => setSelected(key));
		panelRef.current?.scrollIntoView?.({ block: "nearest" });
	};
	const pairName = (c: Cell) => `${groups[c.a].name} · ${groups[c.b].name}`;
	const cited = (c: Cell) =>
		c.conversations
			? t`${plural(c.conversations, { one: "# conversation cited", other: "# conversations cited" })}`
			: t`Relationship found, no passage cited`;
	const sharedWords = t`Shares a passage with another pair`;
	const describe = (c: Cell) =>
		[pairName(c), cited(c), c.shared && sharedWords].filter(Boolean).join(", ");
	const rungLabel = (rung: Rung) =>
		({
			inferred: t`Inferred by a language model`,
			named: t`Named by others`,
			unknown: t`Not recorded`,
			voiced: t`Spoke for themselves`,
		})[rung] ?? t`Not recorded`;
	const compact = groups.length > 6 || groups.some((g) => g.name.length > 26);
	const marker = (i: number) =>
		compact && view === "network" ? (
			<span aria-hidden="true" className={classes.number}>
				{i + 1}{" "}
			</span>
		) : null;
	const people = (list: StakeholderData["stakeholders"]) => (
		<dl className={classes.names}>
			{list.map((g) => (
				<div key={g.id}>
					<dt>
						{marker(groups.indexOf(g))}
						{g.name}
					</dt>
					<dd>{rungLabel(g.rung)}</dd>
				</div>
			))}
		</dl>
	);
	const pairButton = (c: Cell) => (
		<UnstyledButton
			aria-label={describe(c)}
			onPointerEnter={() => setHover(c.key)}
			onPointerLeave={() => setHover(null)}
			onFocus={() => setHover(c.key)}
			onBlur={() => setHover(null)}
			aria-pressed={selected === c.key}
			className={classes.pair}
			data-cited={c.conversations > 0 || undefined}
			onClick={() => select(c.key)}
			style={
				c.conversations
					? heat(c.conversations, data.conversationCount)
					: undefined
			}
		>
			{c.conversations || null}
			{c.shared && (
				<span aria-hidden="true" className={classes.mark}>
					*
				</span>
			)}
		</UnstyledButton>
	);

	const grid = (
		<>
			<div className={classes.scroll}>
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
			<ul className={classes.legend}>
				<li>
					<span
						aria-hidden="true"
						className={classes.pair}
						data-cited
						style={heat(1, data.conversationCount)}
					>
						1
					</span>
					{t`Conversations cited`}
				</li>
				<li>
					<span aria-hidden="true" className={classes.mark}>
						*
					</span>
					{t`A passage here is also cited for another pair`}
				</li>
				<li>
					<span aria-hidden="true" className={classes.pair} />
					{t`Relationship found, no passage cited`}
				</li>
				<li>
					<span aria-hidden="true" className={classes.empty} />
					{t`No relationship found, which does not mean there is none`}
				</li>
			</ul>
		</>
	);

	const points = groups.map((_, i) => onCircle(i, groups.length, compact));
	const network = (
		<div className={classes.network}>
			<div className={classes.viewport} aria-hidden="true">
				<div
					className={classes.diagram}
					style={
						compact
							? { minWidth: Math.max(216, groups.length * 16) }
							: undefined
					}
				>
					<svg
						aria-hidden="true"
						preserveAspectRatio="none"
						viewBox="0 0 100 100"
					>
						{pairs.map((c) => (
							<line
								data-selected={selected === c.key || undefined}
								data-uncited={c.conversations === 0 || undefined}
								key={c.key}
								vectorEffect="non-scaling-stroke"
								x1={points[c.a].x}
								x2={points[c.b].x}
								y1={points[c.a].y}
								y2={points[c.b].y}
							/>
						))}
					</svg>
					{groups.map((g, i) => (
						<span
							className={classes.node}
							data-selected={
								(cell && (cell.a === i || cell.b === i)) || undefined
							}
							key={g.id}
							style={{ left: `${points[i].x}%`, top: `${points[i].y}%` }}
						>
							{compact ? i + 1 : g.name}
						</span>
					))}
				</div>
			</div>
			<ul aria-label={t`Relationships`} className={classes.pairs}>
				{pairs.map((c) => (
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
						>
							<span>
								{marker(c.a)}
								{groups[c.a].name} · {marker(c.b)}
								{groups[c.b].name}
							</span>
							<Text c="dimmed" component="span" size="xs">
								{[cited(c), c.shared && sharedWords]
									.filter(Boolean)
									.join(" · ")}
							</Text>
						</UnstyledButton>
					</li>
				))}
			</ul>
		</div>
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
					{cell.relations
						.filter((r) => r.label)
						.map((r) => (
							<Text key={r.id} size="sm">
								{t`A language model described this relationship as “${r.label}”.`}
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
			<Title order={5}>{t`Who spoke`}</Title>
			{people(groups)}
		</section>
	);
	if (workspace)
		return workspace.render({
			detail: cell ? detail : null,
			key: roster,
			stage: (
				<div className={`${classes.root} ph-no-capture`} data-integrated>
					<div className={classes.heading}>
						<Text
							id={summaryId}
							size="lg"
						>{t`Conversations cited for each pair of groups`}</Text>
						<Text
							size="sm"
							c="dimmed"
						>{t`A language model identified these relationships. Each conversation counts once per pair. Read the passages to check what they support.`}</Text>
					</div>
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
			<div>
				<Text id={summaryId} size="sm">
					{t`Conversations cited for each pair of groups`}
				</Text>
				<Text c="dimmed" size="xs">
					{t`A language model identified these relationships. Each conversation counts once per pair. Read the passages to check what they support.`}
				</Text>
			</div>
			{view === "grid" ? (
				grid
			) : (
				<>
					{pairs.some((c) => !c.conversations) && (
						<Text size="xs" c="dimmed">
							{t`A dashed line means no passage was cited for that relationship.`}
						</Text>
					)}
					{network}
				</>
			)}
			{detail}
			{roster}
		</div>
	);
}
