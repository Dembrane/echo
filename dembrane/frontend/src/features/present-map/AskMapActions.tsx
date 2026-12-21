import { t } from "@lingui/core/macro";
import { Button, Loader, Stack, Text, UnstyledButton } from "@mantine/core";
import {
	ArrowRightIcon,
	ArrowUpRightIcon,
	BooksIcon,
	CaretDownIcon,
	CaretUpIcon,
} from "@phosphor-icons/react";
import { lazy, Suspense, useId, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { useProjectAsk } from "@/features/ask/ProjectAsk";
import { ENABLE_REPORT_V2 } from "@/features/report-v2/flag";
import classes from "./AskMapActions.module.css";
import { usePilotAccess } from "./api";
import { usePilotCatalog } from "./i18n";
import { pilotHref } from "./PilotInvitation";
import { projectHref } from "./paths";
import { type Starter, StarterPreview } from "./StarterPreview";

const SessionSuggestion = lazy(() => import("./SessionSuggestion"));
type AskActionsProps = {
	projectId: string;
	workspaceId: string;
	preserveDraft: boolean;
	docked?: boolean;
	onDraft?: (text: string) => void;
};

export function AskMapActions(props: AskActionsProps) {
	const access = usePilotAccess(props.projectId);
	if (access.isError || access.data?.enabled !== true) return null;
	return <Actions key={props.projectId} {...props} />;
}

function Actions({
	projectId,
	workspaceId,
	preserveDraft,
	onDraft,
	docked,
}: AskActionsProps) {
	const [open, setOpen] = useState(false);
	const helpId = useId();
	const ask = useProjectAsk();
	if (!usePilotCatalog()) return null;
	const map = pilotHref(projectId, workspaceId);
	const newTab = preserveDraft && !docked;
	const paths: readonly (readonly [Starter, string, string, string])[] = [
		[
			"story",
			t`Tell a story`,
			t`Choose points on the Map and rehearse in private.`,
			"panel=story",
		],
		[
			"popcorn",
			t`Popcorn`,
			t`Play contributions from across the room.`,
			"view=popcorn",
		],
		[
			"stakeholders",
			t`Stakeholder heatmap`,
			t`See who is connected and read the passages behind each link.`,
			"view=stakeholders",
		],
		ENABLE_REPORT_V2
			? [
					"report",
					t`Report map`,
					t`Read a report or make a new one from the conversations.`,
					"",
				]
			: [
					"library",
					t`Story library`,
					t`Reopen a saved story or revisit an earlier version.`,
					"panel=library",
				],
	];
	const card = `app-do app-choice ${classes.action}`;
	const content = (kind: Starter, name: string, copy: string) => {
		const Arrow =
			kind === "help"
				? open
					? CaretUpIcon
					: CaretDownIcon
				: newTab
					? ArrowUpRightIcon
					: ArrowRightIcon;
		return (
			<>
				<Text component="span" className={classes.name} size="lg">
					{name}
				</Text>
				<Arrow size={19} aria-hidden className={classes.arrow} />
				<Text component="span" className={classes.copy} size="sm">
					{copy}
				</Text>
				<StarterPreview kind={kind} />
			</>
		);
	};
	return (
		<Stack gap="sm" className={classes.collection}>
			<div className={classes.grid}>
				{paths.map(([kind, name, copy, query]) => (
					<UnstyledButton
						key={kind}
						component={I18nLink}
						to={
							kind === "report"
								? `${projectHref(projectId, workspaceId)}/report/map`
								: `${map}?${newTab ? "from=ask&" : ""}${query}`
						}
						state={{ mapFrom: "ask" }}
						target={newTab ? "_blank" : undefined}
						rel={newTab ? "noopener noreferrer" : undefined}
						onClick={(event) => {
							if (
								docked &&
								!event.metaKey &&
								!event.ctrlKey &&
								window.matchMedia("(max-width: 760px)").matches
							)
								ask.close();
						}}
						aria-label={
							newTab ? t`${name} (opens in a new tab to keep your draft)` : name
						}
						className={card}
					>
						{content(kind, name, copy)}
					</UnstyledButton>
				))}
				{onDraft && !preserveDraft && (
					<UnstyledButton
						type="button"
						className={card}
						onClick={() =>
							onDraft(
								t`What would help the group right now? Use the recorded conversations to suggest one concrete next step. Show where people agree, what is still in tension, and one view we risk missing. Cite the conversations.`,
							)
						}
					>
						{content(
							"feedback",
							t`Quick group feedback`,
							t`Prepare a question about what the group could do next.`,
						)}
					</UnstyledButton>
				)}
				<UnstyledButton
					type="button"
					aria-label={t`Help me with my session`}
					aria-expanded={open}
					aria-controls={open ? helpId : undefined}
					data-selected={open || undefined}
					className={card}
					onClick={() => setOpen(!open)}
				>
					{content(
						"help",
						t`Help me with my session`,
						t`Get one private suggestion from your guide or Monitor.`,
					)}
				</UnstyledButton>
			</div>
			{ENABLE_REPORT_V2 && (
				<Button
					component={I18nLink}
					leftSection={<BooksIcon size={18} aria-hidden />}
					className={classes.library}
					variant="subtle"
					color="gray"
					size="sm"
					to={`${map}?${newTab ? "from=ask&" : ""}panel=library`}
					state={{ mapFrom: "ask" }}
					target={newTab ? "_blank" : undefined}
					rel={newTab ? "noopener noreferrer" : undefined}
					onClick={(event) => {
						if (
							docked &&
							!event.metaKey &&
							!event.ctrlKey &&
							window.matchMedia("(max-width: 760px)").matches
						)
							ask.close();
					}}
				>{t`Story library`}</Button>
			)}
			{open && (
				<div id={helpId} aria-live="polite">
					<Suspense fallback={<Loader size="sm" />}>
						<SessionSuggestion
							projectId={projectId}
							workspaceId={workspaceId}
							preserveDraft={preserveDraft}
							onDraft={onDraft}
						/>
					</Suspense>
				</div>
			)}
		</Stack>
	);
}
