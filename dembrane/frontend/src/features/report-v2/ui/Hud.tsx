import { t } from "@lingui/core/macro";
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
	const pctRef = useRef<HTMLSpanElement | null>(null);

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
		<div aria-label={t`Map controls`} className={classes.group} role="toolbar">
			<span
				className={classes.readout}
				data-testid="report-v2-zoom-pct"
				ref={pctRef}
			/>
			<button
				className={classes.btn}
				data-testid="report-v2-fit-map"
				onClick={onFit}
				type="button"
			>
				{t`Fit map`}
			</button>
			<button
				aria-label={t`Zoom out`}
				className={classes.btn}
				data-testid="report-v2-zoom-out"
				onClick={onZoomOut}
				type="button"
			>
				<MinusIcon size={16} />
			</button>
			<button
				aria-label={t`Zoom in`}
				className={classes.btn}
				data-testid="report-v2-zoom-in"
				onClick={onZoomIn}
				type="button"
			>
				<PlusIcon size={16} />
			</button>
		</div>
	);
}
