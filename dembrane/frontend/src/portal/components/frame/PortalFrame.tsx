import { Box } from "@mantine/core";
import clsx from "clsx";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { CardVisible } from "../../hooks/cardVisibility";
import { LensRail, type LensRailProps } from "./LensRail";

/**
 * The recording screen's frame: Channel, an alert when something is wrong, the Lens rail,
 * the stage, and the Dock. Presentational: props in, no recorder, router or queries, so the
 * recording screen, the host's preview and the e2e harness all mount it.
 */

const DockContext = createContext<HTMLElement | null>(null);

export const PortalFrame = ({
	channel,
	alert,
	lensRail,
	children,
}: {
	channel: ReactNode;
	alert?: ReactNode;
	lensRail?: LensRailProps;
	/** The stage. */
	children?: ReactNode;
}) => {
	const [dock, setDock] = useState<HTMLDivElement | null>(null);
	const [agendaFor, setAgendaFor] = useState<string | null>(null);
	const agendaOpen =
		!!lensRail?.agenda && !lensRail.hidden && agendaFor === lensRail.active;
	useEffect(() => {
		if (!agendaOpen) setAgendaFor(null);
	}, [agendaOpen]);
	return (
		<DockContext.Provider value={dock}>
			<Box
				className="mx-auto flex w-full max-w-2xl flex-col overflow-hidden [--portal-card-inset:10px] [--portal-gutter:max(18px,1.25rem)]"
				style={{ height: "calc(100dvh - var(--portal-notice-height, 0px))" }}
				data-portal-frame
			>
				{channel}
				{alert}
				{lensRail ? (
					<LensRail
						{...lensRail}
						agendaOpen={agendaOpen}
						onSelect={(id) => {
							if (id === "agenda" && lensRail.agenda) {
								setAgendaFor(lensRail.active);
								return;
							}
							setAgendaFor(null);
							if (id !== lensRail.active) lensRail.onSelect(id);
						}}
					>
						<CardVisible.Provider value={!agendaOpen}>
							{children}
						</CardVisible.Provider>
					</LensRail>
				) : (
					<Box className="flex min-h-0 flex-1 flex-col">{children}</Box>
				)}
				{/* A stage that renders no Dock leaves this empty, and empty collapses it. */}
				<Box
					ref={setDock}
					data-portal-dock
					hidden={agendaOpen}
					className="flex-none border-t px-[var(--portal-gutter)] py-2 empty:hidden"
					style={{ borderColor: "var(--app-rule-color)" }}
				/>
			</Box>
		</DockContext.Provider>
	);
};

/** The stage's one row of actions, drawn in the frame's Dock. Outside a frame it renders nothing. */
export const Dock = ({ children }: { children: ReactNode }) => {
	const dock = useContext(DockContext);
	return dock ? createPortal(children, dock) : null;
};

/**
 * The scrolling body of a stage. overscroll-y-contain also stops pull-to-refresh from
 * reloading the page in the middle of a recording.
 */
export const StageScroll = ({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) => (
	<Box
		data-deck-table
		className={clsx(
			"relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain px-[var(--portal-gutter)] py-4",
			className,
		)}
	>
		{children}
	</Box>
);
