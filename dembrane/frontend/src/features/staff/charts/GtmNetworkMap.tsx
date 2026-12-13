import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Button,
	Group,
	Paper,
	SegmentedControl,
	Stack,
	Switch,
	Text,
} from "@mantine/core";
import { Buildings, Handshake, Target } from "@phosphor-icons/react";
import {
	memo,
	type PointerEvent,
	useCallback,
	useDeferredValue,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { DensityDial } from "@/components/map/panels/MapToolbar";
import { d3 } from "@/components/map/renderers/d3";
import type { GtmNetworkNode, GtmNetworkResponse } from "@/features/staff/gtm";
import { CARD, cardSide, type Point } from "./gtmNetworkLayout";
import { hopsFrom } from "./hopsFrom";
import {
	createLiveSimulation,
	type LiveSimulation,
} from "./liveNetworkSimulation";
import { useNetworkLayout } from "./useNetworkLayout";
import { wrapName } from "./wrapName";

type ColorBy = "community" | "status" | "sector";
type Status = GtmNetworkNode["status"];

const PALETTE = [
	"blue",
	"teal",
	"grape",
	"orange",
	"cyan",
	"pink",
	"lime",
	"indigo",
	"yellow",
	"red",
].map((c) => `var(--mantine-color-${c}-6)`);
const MUTED = "var(--mantine-color-gray-5)";
const STATUS_COLOR: Record<Status, string> = {
	customer: "var(--mantine-color-teal-7)",
	other: MUTED,
	prospect: "var(--mantine-color-orange-6)",
};

/** Link kinds in plain words, and the colour family each is drawn in. */
const KIND: Record<string, { label: () => string; color: string }> = {
	client_of: { color: "var(--mantine-color-orange-5)", label: () => t`client` },
	co_delivered_with: {
		color: "var(--mantine-color-grape-5)",
		label: () => t`ran a project together`,
	},
	email: { color: "var(--mantine-color-blue-5)", label: () => t`email` },
	funded_by: { color: "var(--mantine-color-gray-5)", label: () => t`funder` },
	introduced_by: {
		color: "var(--mantine-color-teal-6)",
		label: () => t`referral`,
	},
	meeting: { color: "var(--mantine-color-blue-5)", label: () => t`meeting` },
	member_of: { color: "var(--mantine-color-gray-5)", label: () => t`member` },
	partner_of: {
		color: "var(--mantine-color-grape-5)",
		label: () => t`partner`,
	},
	shared_people: {
		color: "var(--mantine-color-teal-6)",
		label: () => t`shared people`,
	},
};
export const kindOf = (k: string) =>
	KIND[k] ?? { color: MUTED, label: () => k.replace(/_/g, " ") };

const HEIGHT = 560;
/** The usual width of the map over its height on a desktop screen. */
const ASPECT = 2.4;

/**
 * What a card shows at its size on screen: an icon from afar, the name closer, the name and
 * counts close up. A bigger card (more momentum) resolves sooner.
 */
type Tier = "icon" | "name" | "detail";
const tierOf = (screenPx: number): Tier =>
	screenPx < 64 ? "icon" : screenPx < 136 ? "name" : "detail";
/** A drag moves a card once the pointer has gone this far; less is a click. */
const DRAG_PX = 4;
const STATUS_ICON = {
	customer: Handshake,
	other: Buildings,
	prospect: Target,
} as const;
const STATUSES = ["customer", "prospect", "other"] as const;

/**
 * Colour strength from momentum: a quiet organisation is washed out, a busy one vivid.
 * Without any momentum on the map every card takes a middle strength.
 */
const strength = (momentum: number, max: number) =>
	max > 0 ? Math.round(18 + 57 * Math.sqrt(Math.max(0, momentum) / max)) : 40;
const tint = (color: string, pct: number) =>
	`color-mix(in oklab, ${color} ${pct}%, var(--mantine-color-body))`;

/** Final brightness from the focused card through four steps of connections. */
const HOPS = [
	{ card: 1, line: 0.95 },
	{ card: 1, line: 0.95 },
	{ card: 0.55, line: 0.6 },
	{ card: 0.3, line: 0.35 },
	{ card: 0.17, line: 0.2 },
];
const hopRules = HOPS.map(
	({ card, line }, d) => `
.gtm-network [data-hop="${d}"] { --gtm-hop: ${d}; }
.gtm-network[data-focus] [data-card][data-hop="${d}"] { opacity: ${card}; }
.gtm-network[data-focus] line[data-hop="${d}"] { stroke-opacity: ${line}; }`,
).join("");

/**
 * Transition from the current brightness, even when focus moves mid-fade. Start at the
 * outermost visible step. The focused card and its neighbours are always clear.
 */
const MAP_CSS = `
.gtm-network[data-focus] [data-card] { opacity: 0.07; }
.gtm-network[data-focus] line { stroke-opacity: 0.04; }${hopRules}
.gtm-network [data-card][data-hop="0"] .gtm-card-face { stroke: var(--mantine-color-text); stroke-width: 2.5px; }
.gtm-network [data-card] { cursor: grab; outline: none; touch-action: none; }
@media (prefers-reduced-motion: no-preference) {
  .gtm-network [data-card] { transition: opacity 240ms ease-out; }
  .gtm-network line { transition: stroke-opacity 240ms ease-out; }
  .gtm-network [data-hop] { transition-delay: calc((var(--gtm-outer-hop) - var(--gtm-hop)) * 90ms); }
  .gtm-network [data-hop="0"], .gtm-network [data-hop="1"] { transition: none; }
}
`;

function setHop(el: SVGElement, hop: number | undefined) {
	if (hop === undefined) el.removeAttribute("data-hop");
	else if (el.dataset.hop !== String(hop)) el.dataset.hop = String(hop);
}

type CardProps = {
	tabStop: boolean;
	selected: boolean;
	node: GtmNetworkNode;
	x: number;
	y: number;
	size: number;
	fill: string;
	tier: Tier;
	/** Icon side in map units. */
	icon: number;
	iconId: string;
};

/** One organisation's card; redrawn only when one of its own props changes. */
const MapCard = memo(function MapCard({
	tabStop,
	selected,
	node,
	x,
	y,
	size,
	fill,
	tier,
	icon,
	iconId,
}: CardProps) {
	const band = node.status === "customer" ? size * 0.07 : 0;
	const detail = tier === "detail";
	const font = size * (detail ? 0.125 : 0.14);
	const pad = size * 0.07;
	// About 0.56 em per character in the app's typeface.
	const lines =
		tier === "icon"
			? []
			: wrapName(node.name, (size - 2 * pad) / (font * 0.56), detail ? 3 : 4);
	const meta = detail
		? `${plural(node.links, { one: "# link", other: "# links" })}${
				node.customer_links > 0
					? ` · ${plural(node.customer_links, { one: "# customer", other: "# customers" })}`
					: ""
			}`
		: null;
	const lineH = font * 1.15;
	const metaFont = size * 0.1;
	const blockH = lines.length * lineH + (meta ? metaFont * 1.4 : 0);
	const top = band + (size - band - blockH) / 2 + font * 0.85;
	return (
		// biome-ignore lint/a11y/useSemanticElements: an SVG node cannot be a <button>; it takes the button role and keys instead.
		<g
			data-card
			data-key={node.key}
			transform={`translate(${x - size / 2},${y - size / 2})`}
			role="button"
			tabIndex={tabStop ? 0 : -1}
			aria-pressed={selected}
			aria-label={node.name}
		>
			<title>{node.name}</title>
			<rect
				className="gtm-card-face"
				width={size}
				height={size}
				fill={fill}
				stroke="var(--mantine-color-default-border)"
				strokeWidth={1}
				vectorEffect="non-scaling-stroke"
			/>
			{band > 0 && (
				<rect width={size} height={band} fill="var(--mantine-color-text)" />
			)}
			{tier === "icon" ? (
				<use
					href={`#${iconId}`}
					x={(size - icon) / 2}
					y={(size - icon) / 2}
					width={icon}
					height={icon}
					style={{ color: "var(--mantine-color-text)" }}
				/>
			) : (
				<text fill="var(--mantine-color-text)" fontSize={font}>
					{lines.map((line, i) => (
						<tspan key={line + String(i)} x={pad} y={top + i * lineH}>
							{line}
						</tspan>
					))}
					{meta && (
						<tspan
							x={pad}
							y={top + lines.length * lineH + metaFont * 0.4}
							fontSize={metaFont}
							opacity={0.75}
						>
							{meta}
						</tspan>
					)}
				</text>
			)}
		</g>
	);
});

type LinkProps = {
	a: string;
	b: string;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	color: string;
	width: number;
};

const MapLink = memo(function MapLink({
	a,
	b,
	x1,
	y1,
	x2,
	y2,
	color,
	width,
}: LinkProps) {
	return (
		<line
			data-a={a}
			data-b={b}
			x1={x1}
			y1={y1}
			x2={x2}
			y2={y2}
			stroke={color}
			strokeWidth={width}
			strokeOpacity={0.45}
			vectorEffect="non-scaling-stroke"
		/>
	);
});

/** The network as a map: organisations placed by their links, coloured by cluster, status or sector. */
export function GtmNetworkMap({ data }: { data: GtmNetworkResponse }) {
	const [colorBy, setColorBy] = useState<ColorBy>("community");
	const [showSingles, setShowSingles] = useState(false);
	const [selection, setSelected] = useState<string | null>(null);
	const [tabKey, setTabKey] = useState<string | null>(null);
	/** The zoom level, updated when a zoom gesture ends; it picks what the cards show. */
	const [zoomK, setZoomK] = useState(1);
	const [density, setDensity] = useState(1);
	// The layout follows the dial a moment behind, so dragging it stays smooth.
	const layoutDensity = useDeferredValue(density);
	const svgRef = useRef<SVGSVGElement>(null);
	const layerRef = useRef<SVGGElement>(null);
	const iconBase = `gtm-icon${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
	/** Where each card is right now in the live simulation; rendering reads it so it never fights the motion. */
	const live = useRef(new Map<string, Point>());
	const simRef = useRef<LiveSimulation | null>(null);

	// Organisations with a single link and no place in the CRM are most of the research finds;
	// hidden by default so the clusters and the bridges between them stand out.
	const nodes = useMemo(() => {
		const first = data.nodes.filter(
			(n) =>
				n.links > 0 && (showSingles || n.links > 1 || n.status !== "other"),
		);
		// Drop what is left without a visible link, so the map shows only connections.
		const keep = new Set(first.map((n) => n.key));
		const linked = new Set<string>();
		for (const e of data.edges)
			if (keep.has(e.a) && keep.has(e.b)) {
				linked.add(e.a);
				linked.add(e.b);
			}
		return first.filter((n) => linked.has(n.key));
	}, [data.nodes, data.edges, showSingles]);
	const keys = useMemo(() => new Set(nodes.map((n) => n.key)), [nodes]);
	const selected = selection && keys.has(selection) ? selection : null;
	const tabStop = tabKey && keys.has(tabKey) ? tabKey : nodes[0]?.key;
	const edges = useMemo(
		() => data.edges.filter((e) => keys.has(e.a) && keys.has(e.b)),
		[data.edges, keys],
	);
	const maxMomentum = useMemo(
		() => Math.max(0, ...nodes.map((n) => n.momentum)),
		[nodes],
	);
	// More momentum, bigger card.
	const sizes = useMemo(
		() => new Map(nodes.map((n) => [n.key, cardSide(n.momentum, maxMomentum)])),
		[nodes, maxMomentum],
	);
	const layoutNodes = useMemo(
		() =>
			nodes.map((n) => ({
				group: n.group,
				key: n.key,
				links: n.links,
				size: sizes.get(n.key),
			})),
		[nodes, sizes],
	);
	const layoutEdges = useMemo(
		() => edges.map((e) => ({ a: e.a, b: e.b, weight: e.weight })),
		[edges],
	);
	const { positions, pending } = useNetworkLayout(
		layoutNodes,
		layoutEdges,
		ASPECT,
		layoutDensity,
	);
	const at = (key: string) => live.current.get(key) ?? positions?.get(key);

	// The live simulation: cards glide from where they are to the new layout, and react to drags.
	// Each frame moves the cards and lines on the page directly; React is not involved.
	const simInputs = useRef({ layoutEdges, layoutNodes });
	simInputs.current = { layoutEdges, layoutNodes };
	useEffect(() => {
		const layer = layerRef.current;
		if (!positions || !layer) return;
		const { layoutEdges, layoutNodes } = simInputs.current;
		const cards = new Map(
			[...layer.querySelectorAll("[data-card]")].map((el) => [
				el.getAttribute("data-key") ?? "",
				el,
			]),
		);
		const lines = [...layer.querySelectorAll("line[data-a]")].map((el) => ({
			a: el.getAttribute("data-a") ?? "",
			b: el.getAttribute("data-b") ?? "",
			el,
		}));
		const placed = layoutNodes.flatMap((n) => {
			const anchor = positions.get(n.key);
			return anchor
				? [
						{
							anchor,
							key: n.key,
							size: n.size ?? CARD.side,
							start: live.current.get(n.key) ?? anchor,
						},
					]
				: [];
		});
		const sim = createLiveSimulation({
			edges: layoutEdges.map((e) => ({ ...e, weight: e.weight ?? 1 })),
			nodes: placed,
			onTick: (ns) => {
				for (const n of ns) {
					const x = n.x ?? 0;
					const y = n.y ?? 0;
					live.current.set(n.key, { x, y });
					cards
						.get(n.key)
						?.setAttribute(
							"transform",
							`translate(${x - n.size / 2},${y - n.size / 2})`,
						);
				}
				for (const l of lines) {
					const a = live.current.get(l.a);
					const b = live.current.get(l.b);
					if (!a || !b) continue;
					l.el.setAttribute("x1", String(a.x));
					l.el.setAttribute("y1", String(a.y));
					l.el.setAttribute("x2", String(b.x));
					l.el.setAttribute("y2", String(b.y));
				}
			},
			still:
				window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
				false,
		});
		simRef.current = sim;
		return () => {
			sim.stop();
			simRef.current = null;
		};
	}, [positions]);

	// Cluster colours go to the largest clusters on the map, not the largest overall.
	const paletteSlot = useMemo(() => {
		const size = new Map<number, number>();
		for (const n of nodes)
			size.set(n.community, (size.get(n.community) ?? 0) + 1);
		return new Map(
			[...size.entries()]
				.filter(([, count]) => count > 1)
				.sort((x, y) => y[1] - x[1] || x[0] - y[0])
				.slice(0, PALETTE.length)
				.map(([community], i) => [community, i]),
		);
	}, [nodes]);
	const byKey = useMemo(
		() => new Map(data.nodes.map((n) => [n.key, n])),
		[data.nodes],
	);
	const sectors = useMemo(
		() =>
			[
				...new Set(nodes.map((n) => n.sector).filter((s): s is string => !!s)),
			].sort(),
		[nodes],
	);
	const colorOf = (n: GtmNetworkNode) => {
		if (colorBy === "status") return STATUS_COLOR[n.status];
		if (colorBy === "sector") {
			const i = n.sector ? sectors.indexOf(n.sector) : -1;
			return i >= 0 && i < PALETTE.length ? PALETTE[i] : MUTED;
		}
		const slot = paletteSlot.get(n.community);
		return slot === undefined ? MUTED : PALETTE[slot];
	};
	const neighbours = useMemo(() => {
		const m = new Map<string, string[]>();
		for (const e of edges) {
			m.set(e.a, [...(m.get(e.a) ?? []), e.b]);
			m.set(e.b, [...(m.get(e.b) ?? []), e.a]);
		}
		return m;
	}, [edges]);

	/** Highlights one organisation and its links straight on the page, or clears it. */
	const light = useCallback(
		(focus: string | null) => {
			const layer = layerRef.current;
			if (!layer) return;
			if (!focus) {
				layer.removeAttribute("data-focus");
				layer.style.removeProperty("--gtm-outer-hop");
				for (const el of layer.querySelectorAll("[data-hop]"))
					el.removeAttribute("data-hop");
				return;
			}
			const hops = hopsFrom(neighbours, focus, HOPS.length - 1);
			// Disconnected cards and those beyond four steps fade together first.
			let outer = 0;
			for (const card of layer.querySelectorAll<SVGGElement>("[data-card]")) {
				const hop = hops.get(card.dataset.key ?? "");
				outer = Math.max(outer, hop ?? HOPS.length);
				setHop(card, hop);
			}
			// Each link fades with its farther endpoint.
			for (const line of layer.querySelectorAll<SVGLineElement>(
				"line[data-a]",
			)) {
				const a = hops.get(line.dataset.a ?? "");
				const b = hops.get(line.dataset.b ?? "");
				setHop(
					line,
					a === undefined || b === undefined ? undefined : Math.max(a, b, 1),
				);
			}
			layer.style.setProperty("--gtm-outer-hop", String(outer));
			layer.setAttribute("data-focus", "");
		},
		[neighbours],
	);
	const hovered = useRef<string | null>(null);
	const endPreview = () => {
		hovered.current = null;
		light(selected);
	};
	// Removing a card does not reliably fire a blur or pointer-leave event.
	useEffect(() => {
		if (selection && !selected) setSelected(null);
		if (hovered.current && !keys.has(hovered.current)) hovered.current = null;
		if (positions) light(hovered.current ?? selected);
	}, [keys, light, selected, selection, positions]);

	// Pan and zoom, fitted to the whole map whenever the layout changes.
	useEffect(() => {
		const svg = svgRef.current;
		const layer = layerRef.current;
		if (!svg || !layer || !positions || positions.size === 0) return;
		let maxX = 0;
		let maxY = 0;
		for (const [key, p] of positions) {
			const half = (sizes.get(key) ?? CARD.side) / 2;
			maxX = Math.max(maxX, p.x + half);
			maxY = Math.max(maxY, p.y + half);
		}
		const width = svg.clientWidth || 900;
		const k = Math.min(width / (maxX + 40), HEIGHT / (maxY + 40), 2);
		const behaviour = d3
			.zoom<SVGSVGElement>()
			.scaleExtent([k / 2, k * 12])
			// A press on a card drags the card, not the map.
			.filter(
				(event) =>
					event.type === "wheel" ||
					!(event.target as Element | null)?.closest?.("[data-card]"),
			)
			.on("zoom", (event) =>
				layer.setAttribute("transform", event.transform.toString()),
			)
			.on("end", (event) => setZoomK(event.transform.k));
		const selection = d3.select(svg);
		behaviour(selection);
		behaviour.transform(
			selection,
			d3.zoomIdentity
				.translate((width - maxX * k) / 2, (HEIGHT - maxY * k) / 2)
				.scale(k),
		);
	}, [positions, sizes]);

	// Dragging pins the card in the live simulation; its links pull the neighbours along.
	const drag = useRef<{
		key: string;
		el: SVGGElement;
		x: number;
		y: number;
		from: Point;
		k: number;
		moved: boolean;
	} | null>(null);
	const cardOf = (target: EventTarget | null) =>
		(target as Element | null)?.closest?.("[data-card]") as SVGGElement | null;
	const onPointerDown = (ev: PointerEvent<SVGGElement>) => {
		const el = cardOf(ev.target);
		const key = el?.getAttribute("data-key");
		const from = key ? at(key) : undefined;
		if (!el || !key || !from || ev.button !== 0 || !svgRef.current) return;
		el.setPointerCapture(ev.pointerId);
		drag.current = {
			el,
			from,
			k: d3.zoomTransform(svgRef.current).k,
			key,
			moved: false,
			x: ev.clientX,
			y: ev.clientY,
		};
	};
	const onPointerMove = (ev: PointerEvent<SVGGElement>) => {
		const d = drag.current;
		if (!d) return;
		const dx = ev.clientX - d.x;
		const dy = ev.clientY - d.y;
		if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return;
		if (!d.moved) simRef.current?.grab(d.key);
		d.moved = true;
		simRef.current?.move(d.key, {
			x: d.from.x + dx / d.k,
			y: d.from.y + dy / d.k,
		});
	};
	const onPointerUp = (ev: PointerEvent<SVGGElement>) => {
		const d = drag.current;
		drag.current = null;
		if (!d) return;
		if (d.el.hasPointerCapture(ev.pointerId))
			d.el.releasePointerCapture(ev.pointerId);
		if (d.moved) simRef.current?.drop(d.key);
		else setSelected((s) => (s === d.key ? null : d.key));
	};
	const onPointerOver = (ev: PointerEvent<SVGGElement>) => {
		const key = cardOf(ev.target)?.getAttribute("data-key") ?? null;
		if (key === hovered.current || drag.current) return;
		hovered.current = key;
		light(key ?? selected);
	};

	const selectedNode = selected ? byKey.get(selected) : undefined;
	const selectedLinks = selected
		? data.edges
				.filter((e) => e.a === selected || e.b === selected)
				.map((e) => ({
					kinds: e.kinds,
					other: byKey.get(e.a === selected ? e.b : e.a),
				}))
				.filter((l) => l.other)
				.sort((x, y) => (y.other?.links ?? 0) - (x.other?.links ?? 0))
		: [];
	const communities = new Set(nodes.map((n) => n.community)).size;

	return (
		<Stack gap="xs">
			<Group justify="space-between" gap="sm" wrap="wrap">
				<SegmentedControl
					size="xs"
					value={colorBy}
					onChange={(v) => setColorBy(v as ColorBy)}
					data={[
						{ label: t`Cluster`, value: "community" },
						{ label: t`Customer or prospect`, value: "status" },
						{ label: t`Sector`, value: "sector" },
					]}
				/>
				<Group gap="md">
					<DensityDial density={density} onChange={setDensity} />
					<Text size="xs" c="dimmed">
						{pending ? (
							<Trans>Arranging the map…</Trans>
						) : (
							<Trans>
								{nodes.length} organisations, {edges.length} links,{" "}
								{communities} clusters
							</Trans>
						)}
					</Text>
					<Switch
						size="xs"
						checked={showSingles}
						onChange={(e) => setShowSingles(e.currentTarget.checked)}
						label={t`Show organisations with one link`}
					/>
				</Group>
			</Group>

			<div style={{ position: "relative" }}>
				{/* biome-ignore lint/a11y/useSemanticElements: interactive SVG cards require a group inside the graphic. */}
				<svg
					ref={svgRef}
					width="100%"
					height={HEIGHT}
					role="group"
					aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home End"
					aria-label={t`Map of organisations and their links`}
					style={{
						background: "var(--mantine-color-body)",
						border: "1px solid var(--mantine-color-default-border)",

						cursor: "grab",
						display: "block",
					}}
					onClick={(ev) => {
						if (!cardOf(ev.target)) setSelected(null);
					}}
					onKeyDown={(e) => {
						if (e.key === "Escape") setSelected(null);
					}}
				>
					<style>{MAP_CSS}</style>
					<defs>
						{STATUSES.map((s) => {
							const Icon = STATUS_ICON[s];
							return (
								<symbol key={s} id={`${iconBase}-${s}`} viewBox="0 0 256 256">
									<Icon size={256} weight="regular" color="currentColor" />
								</symbol>
							);
						})}
					</defs>
					{!positions && (
						<text
							x="50%"
							y="50%"
							textAnchor="middle"
							fill="var(--mantine-color-dimmed)"
						>
							{t`Arranging the map…`}
						</text>
					)}
					{/* biome-ignore lint/a11y/noStaticElementInteractions: one listener for every card on the map; each card is a focusable button. */}
					<g
						ref={layerRef}
						className="gtm-network"
						onPointerDown={onPointerDown}
						onPointerMove={onPointerMove}
						onPointerUp={onPointerUp}
						onPointerCancel={onPointerUp}
						onPointerOver={onPointerOver}
						onPointerLeave={endPreview}
						onBlur={(ev) => {
							if (
								ev.relatedTarget instanceof Node &&
								ev.currentTarget.contains(ev.relatedTarget)
							)
								return;
							endPreview();
						}}
						onFocus={(ev) => {
							hovered.current =
								cardOf(ev.target)?.getAttribute("data-key") ?? null;
							setTabKey(hovered.current);
							light(hovered.current ?? selected);
						}}
						onKeyDown={(ev) => {
							const card = cardOf(ev.target);
							const key = card?.getAttribute("data-key");
							if (!card || !key || ev.altKey || ev.metaKey || ev.ctrlKey)
								return;
							if (ev.key === "Enter" || ev.key === " ") {
								ev.preventDefault();
								setSelected((s) => (s === key ? null : key));
								return;
							}
							// Tab exits the graph. Arrow keys move between visible cards in document order.
							if (
								![
									"ArrowLeft",
									"ArrowRight",
									"ArrowUp",
									"ArrowDown",
									"Home",
									"End",
								].includes(ev.key)
							)
								return;
							ev.preventDefault();
							const cards = Array.from(
								ev.currentTarget.querySelectorAll<SVGGElement>("[data-card]"),
							);
							const step =
								ev.key === "ArrowLeft" || ev.key === "ArrowUp" ? -1 : 1;
							const next =
								ev.key === "Home"
									? 0
									: ev.key === "End"
										? cards.length - 1
										: (cards.indexOf(card) + step + cards.length) %
											cards.length;
							cards[next]?.focus();
						}}
					>
						{positions &&
							edges.map((e) => {
								const a = at(e.a);
								const b = at(e.b);
								if (!a || !b) return null;
								return (
									<MapLink
										key={`${e.a}|${e.b}`}
										a={e.a}
										b={e.b}
										x1={a.x}
										y1={a.y}
										x2={b.x}
										y2={b.y}
										color={kindOf(e.kinds[0] ?? "").color}
										// Stronger links are thicker; screen px at any zoom.
										width={1 + Math.log(Math.max(1, e.weight))}
									/>
								);
							})}
						{positions &&
							nodes.map((n) => {
								const p = at(n.key);
								if (!p) return null;
								const size = sizes.get(n.key) ?? CARD.side;
								return (
									<MapCard
										key={n.key}
										selected={n.key === selected}
										tabStop={n.key === tabStop}
										node={n}
										x={p.x}
										y={p.y}
										size={size}
										fill={tint(colorOf(n), strength(n.momentum, maxMomentum))}
										tier={tierOf(size * zoomK)}
										// Icons keep about 22 screen px at every zoom.
										icon={Math.min(size * 0.5, 22 / zoomK)}
										iconId={`${iconBase}-${n.status}`}
									/>
								);
							})}
					</g>
				</svg>

				{selectedNode && (
					<Paper
						withBorder
						shadow="sm"
						p="sm"
						radius="md"
						style={{
							maxHeight: HEIGHT - 24,
							overflowY: "auto",
							position: "absolute",
							right: 12,
							top: 12,
							width: "min(320px, calc(100% - 24px))",
						}}
					>
						<Stack gap="sm">
							<Group justify="space-between" wrap="nowrap" gap="xs">
								<Text size="sm">{selectedNode.name}</Text>
								<Button
									size="compact-xs"
									variant="subtle"
									onClick={() => setSelected(null)}
								>
									<Trans>Close</Trans>
								</Button>
							</Group>
							<Group gap="sm">
								<Badge
									size="xs"
									variant="light"
									color={
										selectedNode.status === "customer"
											? "teal"
											: selectedNode.status === "prospect"
												? "orange"
												: "gray"
									}
								>
									{selectedNode.status === "customer"
										? t`Customer`
										: selectedNode.status === "prospect"
											? t`Prospect`
											: t`Not in the CRM`}
								</Badge>
								<Text size="xs" c="dimmed">
									<Trans>
										Cluster {selectedNode.community}, {selectedNode.links}{" "}
										links, {selectedNode.customer_links} to customers
									</Trans>
								</Text>
							</Group>
							{selectedLinks.map((l) => (
								<Text key={l.other?.key} size="xs">
									<Text span size="xs">
										{l.other?.name}
									</Text>{" "}
									<Text span c="dimmed" size="xs">
										{l.kinds.map((k) => kindOf(k).label()).join(", ")}
										{l.other?.status === "customer" ? `, ${t`customer`}` : ""}
									</Text>
								</Text>
							))}
						</Stack>
					</Paper>
				)}
			</div>

			<Group gap="md" wrap="wrap">
				{[
					["client_of", t`client`],
					["partner_of", t`partner or project`],
					["introduced_by", t`referral or shared people`],
					["meeting", t`email or meeting`],
					["funded_by", t`funder or member`],
				].map(([k, label]) => (
					<Group key={k} gap="sm">
						<svg width="18" height="6" aria-hidden="true">
							<line
								x1="0"
								y1="3"
								x2="18"
								y2="3"
								stroke={kindOf(k).color}
								strokeWidth="2"
							/>
						</svg>
						<Text size="xs" c="dimmed">
							{label}
						</Text>
					</Group>
				))}
				<Text size="xs" c="dimmed">
					<Trans>
						Bigger, stronger-coloured card: more momentum. Shorter, thicker
						line: stronger link. Dark band: customer. Hover a card to follow its
						links outward, up to four steps. Drag cards to move them; zoom in to
						read names.
					</Trans>
				</Text>
			</Group>
		</Stack>
	);
}
