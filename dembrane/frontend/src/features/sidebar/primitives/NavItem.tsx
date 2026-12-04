import { t } from "@lingui/core/macro";
import { CaretRight, type Icon } from "@phosphor-icons/react";
import { motion } from "motion/react";
import type { MouseEventHandler, ReactNode } from "react";
import {
	Link,
	NavLink,
	useMatch,
	useParams,
	useResolvedPath,
} from "react-router";
import { brandColors, roles } from "@/colors";
import { SUPPORTED_LANGUAGES } from "@/config";
import { finishedTitle, runningSummary } from "@/features/processes/copy";
import { Dial } from "@/features/processes/Dial";
import type { Tool, ToolStatus } from "@/features/processes/store";
import { useLanguage } from "@/hooks/useLanguage";
import { cn } from "@/lib/utils";
import { TIMINGS } from "../animations/motion";
import { useSidebarView } from "../hooks/useSidebarView";
import { RAIL_ITEM_CLASS, RailTip, useInRail } from "../shell/rail";

interface NavItemProps {
	to: string;
	label: ReactNode;
	icon?: Icon;
	pushes?: boolean;
	end?: boolean;
	badge?: ReactNode;
	badgeTone?: "muted" | "notification" | "pending";
	active?: boolean;
	/** The row stands for several pages: `active` says one of them is open. */
	area?: boolean;
	muted?: boolean;
	accent?: string;
	/** Render as a non-navigable, greyed-out row (e.g. a planned page). */
	disabled?: boolean;
	/** Indent to align with an icon-bearing row's label, for sub-rows. */
	inset?: boolean;
	/** Work this tool is doing: a dial while it runs, a chit once it's done. */
	process?: { tool: Tool; status?: ToolStatus };
	onClick?: MouseEventHandler<HTMLAnchorElement>;
}

export const BADGE_TONES = {
	danger: {
		backgroundColor: roles.dangerTint,
		color: roles.dangerOnTint,
	},
	muted: {
		backgroundColor: roles.quiet,
		color: roles.muted,
	},
	notification: {
		backgroundColor: roles.actionTint,
		color: roles.action,
	},
	// Pending action (e.g. high-risk training nudge): the warning tint, with
	// graphite text.
	pending: {
		backgroundColor: roles.warningTint,
		color: roles.text,
	},
} as const;

// Rail dots for badges that ask for attention. Counts and labels ("Beta")
// move into the tooltip instead.
const RAIL_DOT_COLORS = {
	notification: roles.action,
	pending: brandColors.yellow[3],
} as const;

function useLocalePath(to: string): string {
	const { language } = useParams<{ language?: string }>();
	const { language: i18nLanguage } = useLanguage();
	const finalLanguage = language ?? i18nLanguage;
	if (
		to.startsWith("./") ||
		to.startsWith("../") ||
		to === "." ||
		to === ".."
	) {
		return to;
	}
	const alreadyPrefixed = SUPPORTED_LANGUAGES.some(
		(lang) => to === `/${lang}` || to.startsWith(`/${lang}/`),
	);
	if (alreadyPrefixed || !finalLanguage) return to;
	return `/${finalLanguage}${to}`;
}

