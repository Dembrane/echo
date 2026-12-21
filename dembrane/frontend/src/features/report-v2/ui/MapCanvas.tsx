import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import {
	ArrowsSplitIcon,
	BinocularsIcon,
	ChatCircleIcon,
	CheckSquareIcon,
	FlagIcon,
	HandPalmIcon,
	HandshakeIcon,
	type Icon,
	LightbulbIcon,
	PopcornIcon,
	QuestionIcon,
	SignpostIcon,
	UsersThreeIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef } from "react";
import { RECEIPT_KINDS, type ReceiptKind } from "../contract/contract.gen";
import { createMapEngine } from "../engine/MapEngine";
import { useReportV2Catalog } from "../i18n";
import { useLayouts } from "../layout/useLayouts";
import type { EngineLabels, MapCanvasProps, MapIndex } from "../types";
import { groupLabel, notVerifiedLabel, timeBinLabel } from "./labels";
import classes from "./MapCanvas.module.css";

/** Matches the portal's KIND_ICON mapping without importing from src/portal. */
const REPORT_KIND_ICON: Record<ReceiptKind, Icon> = {
	decision: HandshakeIcon,
	distinction: ArrowsSplitIcon,
	idea: LightbulbIcon,
	need: FlagIcon,
	objection: HandPalmIcon,
	observation: BinocularsIcon,
	practice: SignpostIcon,
	question: QuestionIcon,
	todo: CheckSquareIcon,
};

function kindLabel(kind: ReceiptKind): string {
	switch (kind) {
		case "need":
			return t`Need`;
		case "observation":
			return t`Observation`;
		case "distinction":
			return t`Distinction`;
		case "practice":
			return t`Practice`;
		case "idea":
			return t`Idea`;
		case "objection":
			return t`Objection`;
		case "question":
			return t`Question`;
		case "decision":
			return t`Decision`;
		case "todo":
			return t`To do`;
		default:
			return t`Popcorn`;
	}
}

export function MapIcons() {
	return (
		<>
			{RECEIPT_KINDS.map((kind) => {
				const IconComponent = REPORT_KIND_ICON[kind];
				return (
					<span key={kind} data-kind={kind}>
						<IconComponent size={20} weight="light" />
					</span>
				);
			})}
			<span data-sprite="popcorn">
				<PopcornIcon size={20} weight="light" />
			</span>
			<span data-sprite="conversation">
				<ChatCircleIcon size={20} weight="light" />
			</span>
			<span data-sprite="people">
				<UsersThreeIcon size={20} weight="light" />
			</span>
		</>
	);
}

export function useMapLabels(
	index: MapIndex,
	pointLabels?: MapCanvasProps["pointLabels"],
) {
	useReportV2Catalog();
	const { i18n } = useLingui();
	return useMemo<EngineLabels>(() => {
		const locale = i18n.locale || "en";
		return {
			counts: (popcorns: number, conversations: number) => {
				const popText = popcorns === 1 ? t`1 Popcorn` : t`${popcorns} Popcorns`;
				const convText =
					conversations === 1
						? t`1 conversation`
						: t`${conversations} conversations`;
				return `${popText} · ${convText}`;
			},
			group: groupLabel,
			kind: (kind: ReceiptKind) => kindLabel(kind),
			notVerified: notVerifiedLabel(),
			theme: (id: string) => index.themes.get(id)?.title ?? id,
			timeBin: (key: string) => timeBinLabel(key, locale),
			untitledConversation: (code: string) => t`Conversation ${code}`,
			...pointLabels,
		};
	}, [i18n.locale, index.themes, pointLabels]);
}

/**
 * Mounts one CanvasMapEngine, forwards view/camera/animate changes, relays select and
 * camera events, and hosts the hidden Phosphor kind icons rasterised into sprites.
 */
export function MapCanvas({
	projector = false,
	pointLabels,
	index,
	view,
	camera,
	animate = true,
	onSelect,
	onCamera,
	onMove,
	engineRef,
	label,
}: MapCanvasProps) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const iconHostRef = useRef<HTMLDivElement | null>(null);

	const onSelectRef = useRef(onSelect);
	onSelectRef.current = onSelect;
	const onMoveRef = useRef(onMove);
	onMoveRef.current = onMove;
	const onCameraRef = useRef(onCamera);
	onCameraRef.current = onCamera;
	const engineRefProp = useRef(engineRef);
	engineRefProp.current = engineRef;

	const { ready, pending } = useLayouts(index);

	const labels = useMapLabels(index, pointLabels);

	// A projector uses a different drawing scale and has no pointer controls.
	const engine = useMemo(
		() => createMapEngine(() => onMoveRef.current?.(), projector),
		[projector],
	);
	useEffect(() => {
		const canvas = canvasRef.current;
		const iconHost = iconHostRef.current;
		if (!canvas || !iconHost) return;

		engine.mount(canvas, iconHost);

		const unsubSelect = engine.on("select", (id) => {
			onSelectRef.current(id);
		});
		const unsubCamera = engine.on("camera", (state) => {
			onCameraRef.current?.(state);
		});

		engineRefProp.current?.(engine);

		return () => {
			unsubSelect();
			unsubCamera();
			engineRefProp.current?.(null);
			engine.destroy();
		};
	}, [engine]);

	// Push data & layouts whenever new layouts arrive or translated labels change.
	useEffect(() => {
		if (ready) engine.setData(ready.index, ready.layouts, labels);
	}, [ready, labels, engine]);

	// Push view state and chapter camera directives, once the layouts of this index are in: a
	// view sent before them would find no layout and drop its camera.
	const laidOut = ready?.index === index;
	useEffect(() => {
		if (laidOut) engine.setView(view, { animate, camera });
	}, [laidOut, view, animate, camera, engine]);

	return (
		<div className={classes.root}>
			<canvas
				ref={canvasRef}
				className={classes.canvas}
				role="img"
				aria-label={label}
				tabIndex={projector ? -1 : 0}
			/>
			{pending ? (
				<output className={classes.arranging}>{t`Arranging the map`}</output>
			) : null}
			<div ref={iconHostRef} className={classes.iconHost} aria-hidden="true">
				<MapIcons />
			</div>
		</div>
	);
}
