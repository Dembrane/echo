import { Plural, Trans } from "@lingui/react/macro";
import { Checkbox } from "@mantine/core";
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
			) : data?.mode === "report" ? (
				<Restorable kind={kind} />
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

/**
 * The delete dialog's tick box, off until ticked. It is offered where permanent deletion is
 * switched on, like the promise beside it; the choice is fixed with the delete.
 */
export const DeleteReportsChoice = ({
	many = false,
	workspaceId,
	checked,
	onChange,
}: {
	/** Several conversations at once. */
	many?: boolean;
	workspaceId: string | undefined;
	checked: boolean;
	onChange: (checked: boolean) => void;
}) => {
	const ready = useDeletionCatalog();
	const { data } = useWorkspaceDeletionSettings(workspaceId);
	if (!ready || data?.mode !== "execute") return null;
	return (
		<Checkbox
			label={
				many ? (
					<Trans>Also delete reports that used them</Trans>
				) : (
					<Trans>Also delete reports that used it</Trans>
				)
			}
			checked={checked}
			onChange={(e) => onChange(e.currentTarget.checked)}
		/>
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

/** Where nothing is deleted permanently, what was deleted keeps no time limit. */
const Restorable = ({ kind }: { kind: Kind }) =>
	kind === "workspace" ? (
		<Trans>An organisation admin can restore it.</Trans>
	) : (
		<Trans>A workspace admin can restore it.</Trans>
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
				It is permanently deleted within a day, with its recording and
				transcript. Its quotes are removed from analysis.
			</Trans>
		) : (
			<Trans>
				After that it is permanently deleted, with its recording and transcript.
				Its quotes are removed from analysis.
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
