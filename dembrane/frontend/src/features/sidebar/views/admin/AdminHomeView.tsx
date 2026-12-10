import { Trans } from "@lingui/react/macro";
import {
	ArrowLeft,
	Books,
	Buildings,
	EnvelopeSimple,
	FlowArrow,
	type Icon,
	Lifebuoy,
	Lightning,
	Receipt,
	ShieldCheck,
	Stack,
} from "@phosphor-icons/react";
import { motion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { StaffI18n } from "@/features/staff/i18n";
import {
	findStaffNavItemByPath,
	getStaffNavLabel,
	getStaffObjectFolderTitle,
	getStaffSectionTitle,
	getVisibleStaffNavSections,
	groupStaffNavItems,
	type StaffNavItem,
	type StaffNavSection,
	type StaffNavSectionId,
	type StaffObjectFolderId,
	staffSubjectFromMe,
} from "@/features/staff/shell/navConfig";
import { useTriageQueue } from "@/features/staff/triage/api";
import { useV2Me } from "@/hooks/useV2Me";
import { cn } from "@/lib/utils";
import {
	EASE_OUT_CUBIC,
	TIMINGS,
	usePrefersReducedMotion,
	VIEW_SLIDE_PX,
} from "../../animations/motion";
import { BackButton } from "../../primitives/BackButton";
import { NavButton } from "../../primitives/NavButton";
import { NavItem } from "../../primitives/NavItem";
import { RAIL_ITEM_CLASS, RailTip, useInRail } from "../../shell/rail";

type StaffDrillGroupId = Exclude<StaffNavSectionId, "top">;

interface DrillTarget {
	/** Open domain folder inside Objects; null shows the folder list. */
	folder: StaffObjectFolderId | null;
	group: StaffDrillGroupId | null;
}

interface DrillState extends DrillTarget {
	direction: "none" | "pop" | "push";
}

const GROUP_ICONS: Readonly<Record<StaffDrillGroupId, Icon>> = {
	objects: Stack,
	workflows: FlowArrow,
};

const FOLDER_ICONS: Readonly<Record<StaffObjectFolderId, Icon>> = {
	accounts: Buildings,
	automations: Lightning,
	billing: Receipt,
	communications: EnvelopeSimple,
	content: Books,
	support: Lifebuoy,
	trust: ShieldCheck,
};

const ROOT: DrillTarget = { folder: null, group: null };

/** The view that shows the active route: its section, and for an object its folder. */
function resolveDrillFromPathname(pathname: string): DrillTarget {
	const item = findStaffNavItemByPath(pathname);
	if (!item || item.section === "top") return ROOT;
	return { folder: item.group ?? null, group: item.section };
}

const drillDepth = ({ folder, group }: DrillTarget) =>
	group === null ? 0 : folder === null ? 1 : 2;

function isDrillGroupSection(
	section: StaffNavSection,
): section is StaffNavSection & { id: StaffDrillGroupId } {
	return section.id !== "top";
}

interface SubViewBackButtonProps {
	label: ReactNode;
	onClick: () => void;
}

const SubViewBackButton = ({ label, onClick }: SubViewBackButtonProps) => {
	const inRail = useInRail();

	if (inRail) {
		return (
			<RailTip label={label}>
				<button
					type="button"
					onClick={onClick}
					className={cn(
						RAIL_ITEM_CLASS,
						"text-[var(--app-text)] hover:bg-[var(--app-quiet)]",
					)}
				>
					<ArrowLeft size={16} aria-hidden="true" />
					<span className="sr-only">{label}</span>
				</button>
			</RailTip>
		);
	}

	return (
		<div className="sticky top-0 z-10 -mx-1.5 -mt-1.5 bg-[var(--app-background)] px-1.5 pt-1.5">
			<button
				type="button"
				onClick={onClick}
				className="group relative flex h-[30px] w-full items-center gap-2 px-2 text-left text-sm leading-tight text-[var(--app-text)] transition-colors hover:bg-[var(--app-quiet)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
			>
				<ArrowLeft
					size={16}
					className="shrink-0 transition-transform group-hover:-translate-x-0.5"
					aria-hidden="true"
				/>
				<span className="flex-1 truncate">{label}</span>
			</button>
		</div>
	);
};

const SectionItemLink = ({ item }: { item: StaffNavItem }) => (
	<NavItem to={item.to} label={getStaffNavLabel(item.id)} icon={item.icon} />
);

export const AdminHomeView = () => (
	<StaffI18n fallback={null}>
		<AdminNav />
	</StaffI18n>
);

const AdminNav = () => {
	const { pathname } = useLocation();
	const { data: me } = useV2Me();
	const subject = staffSubjectFromMe(me);
	const sections = getVisibleStaffNavSections(subject);
	const { data: triage } = useTriageQueue({ enabled: me?.is_staff === true });
	const openTriage = triage?.counts.all ?? 0;
	const reduced = usePrefersReducedMotion();

	const [drill, setDrill] = useState<DrillState>(() => ({
		...resolveDrillFromPathname(pathname),
		direction: "none",
	}));
	const go = (next: DrillTarget) =>
		setDrill((prev) => ({
			...next,
			direction: drillDepth(next) < drillDepth(prev) ? "pop" : "push",
		}));

	const prevPathnameRef = useRef(pathname);
	useEffect(() => {
		if (prevPathnameRef.current === pathname) return;
		prevPathnameRef.current = pathname;
		const next = resolveDrillFromPathname(pathname);
		setDrill((prev) => {
			if (prev.group === next.group && prev.folder === next.folder) return prev;
			return {
				...next,
				direction: drillDepth(next) < drillDepth(prev) ? "pop" : "push",
			};
		});
	}, [pathname]);

	const topSection = sections.find((section) => section.id === "top");
	const groupSections = sections.filter(isDrillGroupSection);
	const activeSection = drill.group
		? groupSections.find((section) => section.id === drill.group)
		: undefined;

	const slide =
		drill.direction === "push"
			? VIEW_SLIDE_PX
			: drill.direction === "pop"
				? -VIEW_SLIDE_PX
				: 0;

	const motionProps = {
		animate: { opacity: 1, x: 0 },
		className: "flex flex-col gap-0.5 p-1.5",
		initial: reduced || slide === 0 ? false : { opacity: 0, x: slide },
		transition: { duration: TIMINGS.viewSwap, ease: EASE_OUT_CUBIC },
	};

	if (activeSection?.id === "objects") {
		const sectionTitle = getStaffSectionTitle("objects");
		const folders = groupStaffNavItems(activeSection.items);
		const openFolder = folders.find(({ group }) => group === drill.folder);
		if (openFolder) {
			return (
				<motion.nav key={`objects:${openFolder.group}`} {...motionProps}>
					<SubViewBackButton
						label={getStaffObjectFolderTitle(openFolder.group)}
						onClick={() => go({ folder: null, group: "objects" })}
					/>
					{openFolder.items.map((item) => (
						<SectionItemLink key={item.id} item={item} />
					))}
				</motion.nav>
			);
		}
		return (
			<motion.nav key="objects" {...motionProps}>
				<SubViewBackButton label={sectionTitle} onClick={() => go(ROOT)} />
				{folders.map(({ group }) => (
					<NavButton
						key={group}
						label={getStaffObjectFolderTitle(group)}
						icon={FOLDER_ICONS[group]}
						pushes
						onClick={() => go({ folder: group, group: "objects" })}
					/>
				))}
			</motion.nav>
		);
	}

	if (activeSection) {
		const sectionTitle = getStaffSectionTitle(activeSection.id);
		return (
			<motion.nav key={activeSection.id} {...motionProps}>
				<SubViewBackButton label={sectionTitle} onClick={() => go(ROOT)} />
				{activeSection.items.map((item) => (
					<SectionItemLink key={item.id} item={item} />
				))}
			</motion.nav>
		);
	}

	return (
		<motion.nav key="root" {...motionProps}>
			<BackButton to="/" label={<Trans>Staff dashboard</Trans>} center />
			{topSection?.items.map((item) => (
				<NavItem
					key={item.id}
					to={item.to}
					label={getStaffNavLabel(item.id)}
					icon={item.icon}
					{...(item.id === "triage" &&
						openTriage > 0 && {
							badge: openTriage,
							badgeTone: "notification" as const,
						})}
				/>
			))}
			{groupSections.map((section) => {
				const sectionTitle = getStaffSectionTitle(section.id);
				if (!sectionTitle) return null;
				return (
					<NavButton
						key={section.id}
						label={sectionTitle}
						icon={GROUP_ICONS[section.id]}
						pushes
						onClick={() => go({ folder: null, group: section.id })}
					/>
				);
			})}
		</motion.nav>
	);
};