export const NavItem = ({
	to,
	label,
	icon: Icon,
	pushes,
	end,
	badge,
	badgeTone = "muted",
	active: forcedActive,
	area,
	muted,
	accent,
	disabled,
	inset,
	process,
	onClick,
}: NavItemProps) => {
	const localePath = useLocalePath(to);
	const resolved = useResolvedPath(localePath);
	const match = useMatch({ end: end ?? false, path: resolved.pathname });
	// An overlay leaves the pathname alone, so a path-matched row would stay
	// active under it and fight the overlay's row for the shared pill layoutId.
	const { overlay } = useSidebarView();
	const active = forcedActive ?? (match != null && !overlay);
	const inRail = useInRail();
	const status = process?.status;
	const running = !!status?.running;
	const chit = status?.chit;
	// NavLink marks only its own address as the current page, so an area's row does it itself.
	const Row = area ? Link : NavLink;
	const rowProps = area
		? { "aria-current": active ? ("page" as const) : undefined }
		: { end };

	if (inRail) {
		// The rail is icons only; a row without one (an inset sub-row) stays in
		// the full sidebar.
		if (!Icon) return null;
		const name =
			process && status && running ? (
				<>
					{label}: {runningSummary(process.tool, status)}
				</>
			) : process && chit ? (
				<>
					{finishedTitle(process.tool, chit.failed)}
					{chit.message ? `: ${chit.message}` : null}
				</>
			) : (
				<>
					{label}
					{badge != null ? <> {badge}</> : null}
				</>
			);
		const dotColor = chit
			? chit.failed
				? roles.danger
				: roles.action
			: badge != null && badgeTone !== "muted"
				? RAIL_DOT_COLORS[badgeTone]
				: null;
		// The rail has no room for tags: the dial takes the corner they use.
		const dot = running ? (
			<span
				className="absolute right-0.5 top-0.5 flex rounded-full p-px"
				style={{ backgroundColor: "var(--app-background)" }}
			>
				<Dial size={14} done={status.done} total={status.total} />
			</span>
		) : dotColor ? (
			<span
				data-testid={chit ? "rail-process-chit" : "rail-badge-dot"}
				aria-hidden="true"
				className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--app-background)]"
				style={{ backgroundColor: dotColor }}
			/>
		) : null;

		if (disabled) {
			return (
				<RailTip label={name}>
					<div
						className={cn(
							RAIL_ITEM_CLASS,
							"app-muted cursor-not-allowed opacity-60",
						)}
						style={{ color: "var(--mantine-color-dimmed)" }}
						aria-disabled="true"
					>
						<Icon size={20} aria-hidden="true" />
						<span className="sr-only">{name}</span>
					</div>
				</RailTip>
			);
		}

		return (
			<RailTip label={name} forceOpen={status?.popout}>
				<Row
					to={localePath}
					{...rowProps}
					onClick={onClick}
					className={cn(
						RAIL_ITEM_CLASS,
						!active && "hover:bg-[var(--app-quiet)]",
						!active && muted && "app-muted",
					)}
					style={{
						color: active
							? (accent ?? roles.action)
							: muted
								? "var(--mantine-color-dimmed)"
								: (accent ?? roles.text),
					}}
				>
					{active && (
						<motion.span
							layoutId="sidebar-active-pill"
							transition={TIMINGS.activePill}
							className="absolute inset-0"
							style={{ backgroundColor: roles.actionTint }}
						/>
					)}
					<Icon size={20} className="relative" aria-hidden="true" />
					<span className="sr-only">{name}</span>
					{dot}
				</Row>
			</RailTip>
		);
	}

	if (disabled) {
		return (
			<div
				className="app-muted relative flex h-[30px] cursor-not-allowed items-center gap-2 px-2 text-sm leading-tight opacity-60"
				style={{ color: "var(--mantine-color-dimmed)" }}
				aria-disabled="true"
			>
				<span className="relative flex flex-1 items-center gap-2 truncate">
					{Icon ? <Icon size={16} /> : null}
					<span className="truncate">{label}</span>
				</span>
				{badge != null && (
					<span
						className="relative shrink-0 px-1 py-0.5 text-xs leading-none"
						style={BADGE_TONES[badgeTone]}
					>
						{badge}
					</span>
				)}
			</div>
		);
	}

	return (
		<Row
			to={localePath}
			{...rowProps}
			onClick={onClick}
			className={cn(
				"relative flex h-[30px] items-center gap-2 text-sm leading-tight transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--app-action)]",
				inset ? "pr-2 pl-8" : "px-2",
				!active && muted && "app-muted",
			)}
			style={{
				color: active
					? (accent ?? roles.action)
					: muted
						? "var(--mantine-color-dimmed)"
						: (accent ?? roles.text),
			}}
		>
			{active && (
				<motion.span
					layoutId="sidebar-active-pill"
					transition={TIMINGS.activePill}
					className="absolute inset-0"
					style={{ backgroundColor: roles.actionTint }}
				/>
			)}
			<span className="relative flex flex-1 items-center gap-2 truncate">
				{Icon ? <Icon size={16} /> : null}
				<span className="truncate">{label}</span>
			</span>
			{/* The tool's work sits with its tags: the dial, then its count in
			    place of the badge. */}
			{running ? (
				<Dial
					size={16}
					done={status.done}
					total={status.total}
					className="relative"
				/>
			) : null}
			{running && status.total ? (
				<span
					className="app-muted relative shrink-0 text-xs leading-none"
					style={{ color: "var(--mantine-color-dimmed)" }}
				>
					{t`${status.done ?? 0} of ${status.total}`}
				</span>
			) : !running && chit ? (
				<span
					data-testid="nav-process-chit"
					className="relative shrink-0 px-1 py-0.5 text-xs leading-none"
					style={BADGE_TONES[chit.failed ? "danger" : "notification"]}
				>
					{chit.failed ? t`Failed` : t`Ready`}
				</span>
			) : (
				/* != null, not truthiness: badge={0} would render a bare "0" */
				badge != null && (
					<span
						className="relative shrink-0 px-1 py-0.5 text-xs leading-none"
						style={BADGE_TONES[badgeTone]}
					>
						{badge}
					</span>
				)
			)}
			{pushes && (
				<CaretRight
					size={16}
					className="relative shrink-0"
					style={{ color: "var(--mantine-color-dimmed)" }}
					aria-hidden="true"
				/>
			)}
		</Row>
	);
};
