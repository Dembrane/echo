import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Loader, Stack, Text, Title } from "@mantine/core";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { createLazyRoute } from "@/components/common/LazyRoute";
import { testId } from "@/lib/testUtils";
import { openLaterScreen } from "@/portal/laterScreens";
import type { LensRailProps } from "./LensRail";
import { portalButtons } from "./portalButtons";

export type AgendaProject = Pick<
	ParticipantProject,
	| "default_conversation_title"
	| "default_conversation_description"
	| "explore_card_positions"
	| "is_ai_available"
	| "is_get_reply_enabled"
	| "is_verify_enabled"
	| "is_project_invite_enabled"
	| "portal_card_plan"
	| "receipt_template"
>;

// Keep the plan parser and step icons out of the first download. The tabs
// and the button back to the recording work even if the steps cannot load.
const AgendaSteps = createLazyRoute<{ project: AgendaProject }>(
	() => openLaterScreen("agenda"),
	() => <Loader size="sm" aria-label={t`Loading…`} />,
	<Text c="dimmed" role="status">
		<Trans id="participant.ai_unavailable">Not available right now</Trans>
	</Text>,
);

function RecordingAgenda({
	project,
	resume,
	verifying,
}: {
	project: AgendaProject;
	resume: () => void;
	verifying: boolean;
}) {
	const title = project.default_conversation_title?.trim();
	return (
		<>
			<Stack
				gap="md"
				className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-[var(--portal-gutter)] py-4 [overflow-wrap:anywhere]"
				{...testId("portal-agenda")}
			>
				<Title order={2}>{title || t`Agenda`}</Title>
				<AgendaSteps project={project} />
			</Stack>
			<div
				className="flex justify-end border-t px-[var(--portal-gutter)] py-2"
				style={{ borderColor: "var(--app-rule-color)" }}
			>
				<Button
					{...portalButtons.navigation}
					variant="filled"
					data-wrap
					onClick={resume}
					rightSection={<ArrowRightIcon size={16} aria-hidden />}
				>
					{verifying ? (
						<Trans>Continue review</Trans>
					) : (
						<Trans>Continue talking</Trans>
					)}
				</Button>
			</div>
		</>
	);
}

export function recordingRail(
	project: AgendaProject | undefined,
	active: "talk" | "verify",
	onSelect: (id: string) => void,
	hidden = false,
): LensRailProps | undefined {
	if (!project) return undefined;
	const items = [
		{ id: "agenda", label: t`Agenda` },
		{ id: "talk", label: t({ id: "participant.lens.talk", message: "Talk" }) },
	];
	if (
		active === "verify" ||
		(project.is_verify_enabled && project.is_ai_available !== false)
	)
		items.push({
			id: "verify",
			label: t({ id: "participant.lens.verify", message: "Verify" }),
		});
	return {
		active,
		agenda: (resume) => (
			<RecordingAgenda
				project={project}
				resume={resume}
				verifying={active === "verify"}
			/>
		),
		hidden,
		items,
		onSelect,
	};
}
