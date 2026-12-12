import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ArrowLeft, MagnifyingGlass } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { useLocation } from "react-router";
import { StaffI18n } from "@/features/staff/i18n";
import {
	findStaffNavItemByPath,
	getStaffNavLabel,
	type StaffNavItem,
	staffSubjectFromMe,
} from "@/features/staff/shell/navConfig";
import {
	matchesTable,
	staffNavigation,
	tableShortcut,
} from "@/features/staff/shell/workflowTables";
import { useTriageQueue } from "@/features/staff/triage/api";
import { useV2Me } from "@/hooks/useV2Me";
import { cn } from "@/lib/utils";
import { BackButton } from "../../primitives/BackButton";
import { NavButton } from "../../primitives/NavButton";
import { NavItem } from "../../primitives/NavItem";
import { RAIL_ITEM_CLASS, RailTip, useInRail } from "../../shell/rail";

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

export const AdminHomeView = () => (
	<StaffI18n fallback={null}>
		<AdminNav />
	</StaffI18n>
);

type SidebarScreen = "home" | "lookup" | "workflow";

function AdminNav() {
	const { pathname, search } = useLocation();
	const { data: me, isError } = useV2Me();
	const [previousJob, setPreviousJob] = useState<string>();
	const hint = new URLSearchParams(search).get("workflow");
	const nav = staffNavigation(
		staffSubjectFromMe(isError ? null : me),
		findStaffNavItemByPath(pathname)?.id,
		hint ?? previousJob,
	);
	const job = nav.workflow?.id.replace(/^workflow-/, "");
	useEffect(() => {
		setPreviousJob(job);
	}, [job]);
	// Table filters and pagination should not reset the local sidebar screen.
	return <WorkflowMenu key={`${pathname}:${hint}:${job}`} nav={nav} />;
}

function WorkflowMenu({ nav }: { nav: ReturnType<typeof staffNavigation> }) {
	const { top, tables, workflows, workflow, related, tools, active } = nav;
	const [screen, setScreen] = useState<SidebarScreen>(
		workflow ? "workflow" : "home",
	);
	const [returnTo, setReturnTo] = useState<SidebarScreen>("home");
	const [query, setQuery] = useState("");
	const inRail = useInRail();
	const { data: triage } = useTriageQueue({
		enabled: top.some((item) => item.id === "triage"),
	});
	const openTriage = triage?.counts.all ?? 0;
	const label = (name: string) => (
		<span
			className={
				inRail
					? "sr-only"
					: "px-2 pt-3 pb-1 text-xs font-medium text-[var(--app-text-muted)]"
			}
		>
			{name}
		</span>
	);
	const link = (item: StaffNavItem) => (
		<NavItem
			key={item.id}
			icon={item.icon}
			label={getStaffNavLabel(item.id)}
			to={
				workflow && (related.includes(item) || tools.includes(item))
					? tableShortcut(workflow, item)
					: item.to
			}
			onClick={() =>
				setScreen(
					item.section === "workflows" ||
						(workflow && item.section === "objects")
						? "workflow"
						: "home",
				)
			}
			{...(item.id === "triage" &&
				openTriage > 0 && {
					badge: openTriage,
					badgeTone: "notification" as const,
				})}
		/>
	);
	const lookup = tables.length > 0 && (
		<NavButton
			label={t`Find a table`}
			icon={MagnifyingGlass}
			onClick={() => {
				setQuery("");
				setReturnTo(screen);
				setScreen("lookup");
			}}
		/>
	);
	if (screen === "lookup" && tables.length > 0) {
		const matches = tables.filter((table) =>
			matchesTable(table, inRail ? "" : query),
		);
		return (
			<nav aria-label={t`Find a table`} className="flex flex-col gap-0.5 p-1.5">
				<SubViewBackButton
					label={
						returnTo === "workflow" && workflow
							? getStaffNavLabel(workflow.id)
							: t`All workflows`
					}
					onClick={() => setScreen(returnTo)}
				/>
				{!inRail && (
					<input
						type="search"
						aria-label={t`Find a table`}
						placeholder={t`Find a table`}
						className="mx-1 my-1 rounded border border-[var(--app-border)] bg-transparent px-2 py-1 text-sm focus-visible:ring-1 focus-visible:ring-primary"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Escape") setScreen(returnTo);
						}}
					/>
				)}
				{matches.map(link)}
				{matches.length === 0 && (
					<output className="p-2 text-sm">
						<Trans>No matching tables</Trans>
					</output>
				)}
			</nav>
		);
	}
	if (screen === "workflow" && workflow) {
		return (
			<nav
				aria-label={getStaffNavLabel(workflow.id)}
				className="flex flex-col gap-0.5 p-1.5"
			>
				<SubViewBackButton
					label={t`All workflows`}
					onClick={() => setScreen("home")}
				/>
				{link(workflow)}
				{related.length > 0 && label(t`Related tables`)}
				{related.map(link)}
				{tools.length > 0 && label(t`Tools`)}
				{tools.map(link)}
				{lookup}
			</nav>
		);
	}
	return (
		<nav
			aria-label={t`Staff dashboard`}
			className="flex flex-col gap-0.5 p-1.5"
		>
			<BackButton to="/" label={<Trans>Staff dashboard</Trans>} center />
			{top.map(link)}
			{workflows.length > 0 && label(t`Workflows`)}
			{workflows.map(link)}
			{!workflows.length
				? tables.map(link)
				: active?.section === "objects" && !workflow
					? link(active)
					: null}
			{lookup}
		</nav>
	);
}
