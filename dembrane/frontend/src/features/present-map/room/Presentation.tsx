import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { type ReactNode, useEffect, useMemo, useState } from "react";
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
	// A replay opens directly on the words. Count in only when the screen
	// was waiting and has now received a projectable first contribution.
	const [count, setCount] = useState(waiting ? 3 : 0);
	useEffect(() => {
		if (!count || waiting) return;
		const timer = window.setTimeout(() => setCount(count - 1), 1000);
		return () => window.clearTimeout(timer);
	}, [waiting, count]);
	if (waiting || count)
		return (
			<div className={classes.opening}>
				{props.projector && (
					<div className={classes.sizeControl}>{props.projector}</div>
				)}
				<output data-testid="room-opening">
					{waiting ? (
						<Trans>Waiting for the first key point.</Trans>
					) : (
						<span>{count}</span>
					)}
				</output>
			</div>
		);
	return <Reading {...props} />;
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
