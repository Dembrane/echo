import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Group,
	Loader,
	SimpleGrid,
	Stack,
	Text,
	UnstyledButton,
} from "@mantine/core";
import {
	ArrowRightIcon,
	ArrowUpRightIcon,
	CaretDownIcon,
	CaretUpIcon,
} from "@phosphor-icons/react";
import { lazy, Suspense, useId, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import classes from "./AskMapActions.module.css";
import { usePilotAccess } from "./api";
import { usePilotCatalog } from "./i18n";
import { pilotHref } from "./PilotInvitation";

const SessionSuggestion = lazy(() => import("./SessionSuggestion"));

type AskActionsProps = {
	projectId: string;
	workspaceId: string;
	preserveDraft: boolean;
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
}: AskActionsProps) {
	const [open, setOpen] = useState(false);
	const helpId = useId();
	if (!usePilotCatalog()) return null;
	const map = pilotHref(projectId, workspaceId);
	const Arrow = preserveDraft ? ArrowUpRightIcon : ArrowRightIcon;
	const Caret = open ? CaretUpIcon : CaretDownIcon;
	return (
		<Stack gap="sm">
			<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
				<UnstyledButton
					component={I18nLink}
					to={preserveDraft ? `${map}?from=ask` : map}
					state={{ mapFrom: "ask" }}
					target={preserveDraft ? "_blank" : undefined}
					rel={preserveDraft ? "noopener noreferrer" : undefined}
					aria-label={
						preserveDraft
							? t`Tell a story (opens in a new tab to keep your draft)`
							: t`Tell a story`
					}
					className={`app-do app-choice ${classes.action}`}
				>
					<Group
						component="span"
						wrap="nowrap"
						align="start"
						justify="space-between"
					>
						<Text component="span" size="lg">
							<Trans>Tell a story</Trans>
						</Text>
						<Arrow size={20} aria-hidden />
					</Group>
					<Text component="span" size="sm">
						<Trans>Choose points on the Map and rehearse in private.</Trans>
					</Text>
					<Example story />
				</UnstyledButton>
				<UnstyledButton
					type="button"
					aria-label={t`Help me with my session`}
					aria-expanded={open}
					aria-controls={open ? helpId : undefined}
					data-selected={open || undefined}
					className={`app-do app-choice ${classes.action}`}
					onClick={() => setOpen((previous) => !previous)}
				>
					<Group
						component="span"
						wrap="nowrap"
						align="start"
						justify="space-between"
					>
						<Text component="span" size="lg">
							<Trans>Help me with my session</Trans>
						</Text>
						<Caret size={20} aria-hidden />
					</Group>
					<Text component="span" size="sm">
						<Trans>
							Get one private suggestion from your guide or Monitor.
						</Trans>
					</Text>
					<Example />
				</UnstyledButton>
			</SimpleGrid>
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

// All examples are fictional. The same text stays visible with reduced motion.
function Example({ story = false }: { story?: boolean }) {
	return (
		<span className={classes.example}>
			<svg
				viewBox="0 0 64 36"
				width="64"
				height="36"
				fill="none"
				stroke="currentColor"
				aria-hidden="true"
			>
				{story ? (
					<>
						<path
							className={classes.trail}
							d="M6 28L22 12L40 23L58 5"
							pathLength="1"
						/>
						<circle cx="6" cy="28" r="3" />
						<circle cx="22" cy="12" r="3" />
						<circle cx="40" cy="23" r="3" />
						<circle cx="58" cy="5" r="3" fill="currentColor" />
					</>
				) : (
					<>
						<circle cx="12" cy="18" r="3" fill="currentColor" />
						<circle cx="22" cy="5" r="3" />
						<circle cx="40" cy="5" r="3" />
						<circle cx="50" cy="18" r="3" />
						<circle cx="40" cy="31" r="3" />
						<circle cx="22" cy="31" r="3" />
						<circle
							cx="50"
							cy="18"
							r="8"
							fill="none"
							className={classes.turn}
						/>
					</>
				)}
			</svg>
			<span>
				<Text component="span" display="block" size="xs" c="dimmed">
					<Trans>Example</Trans>
				</Text>
				<Text component="span" size="sm">
					{story ? (
						<Trans>A bench in the shade, with room for a wheelchair</Trans>
					) : (
						<Trans>Who hasn’t had a chance to speak yet?</Trans>
					)}
				</Text>
			</span>
		</span>
	);
}
