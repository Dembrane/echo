import { Plural, Trans } from "@lingui/react/macro";
import { useWorkspaceDeletionSettings } from "./api";
import { useDeletionCatalog } from "./i18n";

type Kind = "conversation" | "project" | "workspace";

/**
 * What a delete dialog says happens next. The promise of permanent deletion is made only
 * where it is switched on, and no number of days is claimed before it is known.
 */
export const DeletionNotice = ({
	kind,
	workspaceId,
}: {
	kind: Kind;
	workspaceId: string | undefined;
}) => {
	const ready = useDeletionCatalog();
	const { data } = useWorkspaceDeletionSettings(workspaceId);
	const days = data?.grace_days;
	if (!ready) return null;
	return (
		<>
			{kind === "workspace" && (
				<>
					<Trans>Members lose access at once.</Trans>{" "}
				</>
			)}
			{days === undefined ? (
				<Question kind={kind} />
			) : (
				<UndoWindow days={days} kind={kind} />
			)}
			{data?.mode === "execute" && (
				<>
					{" "}
					<ThenWhat days={data.grace_days} kind={kind} />
				</>
			)}
		</>
	);
};

const Question = ({ kind }: { kind: Kind }) =>
	kind === "conversation" ? (
		<Trans>Delete this conversation?</Trans>
	) : kind === "project" ? (
		<Trans>Delete this project?</Trans>
	) : (
		<Trans>Delete this workspace?</Trans>
	);

const UndoWindow = ({ days, kind }: { days: number; kind: Kind }) => {
	if (days === 0) return <Trans>This cannot be undone.</Trans>;
	return kind === "workspace" ? (
		<Plural
			value={days}
			one="An organisation admin can restore it for # day."
			other="An organisation admin can restore it for # days."
		/>
	) : (
		<Plural
			value={days}
			one="A workspace admin can restore it for # day."
			other="A workspace admin can restore it for # days."
		/>
	);
};

const ThenWhat = ({ days, kind }: { days: number; kind: Kind }) => {
	if (kind === "conversation")
		return days === 0 ? (
			<Trans>
				It is permanently deleted within a day, with its recording, transcript,
				and the reports and analysis made from it.
			</Trans>
		) : (
			<Trans>
				After that it is permanently deleted, with its recording, transcript,
				and the reports and analysis made from it.
			</Trans>
		);
	return days === 0 ? (
		<Trans>
			It is permanently deleted within a day, with everything in it.
		</Trans>
	) : (
		<Trans>After that it is permanently deleted, with everything in it.</Trans>
	);
};
