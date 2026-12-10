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
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { DensityDial } from "@/components/map/panels/MapToolbar";
import { d3 } from "@/components/map/renderers/d3";
import type { GtmNetworkNode, GtmNetworkResponse } from "@/features/staff/gtm";
import { CARD, cardSide, layoutNetwork, type Point } from "./gtmNetworkLayout";

type ColorBy = "community" | "status" | "sector";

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
const STATUS_COLOR: Record<GtmNetworkNode["status"], string> = {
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

/**
 * Colour strength from momentum: a quiet organisation is washed out, a busy one vivid.
 * Without any momentum on the map every card takes a middle strength.
 */
const strength = (momentum: number, max: number) =>
	max > 0 ? Math.round(18 + 57 * Math.sqrt(Math.max(0, momentum) / max)) : 40;
const tint = (color: string, pct: number) =>
	`color-mix(in oklab, ${color} ${pct}%, var(--mantine-color-body))`;

/** The network as a map: organisations placed by their links, coloured by cluster, status or sector. */
export function GtmNetworkMap({ data }: { data: GtmNetworkResponse }) {
	const [colorBy, setColorBy] = useState<ColorBy>("community");
	const [showSingles, setShowSingles] = useState(false);
	const [selected, setSelected] = useState<string | null>(null);
	const [hovered, setHovered] = useState<string | null>(null);
	/** The zoom level, updated when a zoom gesture ends; it picks what the cards show. */
	const [zoomK, setZoomK] = useState(1);
	const [density, setDensity] = useState(1);
	// The layout follows the dial a moment behind, so dragging it stays smooth.
	const layoutDensity = useDeferredValue(density);
	const svgRef = useRef<SVGSVGElement>(null);
	const layerRef = useRef<SVGGElement>(null);
	/** Cards the viewer has dragged, by key; cleared when the layout changes. */
	const [dragged, setDragged] = useState<ReadonlyMap<string, Point>>(new Map());
	const drag = useRef<{
		key: string;
		x: number;
		y: number;
		from: Point;
		k: number;
		moved: boolean;
	} | null>(null);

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
	const positions = useMemo(
		() =>
			layoutNetwork(
				nodes.map((n) => ({ ...n, size: sizes.get(n.key) })),
				edges,
				ASPECT,
				layoutDensity,
			),
		[nodes, edges, sizes, layoutDensity],
	);
	useEffect(() => {
		if (positions) setDragged(new Map());
	}, [positions]);
	const at = (key: string) => dragged.get(key) ?? positions.get(key);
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

	const focus = selected ?? hovered;
	const near = useMemo(() => {
		if (!focus) return null;
		const s = new Set([focus]);
		for (const e of edges) {
			if (e.a === focus) s.add(e.b);
			if (e.b === focus) s.add(e.a);
		}
		return s;
	}, [focus, edges]);

	// Pan and zoom, fitted to the whole map whenever the layout changes.
	useEffect(() => {
		const svg = svgRef.current;
		const layer = layerRef.current;
		if (!svg || !layer || positions.size === 0) return;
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
						<Trans>
							{nodes.length} organisations, {edges.length} links, {communities}{" "}
							clusters
						</Trans>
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
				<svg
					ref={svgRef}
					width="100%"
					height={HEIGHT}
					role="img"
					aria-label={t`Map of organisations and their links`}
					style={{
						background: "var(--mantine-color-body)",
						border: "1px solid var(--mantine-color-default-border)",
						borderRadius: "var(--mantine-radius-md)",
						cursor: "grab",
						display: "block",
					}}
					onClick={() => setSelected(null)}
					onKeyDown={(e) => {
						if (e.key === "Escape") setSelected(null);
					}}
				>
					<g ref={layerRef}>
						{edges.map((e) => {
							const a = at(e.a);
							const b = at(e.b);
							if (!a || !b) return null;
							const lit =
								near?.has(e.a) &&
								near.has(e.b) &&
								(e.a === focus || e.b === focus);
							return (
								<line
									key={`${e.a}|${e.b}`}
									x1={a.x}
									y1={a.y}
									x2={b.x}
									y2={b.y}
									stroke={kindOf(e.kinds[0] ?? "").color}
									// Stronger links are thicker; screen px at any zoom.
									strokeWidth={
										(lit ? 1.8 : 1) * (1 + Math.log(Math.max(1, e.weight)))
									}
									vectorEffect="non-scaling-stroke"
									strokeOpacity={near ? (lit ? 0.95 : 0.08) : 0.45}
								/>
							);
						})}
						{nodes.map((n) => {
							const p = at(n.key);
							if (!p) return null;
							const dim = near && !near.has(n.key);
							const color = colorOf(n);
							const Icon = STATUS_ICON[n.status];
							const size = sizes.get(n.key) ?? CARD.side;
							const tier = tierOf(size * zoomK);
							// Icons keep about 22 screen px at every zoom.
							const icon = Math.min(size * 0.5, 22 / zoomK);
							const band = n.status === "customer" ? size * 0.07 : 0;
							return (
								// biome-ignore lint/a11y/useSemanticElements: an SVG node cannot be a <button>; it takes the button role and keys instead.
								<g
									key={n.key}
									data-card
									transform={`translate(${p.x - size / 2},${p.y - size / 2})`}
									opacity={dim ? 0.2 : 1}
									style={{
										cursor: "grab",
										outline: "none",
										touchAction: "none",
									}}
									role="button"
									tabIndex={0}
									aria-label={n.name}
									onFocus={() => setHovered(n.key)}
									onBlur={() => setHovered(null)}
									onKeyDown={(ev) => {
										if (ev.key !== "Enter" && ev.key !== " ") return;
										ev.preventDefault();
										ev.stopPropagation();
										setSelected(n.key === selected ? null : n.key);
									}}
									onMouseEnter={() => setHovered(n.key)}
									onMouseLeave={() => setHovered(null)}
									onPointerDown={(ev) => {
										if (ev.button !== 0 || !svgRef.current) return;
										ev.currentTarget.setPointerCapture(ev.pointerId);
										drag.current = {
											from: p,
											k: d3.zoomTransform(svgRef.current).k,
											key: n.key,
											moved: false,
											x: ev.clientX,
											y: ev.clientY,
										};
									}}
									onPointerMove={(ev) => {
										const d = drag.current;
										if (!d || d.key !== n.key) return;
										const dx = ev.clientX - d.x;
										const dy = ev.clientY - d.y;
										if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return;
										d.moved = true;
										setDragged((prev) =>
											new Map(prev).set(n.key, {
												x: d.from.x + dx / d.k,
												y: d.from.y + dy / d.k,
											}),
										);
									}}
									onPointerUp={(ev) => {
										const d = drag.current;
										drag.current = null;
										if (ev.currentTarget.hasPointerCapture(ev.pointerId))
											ev.currentTarget.releasePointerCapture(ev.pointerId);
										if (d && !d.moved)
											setSelected(n.key === selected ? null : n.key);
									}}
									// The press is handled above; this only keeps the map from clearing the selection.
									onClick={(ev) => ev.stopPropagation()}
								>
									<title>{n.name}</title>
									<rect
										width={size}
										height={size}
										fill={tint(color, strength(n.momentum, maxMomentum))}
										stroke={
											focus === n.key
												? "var(--mantine-color-text)"
												: "var(--mantine-color-default-border)"
										}
										strokeWidth={focus === n.key ? 2.5 / zoomK : 1 / zoomK}
									/>
									{n.status === "customer" && (
										<rect
											width={size}
											height={band}
											fill="var(--mantine-color-text)"
										/>
									)}
									{tier === "icon" ? (
										<g
											transform={`translate(${(size - icon) / 2},${(size - icon) / 2})`}
										>
											<Icon
												size={icon}
												weight="regular"
												color="var(--mantine-color-text)"
											/>
										</g>
									) : (
										<foreignObject
											x={0}
											y={band}
											width={size}
											height={size - band}
										>
											{/* Most organisation names are Dutch; this picks the Dutch hyphenation. */}
											<div
												lang="nl"
												style={{
													color: "var(--mantine-color-text)",
													display: "flex",
													flexDirection: "column",
													gap: 1,
													height: "100%",
													justifyContent: "center",
													overflow: "hidden",
													padding: size * 0.06,
												}}
											>
												<div
													style={{
														display: "-webkit-box",
														fontSize: size * (tier === "detail" ? 0.125 : 0.14),
														hyphens: "auto",
														lineHeight: 1.15,
														overflow: "hidden",
														overflowWrap: "break-word",
														WebkitBoxOrient: "vertical",
														WebkitLineClamp: tier === "detail" ? 3 : 4,
													}}
												>
													{n.name}
												</div>
												{tier === "detail" && (
													<div style={{ fontSize: size * 0.1, opacity: 0.75 }}>
														{plural(n.links, {
															one: "# link",
															other: "# links",
														})}
														{n.customer_links > 0 &&
															` · ${plural(n.customer_links, { one: "# customer", other: "# customers" })}`}
													</div>
												)}
											</div>
										</foreignObject>
									)}
								</g>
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
						<Stack gap={6}>
							<Group justify="space-between" wrap="nowrap" gap="xs">
								<Text fw={600} size="sm">
									{selectedNode.name}
								</Text>
								<Button
									size="compact-xs"
									variant="subtle"
									onClick={() => setSelected(null)}
								>
									<Trans>Close</Trans>
								</Button>
							</Group>
							<Group gap={6}>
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
									<Text span fw={500} size="xs">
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
					<Group key={k} gap={6}>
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
						line: stronger link. Dark band: customer. Drag cards to move them;
						zoom in to read names.
					</Trans>
				</Text>
			</Group>
		</Stack>
	);
}
