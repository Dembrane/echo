import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Box,
	Button,
	Group,
	Loader,
	Stack,
	Text,
} from "@mantine/core";
import {
	ArrowRightIcon,
	CornersOutIcon,
	MagnifyingGlassMinusIcon,
	MagnifyingGlassPlusIcon,
	MapTrifoldIcon,
	SquaresFourIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import {
	type ReactNode,
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useLocation } from "react-router";
import { findGraphCenter } from "@/components/map/graph/mst";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";

import { testId } from "@/lib/testUtils";
import {
	kindLabel,
	popcornIcon,
} from "@/portal/components/verify/receiptLabels";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { getPopcornMap } from "./api";
import { Categories } from "./Categories";
import {
	type Camera,
	centreAt,
	fitTransform,
	focusTransform,
	type Size,
	TAP_K,
	type Tier,
	tierOf,
	zoomRange,
} from "./camera";
import { usePortalMapCatalog } from "./i18n";
import { type Point, settleLayout } from "./layout";
import classes from "./PopcornMap.module.css";
import { startProjectFromReceipt } from "./paths";
import type { PopcornMapView } from "./types";
import { usePanZoom } from "./usePanZoom";

/** The walkthrough: the whole map, one of yours up close, then everyone lit up. */
type Step = "overview" | "focus" | "everyone";

/** A wrapping label, so the long pill fits a phone in every language. */
const WRAP = {
	h: "auto",
	mih: 44,
	py: "xs",
	styles: {
		inner: { height: "auto" },
		label: { height: "auto", lineHeight: 1.35, whiteSpace: "normal" as const },
	},
} as const;

/** The map's controls that lead elsewhere. Buttons, never links: the receipt's address holds its token. */
const useMapNav = (projectId: string, token: string) => {
	const navigate = useI18nNavigate();
	return {
		receipt: () =>
			navigate(`/${projectId}/receipt?${new URLSearchParams({ k: token })}`),
		start: () => navigate(`/${projectId}/start`),
	};
};

const BackToReceipt = ({ onClick }: { onClick: () => void }) => (
	<Button
		variant="subtle"
		color="gray"
		size="sm"
		px="sm"
		className="shrink-0"
		{...WRAP}
		onClick={onClick}
		{...testId("portal-map-back-to-receipt")}
	>
		<Trans>Back to receipt</Trans>
	</Button>
);

/**
 * The map ends with another recording unless the host opted into project invitations.
 */
const FinishPill = ({
	projectId,
	token,
	own,
}: {
	projectId: string;
	token: string;
	own: boolean;
}) => {
	const { i18n } = useLingui();
	const project = useParticipantProjectById(projectId);
	const nav = useMapNav(projectId, token);
	if (!project.data) return null;
	const arrow = <ArrowRightIcon size={16} weight="light" />;
	if (project.data.is_project_invite_enabled === true)
		return (
			<Button
				variant="filled"
				px={24}
				size="md"
				rightSection={arrow}
				{...WRAP}
				onClick={() =>
					startProjectFromReceipt({
						language: i18n.locale,
						projectId,
						surface: "map",
						token,
					})
				}
				{...testId("portal-map-start-project")}
			>
				<Trans id="portal.map.start_own_project">Start your own project</Trans>
			</Button>
		);
	if (
		project.data.is_conversation_allowed === false ||
		project.data.portal_card_plan?.journey?.recordAnother === false
	)
		return null;
	return (
		<Button
			variant="filled"
			px={24}
			size="md"
			rightSection={arrow}
			{...WRAP}
			onClick={nav.start}
			{...testId("portal-map-record")}
		>
			{own ? <Trans>Record another</Trans> : <Trans>Record your own</Trans>}
		</Button>
	);
};

const Bar = ({ children }: { children: ReactNode }) => (
	<Box
		bg="var(--app-background)"
		className="shrink-0 border-t px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
		style={{ borderColor: "var(--app-rule-color)" }}
	>
		<Group data-steps justify="space-between" gap="xs">
			{children}
		</Group>
	</Box>
);

const Page = ({ children }: { children: ReactNode }) => (
	<div
		className="absolute inset-0 flex flex-col"
		{...testId("portal-popcorn-map")}
	>
		{children}
	</div>
);

/** The map of a project's approved Popcorns, read with a receipt's share token. */
export function PopcornMap({
	projectId,
	token,
}: {
	projectId: string;
	token: string;
}) {
	const ready = usePortalMapCatalog();
	const location = useLocation();
	const own = (location.state as { own?: unknown } | null)?.own === true;
	const nav = useMapNav(projectId, token);
	const map = useQuery({
		queryFn: () => getPopcornMap(token, projectId),
		queryKey: ["verify", "receipt-map", projectId, token],
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: 300_000,
	});

	if (!ready || map.isLoading)
		return (
			<Stack align="center" className="px-4 py-8">
				<Loader size="sm" />
			</Stack>
		);

	if (!map.data)
		return (
			<Page>
				<Text
					size="lg"
					className="flex-1 px-4 py-8"
					{...testId("portal-map-unavailable")}
				>
					<Trans>This map is not available.</Trans>
				</Text>
				<Bar>
					<BackToReceipt onClick={nav.receipt} />
				</Bar>
			</Page>
		);

	if (map.data.nodes.length === 0)
		return (
			<Page>
				<Text
					size="lg"
					className="flex-1 px-4 py-8"
					{...testId("portal-map-empty")}
				>
					<Trans>No Popcorns on this map yet.</Trans>
				</Text>
				<Bar>
					<BackToReceipt onClick={nav.receipt} />
					<FinishPill projectId={projectId} token={token} own={own} />
				</Bar>
			</Page>
		);

	return (
		<MapView view={map.data} projectId={projectId} token={token} own={own} />
	);
}

/** Step 1's line: whose contributions these are and what the map is. */
const OverviewCopy = ({
	view,
	own,
}: {
	view: PopcornMapView;
	own: boolean;
}) => {
	if (!own && (view.scope === "own" || view.nodes.every((n) => n.mine)))
		return <Trans>This map shows the contributions from this receipt.</Trans>;
	if (view.scope === "own")
		return (
			<Trans>
				Here you can see your contributions and how they relate to each other.
			</Trans>
		);
	if (view.nodes.every((n) => n.mine))
		return (
			<Trans>
				You are the first on this map. Others appear here as they add theirs.
			</Trans>
		);
	return own ? (
		<Trans>
			Here you can see your contributions and how they relate to others.
		</Trans>
	) : (
		<Trans>
			Here you can see this receipt's contributions and how they relate to
			others.
		</Trans>
	);
};

const MapView = ({
	view,
	projectId,
	token,
	own,
}: {
	view: PopcornMapView;
	projectId: string;
	token: string;
	own: boolean;
}) => {
	const { i18n } = useLingui();
	const nav = useMapNav(projectId, token);
	const stageRef = useRef<HTMLElement>(null);
	const worldRef = useRef<HTMLDivElement>(null);
	const [step, setStep] = useState<Step>("overview");
	// Mount the long list only on first use, then keep the filter and scroll position.
	const [mode, setMode] = useState<"initial" | "map" | "categories">("initial");
	const byCategory = mode === "categories";
	const target = useRef<string | null>(null);
	const autoFit = useRef(true);
	const tierRef = useRef<Tier>("icon");
	const [size, setSize] = useState<Size>({ h: 0, w: 0 });

	const positions = useMemo(() => settleLayout(view.nodes, view.edges), [view]);
	const fit = useMemo(
		() => fitTransform(positions.values(), size, 24),
		[positions, size],
	);
	const range = zoomRange(fit.k);
	const formatDate = useMemo(() => {
		const f = new Intl.DateTimeFormat(i18n.locale, {
			dateStyle: "medium",
			timeZone: "UTC",
		});
		return (day: string) => {
			const d = new Date(`${day}T00:00:00Z`);
			return Number.isNaN(d.getTime()) ? null : f.format(d);
		};
	}, [i18n.locale]);

	// Each frame writes the camera straight to the world; React does not re-render.
	const write = useCallback((cam: Camera) => {
		const el = worldRef.current;
		if (!el) return;
		el.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`;
		el.style.setProperty("--k", String(cam.k));
		el.style.setProperty(
			"--lines",
			String(Math.max(1, Math.floor((132 * cam.k - 48) / 20))),
		);
		const tier = tierOf(cam.k, tierRef.current);
		tierRef.current = tier;
		el.dataset.tier = tier;
	}, []);

	const tap = (target: EventTarget | null, point: Point) => {
		const id = (target as Element | null)
			?.closest?.("[data-node]")
			?.getAttribute("data-node");
		let p = id ? positions.get(id) : undefined;
		// At a distance a chip can be just a few pixels wide. Give it a 44px
		// touch target and choose the closest centre where targets overlap.
		if (!p && tierRef.current === "icon") {
			const cam = pz.camera();
			let radius = 22;
			for (const candidate of positions.values()) {
				const distance = Math.hypot(
					candidate.x * cam.k + cam.x - point.x,
					candidate.y * cam.k + cam.y - point.y,
				);
				if (distance <= radius) {
					p = candidate;
					radius = distance;
				}
			}
		}
		if (!p) return false;
		autoFit.current = false;
		pz.animateTo(centreAt(p, TAP_K, size));
		return true;
	};

	const pz = usePanZoom(stageRef, {
		enabled: !byCategory,
		max: range.max,
		min: range.min,
		onChange: write,
		onMove: () => {
			autoFit.current = false;
		},
		onTap: tap,
	});

	useLayoutEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const measure = () =>
			setSize((prev) =>
				prev.w === el.clientWidth && prev.h === el.clientHeight
					? prev
					: { h: el.clientHeight, w: el.clientWidth },
			);
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	// Keep the full view fitted until someone takes control of the camera.
	useLayoutEffect(() => {
		if (size.w === 0 || size.h === 0 || !autoFit.current) return;
		pz.stop();
		pz.set(fit);
	}, [fit, pz, size.w, size.h]);

	// A step change moves the camera: out to the whole map, or to the caller's Popcorn and
	// its tree neighbours. The stage is read now; the size state can be a resize behind.
	const shownStep = useRef<Step>("overview");
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a step change moves the camera
	useLayoutEffect(() => {
		if (shownStep.current === step) return;
		shownStep.current = step;
		autoFit.current = step !== "focus";
		const stage = {
			h: stageRef.current?.clientHeight ?? 0,
			w: stageRef.current?.clientWidth ?? 0,
		};
		if (step !== "focus") {
			pz.animateTo(fitTransform(positions.values(), stage, 24));
			return;
		}
		const focusId =
			view.focus && positions.has(view.focus)
				? view.focus
				: findGraphCenter(view.nodes, view.edges);
		const focus = focusId ? positions.get(focusId) : undefined;
		if (!focus) return;
		const neighbours = view.edges.flatMap((e) =>
			e.source === focusId
				? [positions.get(e.target)]
				: e.target === focusId
					? [positions.get(e.source)]
					: [],
		);
		pz.animateTo(
			focusTransform(
				focus,
				neighbours.filter((p) => p !== undefined),
				stage,
			),
		);
	}, [step]);

	const mine = new Set(view.nodes.filter((n) => n.mine).map((n) => n.id));
	// Nobody else on the map: the focus step goes straight to the last pill.
	const onlyMine = view.scope === "own" || mine.size === view.nodes.length;
	// Switch views without unmounting the pan/zoom surface. When the user
	// chose a card, wait for the viewport to be visible before centring it.
	useLayoutEffect(() => {
		if (byCategory || !target.current) return;
		const point = positions.get(target.current);
		target.current = null;
		const stage = stageRef.current;
		if (!point || !stage) return;
		stage.focus({ preventScroll: true });
		pz.animateTo(
			centreAt(point, TAP_K, { h: stage.clientHeight, w: stage.clientWidth }),
		);
	}, [positions, pz, byCategory]);

	return (
		<Page>
			<Stack gap={6} className="px-4 py-2">
				<Button.Group className="mx-auto w-full max-w-sm">
					<Button
						size="sm"
						h={44}
						className="flex-1"
						px="xs"
						variant={byCategory ? "default" : "filled"}
						aria-pressed={!byCategory}
						onClick={() => setMode("map")}
						leftSection={<MapTrifoldIcon size={18} />}
						{...testId("portal-map-view")}
					>
						<Trans>Map</Trans>
					</Button>
					<Button
						size="sm"
						h={44}
						className="flex-1"
						px="xs"
						variant={byCategory ? "filled" : "default"}
						aria-pressed={byCategory}
						onClick={() => {
							pz.stop();
							setMode("categories");
						}}
						leftSection={<SquaresFourIcon size={18} />}
						{...testId("portal-category-view")}
					>
						<Trans>Categories</Trans>
					</Button>
				</Button.Group>
				<Text
					size="sm"
					className={classes.hint}
					aria-live="polite"
					{...testId("portal-map-copy")}
				>
					{byCategory ? (
						<Trans>Choose a card to find it on the map.</Trans>
					) : step === "overview" ? (
						<>
							<OverviewCopy view={view} own={own} />{" "}
							<Trans>
								Tap a point to read it. Drag to move or pinch to zoom.
							</Trans>
						</>
					) : step === "focus" ? (
						<Trans>
							Tap a point to read it. Drag to move or pinch to zoom.
						</Trans>
					) : (
						<Trans>These are the contributions shared so far.</Trans>
					)}
				</Text>
				{view.capped && (
					<Text size="sm" c="dimmed">
						<Trans>Showing the 300 newest Popcorns.</Trans>
					</Text>
				)}
			</Stack>
			<div className="relative min-h-0 flex-1">
				{mode !== "initial" && (
					<div
						className={
							byCategory ? "absolute inset-0" : "invisible absolute inset-0"
						}
						aria-hidden={!byCategory}
					>
						<Categories
							nodes={view.nodes}
							own={own}
							formatDate={formatDate}
							onSelect={(id) => {
								target.current = id;
								autoFit.current = false;
								setMode("map");
							}}
						/>
					</div>
				)}
				<div
					className={`absolute inset-0 flex flex-col ${byCategory ? "invisible" : ""}`}
					aria-hidden={byCategory}
				>
					<section
						ref={stageRef}
						className={classes.stage}
						data-gestures={byCategory ? "off" : "on"}
						tabIndex={byCategory ? -1 : 0}
						aria-label={t`Popcorn map`}
						{...testId("portal-map-stage")}
					>
						<div
							ref={worldRef}
							className={classes.world}
							data-step={step}
							aria-hidden
							{...testId("portal-map-world")}
						>
							<svg className={classes.edges} role="presentation">
								{view.edges.map((e) => {
									const a = positions.get(e.source);
									const b = positions.get(e.target);
									if (!a || !b) return null;
									return (
										<line
											key={`${e.source}-${e.target}`}
											className={classes.edge}
											data-mine={
												mine.has(e.source) || mine.has(e.target) || undefined
											}
											x1={a.x}
											y1={a.y}
											x2={b.x}
											y2={b.y}
										/>
									);
								})}
							</svg>
							{view.nodes.map((node) => {
								const p = positions.get(node.id);
								if (!p) return null;
								const KindIcon = popcornIcon(node.kind);
								const date = node.date ? formatDate(node.date) : null;
								return (
									<div
										key={node.id}
										className={classes.node}
										data-node={node.id}
										data-mine={node.mine || undefined}
										style={{ left: p.x, top: p.y }}
									>
										<div className={classes.content}>
											<span className={classes.chip}>
												<KindIcon size={16} weight="light" />
											</span>
											<div className={classes.card}>
												<span className={classes.kind}>
													<KindIcon size={16} weight="light" />
													<Text component="span" size="sm" c="dimmed">
														{kindLabel(node.kind)}
													</Text>
												</span>
												<Text size="sm" className={classes.phrase}>
													{node.phrase}
												</Text>
												<div className={classes.detail}>
													{node.quote && (
														<Text
															size="xs"
															c="dimmed"
															className={classes.quote}
														>
															“{node.quote}”
														</Text>
													)}
													{date && (
														<Text size="xs" c="dimmed">
															{date}
														</Text>
													)}
												</div>
											</div>
										</div>
									</div>
								);
							})}
						</div>
					</section>
					<div className={classes.controls}>
						<ActionIcon
							variant="default"
							size={44}
							aria-label={t`Zoom in`}
							onClick={() => pz.zoomBy(1.5)}
							{...testId("portal-map-zoom-in")}
						>
							<MagnifyingGlassPlusIcon size={20} weight="light" />
						</ActionIcon>
						<ActionIcon
							variant="default"
							size={44}
							aria-label={t`Zoom out`}
							onClick={() => pz.zoomBy(1 / 1.5)}
							{...testId("portal-map-zoom-out")}
						>
							<MagnifyingGlassMinusIcon size={20} weight="light" />
						</ActionIcon>
						<Button
							size="sm"
							h={44}
							px="sm"
							variant="default"
							leftSection={<CornersOutIcon size={19} weight="light" />}
							onClick={() => {
								autoFit.current = true;
								pz.animateTo(fit);
							}}
							{...testId("portal-map-fit")}
						>
							<Trans>Recenter</Trans>
						</Button>
					</div>
					<ul className="sr-only">
						{view.nodes.map((node) => (
							<li key={node.id}>
								{kindLabel(node.kind)}: {node.phrase}
								{node.mine ? `, ${own ? t`yours` : t`This receipt`}` : ""}
							</li>
						))}
					</ul>
				</div>
			</div>
			<Bar>
				<BackToReceipt onClick={nav.receipt} />
				{byCategory ? (
					<FinishPill projectId={projectId} token={token} own={own} />
				) : step === "overview" ? (
					<Button
						variant="filled"
						px={24}
						size="md"
						rightSection={<ArrowRightIcon size={16} weight="light" />}
						{...WRAP}
						onClick={() => setStep("focus")}
						{...testId("portal-map-next")}
					>
						{!view.focus ? (
							<Trans>Zoom in</Trans>
						) : own ? (
							<Trans>Find my points</Trans>
						) : (
							<Trans>Find this receipt</Trans>
						)}
					</Button>
				) : step === "focus" && !onlyMine ? (
					<Button
						variant="filled"
						px={24}
						size="md"
						rightSection={<ArrowRightIcon size={16} weight="light" />}
						{...WRAP}
						onClick={() => setStep("everyone")}
						{...testId("portal-map-see-everyone")}
					>
						<Trans>See everyone</Trans>
					</Button>
				) : (
					<FinishPill projectId={projectId} token={token} own={own} />
				)}
			</Bar>
		</Page>
	);
};
