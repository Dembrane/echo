import { Box } from "@mantine/core";
import clsx from "clsx";
import { createContext, type ReactNode, useContext, useState } from "react";
import { createPortal } from "react-dom";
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
	return (
		<DockContext.Provider value={dock}>
			<Box
				className="mx-auto flex w-full max-w-2xl flex-col overflow-hidden"
				style={{ height: "calc(100dvh - var(--portal-notice-height, 0px))" }}
				data-portal-frame
			>
				{channel}
				{alert}
				{lensRail ? (
					<LensRail {...lensRail}>{children}</LensRail>
				) : (
					<Box className="flex min-h-0 flex-1 flex-col">{children}</Box>
				)}
				{/* A stage that renders no Dock leaves this empty, and empty collapses it. */}
				<Box
					ref={setDock}
					data-portal-dock
					className="flex-none border-t px-4 py-2 empty:hidden"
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
			"relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain px-4 py-4",
			className,
		)}
	>
		{children}
	</Box>
);
