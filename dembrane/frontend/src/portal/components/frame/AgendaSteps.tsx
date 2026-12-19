import { i18n } from "@lingui/core";
import { plural, t } from "@lingui/core/macro";
import { Text } from "@mantine/core";
import {
	ChatCircleIcon,
	CompassIcon,
	type Icon,
	MapTrifoldIcon,
	PlusCircleIcon,
	ReceiptIcon,
	SealCheckIcon,
	UsersIcon,
} from "@phosphor-icons/react";
import { type ExploreStep, hostCardsOf, talkSteps } from "@/lib/talkCards";
import type { AgendaProject } from "./RecordingAgenda";

function exploreSummary(step?: ExploreStep) {
	if (step?.endsAt && Number.isFinite(Date.parse(step.endsAt))) {
		const time = new Date(step.endsAt).toLocaleTimeString(i18n.locale, {
			timeStyle: "short",
		});
		return t`Follow-up questions until ${time}`;
	}
	if (step?.duration) {
		const { minutes, from } = step.duration;
		return from === "recording"
			? t`Until ${minutes} min after recording starts`
			: t`For ${minutes} min after this step opens`;
	}
	if (!step) return t`Follow-up questions about what you say`;
	return plural(step.rounds, {
		one: "One follow-up question",
		other: "# follow-up questions",
	});
}

function Step({
	icon: Icon,
	label,
	detail,
	model,
}: {
	icon: Icon;
	label: string;
	detail?: string;
	model?: boolean;
}) {
	return (
		<li
			className="flex items-start gap-3 border-t py-3"
			style={{ borderColor: "var(--app-rule-color)" }}
		>
			<Icon className="h-[1lh] shrink-0" size={20} aria-hidden />
			<div className="min-w-0 [overflow-wrap:anywhere]">
				<span data-model-label={model || undefined}>{label}</span>
				{detail && (
					<Text size="sm" c="dimmed" lineClamp={2}>
						{detail}
					</Text>
				)}
			</div>
		</li>
	);
}

/** Use Talk's public plan and order, without requesting any questions. */
export default function AgendaSteps({ project }: { project: AgendaProject }) {
	const plan = project.portal_card_plan;
	const ai = project.is_ai_available !== false;
	const verify = ai && project.is_verify_enabled;
	const steps = talkSteps(
		hostCardsOf(project.default_conversation_description, plan),
		ai && !!project.is_get_reply_enabled,
		project.explore_card_positions,
	);
	return (
		<ol>
			{!steps.length && (
				<Step
					icon={ChatCircleIcon}
					label={t({ id: "participant.lens.talk", message: "Talk" })}
				/>
			)}
			{steps.map((step) => {
				if (step.type === "explore")
					return (
						<Step
							key={`explore-${step.index}`}
							icon={CompassIcon}
							label={t`Explore`}
							detail={exploreSummary(plan?.explore[step.index])}
							model
						/>
					);
				const { card } = step;
				const demographics = card.host?.kind === "demographics";
				return (
					<Step
						key={card.id}
						icon={demographics ? UsersIcon : ChatCircleIcon}
						label={
							demographics
								? t`Who took part`
								: card.isQuestion || card.host
									? t`Host question`
									: t`From the host`
						}
						detail={card.body || card.image?.alt}
					/>
				);
			})}
			{verify && (
				<Step
					icon={SealCheckIcon}
					label={t({ id: "participant.lens.verify", message: "Verify" })}
					detail={t`Review and correct what you shared.`}
					model
				/>
			)}
			<Step icon={ReceiptIcon} label={t`Receipt`} />
			{verify &&
				plan?.journey?.map !== false &&
				project.receipt_template?.popcorns.on !== false && (
					<Step
						icon={MapTrifoldIcon}
						label={t`Map`}
						detail={t`Available if you approve key points.`}
					/>
				)}
			{verify && project.is_project_invite_enabled && (
				<Step icon={PlusCircleIcon} label={t`Create a dembrane portal`} />
			)}
		</ol>
	);
}
