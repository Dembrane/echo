import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { type ReactNode, useMemo } from "react";
import { ReportV2 } from "@/features/report-v2/ui/ReportV2";
import type { StartingTurn } from "../presentation/Popcorn";
import { ReportReader } from "../presentation/ReportReader";
import { viewIdOf } from "../viewer/model";
import { roomArtifact } from "./artifact";
import classes from "./Presentation.module.css";
import type { RoomContent, RoomPosition } from "./roomFrame";

interface Props {
	projector?: ReactNode;
	content: RoomContent;
	turn?: StartingTurn;
	receive?: RoomPosition | null;
	broadcast?: (position: RoomPosition) => void;
}

export function Presentation(props: Props) {
	const waiting =
		props.content.snapshot.awaiting === "first" &&
		props.content.snapshot.points.length === 0;
	if (waiting)
		return (
			<div className={classes.opening}>
				{props.projector && (
					<div className={classes.sizeControl}>{props.projector}</div>
				)}
				<output data-testid="room-opening">
					<Trans>Waiting for the first contribution.</Trans>
				</output>
			</div>
		);
	return (
		<Reading
			key={props.content.snapshot.points.length ? "points" : "conversations"}
			{...props}
		/>
	);
}

function Reading(props: Props) {
	const { i18n } = useLingui();
	const { content } = props;
	const artifact = useMemo(
		() => roomArtifact(content, i18n.locale),
		[content, i18n.locale],
	);
	const target = content.view.selectedId;
	const initialCode = target
		? [...artifact.popcorns, ...artifact.conversations].find(
				(n) => n.id === target,
			)?.code
		: undefined;
	return (
		<ReportV2
			artifact={artifact}
			reportKey="room"
			initialViewId={content.report ? undefined : viewIdOf(content.view)}
			initialEntityMode={
				content.report
					? undefined
					: content.view.entity === "points"
						? "popcorns"
						: "conversations"
			}
			initialNodeCode={initialCode}
			reader={{
				mode: "room",
				render: (surface) => <ReportReader surface={surface} {...props} />,
			}}
		/>
	);
}
