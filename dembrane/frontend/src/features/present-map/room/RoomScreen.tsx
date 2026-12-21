import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Center, Text, Tooltip } from "@mantine/core";
import { useFullscreen } from "@mantine/hooks";
import { ArrowsInIcon, ArrowsOutIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useReportV2Catalog } from "@/features/report-v2/i18n";
import { usePilotCatalog } from "../i18n";
import { Presentation } from "./Presentation";
import classes from "./Presentation.module.css";
import { useScreenFrame } from "./screenChannel";
import { useRoomRead } from "./useRoomRead";

/** A separate audience entry, outside the project shell and the dashboard's
 * data providers. An unpaired address cannot request a project or a story. */
export function RoomScreen() {
	const { fullscreen, toggle } = useFullscreen();
	const [nonce] = useState(() => window.location.hash.slice(1));
	const { frame, acknowledge, position } = useScreenFrame(nonce);
	const read = useRoomRead(frame, true);
	const pilotReady = usePilotCatalog();
	const reportReady = useReportV2Catalog();
	const ready = pilotReady && reportReady;
	useEffect(() => {
		// Remove the rendezvous key from the address bar. Refreshing this page
		// starts blank and needs a fresh action from the presenter.
		if (nonce)
			window.history.replaceState(
				window.history.state,
				"",
				window.location.pathname,
			);
	}, [nonce]);
	useEffect(() => {
		acknowledge(ready ? read.state : "checking");
	}, [ready, acknowledge, read.state]);
	if (!ready) return null;
	if (read.state !== "ready")
		return (
			<Center component="main" mih="100dvh">
				<Text role="status" c="dimmed" size="sm">
					{read.state === "checking" ? (
						<Trans>Checking this view…</Trans>
					) : (
						<Trans>The screen is clear.</Trans>
					)}
				</Text>
			</Center>
		);
	const label = fullscreen ? t`Exit fullscreen` : t`Full screen`;
	const sizeControl = document.fullscreenEnabled ? (
		<Tooltip label={label} withArrow openDelay={250}>
			<ActionIcon
				variant="subtle"
				size="lg"
				color="gray"
				aria-label={label}
				data-room-display
				onClick={toggle}
			>
				{fullscreen ? (
					<ArrowsInIcon size={20} aria-hidden />
				) : (
					<ArrowsOutIcon size={20} aria-hidden />
				)}
			</ActionIcon>
		</Tooltip>
	) : undefined;
	return (
		<main className={classes.screen}>
			<Presentation
				key={`${frame?.stepId}-${frame?.reportId ?? "room"}`}
				content={read.content}
				receive={position}
				projector={sizeControl}
			/>
		</main>
	);
}
