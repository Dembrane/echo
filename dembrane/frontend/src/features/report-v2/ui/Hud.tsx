import { t } from "@lingui/core/macro";
import { Button } from "@mantine/core";
import { MinusIcon, PlusIcon } from "@phosphor-icons/react";
import { type RefObject, useEffect, useRef } from "react";
import { useReportV2Catalog } from "../i18n";
import classes from "./StageBar.module.css";

/** The latest camera zoom and the Hud's writer for it, shared without React state. */
export interface ZoomFeed {
	k: number;
	write: ((k: number) => void) | null;
}

export interface HudProps {
	zoomFeed: RefObject<ZoomFeed>;
	onFit: () => void;
	onZoomIn: () => void;
	onZoomOut: () => void;
}

const zoomText = (k: number) => `${Math.max(1, Math.round(k * 100))}%`;

/** The zoom readout is written to the DOM directly, so camera motion never re-renders React. */
export function Hud({ zoomFeed, onFit, onZoomIn, onZoomOut }: HudProps) {
	useReportV2Catalog();
	const pctRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		const feed = zoomFeed.current;
		let shown = "";
		feed.write = (k) => {
			const text = zoomText(k);
			if (text === shown || !pctRef.current) return;
			shown = text;
			pctRef.current.textContent = text;
		};
		feed.write(feed.k);
		return () => {
			feed.write = null;
		};
	}, [zoomFeed]);

	return (
		<Button.Group aria-label={t`Map controls`} className="shrink-0">
			<Button.GroupSection
				size="xs"
				px="sm"
				variant="default"
				color="gray"
				className={classes.readout}
				data-testid="report-v2-zoom-pct"
				ref={pctRef}
			/>
			<Button
				size="xs"
				color="gray"
				px="sm"
				data-testid="report-v2-fit-map"
				onClick={onFit}
				type="button"
			>
				{t`Fit map`}
			</Button>
			<Button
				size="xs"
				color="gray"
				px="sm"
				aria-label={t`Zoom out`}
				data-testid="report-v2-zoom-out"
				onClick={onZoomOut}
				type="button"
			>
				<MinusIcon size={16} />
			</Button>
			<Button
				size="xs"
				color="gray"
				px="sm"
				aria-label={t`Zoom in`}
				data-testid="report-v2-zoom-in"
				onClick={onZoomIn}
				type="button"
			>
				<PlusIcon size={16} />
			</Button>
		</Button.Group>
	);
}
