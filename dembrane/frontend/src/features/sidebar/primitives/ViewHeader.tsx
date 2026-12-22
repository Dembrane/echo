import { ArrowLeft } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { roles } from "@/colors";
import { I18nLink } from "@/components/common/i18nLink";
import { cn } from "@/lib/utils";
import { RAIL_ITEM_CLASS, RailTip, useInRail } from "../shell/rail";

interface ViewHeaderProps {
	to: string;
	title: ReactNode;
}

export const ViewHeader = ({ to, title }: ViewHeaderProps) => {
	if (useInRail()) {
		return (
			<RailTip label={title}>
				<I18nLink
					data-testid="nav-view-header-link"
					to={to}
					className={cn(RAIL_ITEM_CLASS, "hover:bg-[var(--app-quiet)]")}
					style={{ color: roles.text }}
				>
					<ArrowLeft size={16} aria-hidden="true" />
					<span className="sr-only">{title}</span>
				</I18nLink>
			</RailTip>
		);
	}

	return (
		<I18nLink
			data-testid="nav-view-header-link"
			to={to}
			className="group flex h-[36px] items-center gap-2 px-2 text-sm leading-tight transition-colors hover:bg-[var(--app-quiet)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--app-action)]"
			style={{ color: roles.text }}
		>
			<ArrowLeft
				size={16}
				className="shrink-0 transition-transform group-hover:-translate-x-0.5"
				aria-hidden="true"
			/>
			<span className="truncate">{title}</span>
		</I18nLink>
	);
};
