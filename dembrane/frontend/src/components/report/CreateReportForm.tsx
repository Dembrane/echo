import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Button,
	Divider,
	Group,
	Modal,
	NativeSelect,
	Stack,
	Text,
	Title,
	Tooltip,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
	ArrowLeftIcon,
	ArrowSquareOutIcon,
	ClockIcon,
} from "@phosphor-icons/react";
import { usePostHog } from "@posthog/react";
import { AxiosError } from "axios";
import { useState } from "react";
import { useParams } from "react-router";
import { useProjectConversationCounts } from "@/components/report/hooks";
import {
	AiBudgetWall,
	useAiBudgetWall,
} from "@/components/workspace/AiBudgetWall";
import { FreeAllowanceBanner } from "@/components/workspace/FreeAllowanceBanner";
import { SampleCapWall } from "@/components/workspace/SampleCapWall";
import { getProductFeedbackUrl } from "@/config";
import focusOptionsData from "@/data/reportFocusOptions.json";
import { useAllowanceApplies } from "@/hooks/useAllowanceApplies";
import { useFreeAllowance } from "@/hooks/useFreeAllowance";
import { useLanguage } from "@/hooks/useLanguage";
import { useWorkspace } from "@/hooks/useWorkspace";
import { aiBudgetDetails, isFreeTierLimitError } from "@/lib/freeTier";
import { testId } from "@/lib/testUtils";
import { languageOptionsByIso639_1 } from "../language/LanguagePicker";
import { ConversationStatusTable } from "./ConversationStatusTable";
import { useCreateProjectReportMutation } from "./hooks";
import { ReportFocusSelector } from "./ReportFocusSelector";
import {
	isDateFarEnough,
	ScheduleDateTimePicker,
} from "./ScheduleDateTimePicker";

function getLanguageLabel(iso: string): string {
	return languageOptionsByIso639_1.find((o) => o.value === iso)?.label ?? iso;
}

function getSelectedFocusLabels(
	instructions: string,
	language: string,
): string[] {
	return focusOptionsData.options
		.filter((opt) => instructions.includes(opt.instruction))
		.map(
			(opt) =>
				(opt.labels as Record<string, string>)[language] ?? opt.labels.en,
		);
}

function getCustomFocusText(instructions: string): string {
	let remaining = instructions;
	for (const opt of focusOptionsData.options) {
		remaining = remaining.replace(opt.instruction, "");
	}
	return remaining.replace(/\n{2,}/g, "\n").trim();
}

// Feature flag: show "custom report structure" CTA until 2026-05-11
const SHOW_STRUCTURE_CTA =
	Date.now() < new Date("2026-05-11T00:00:00Z").getTime();

export const CreateReportForm = ({ onSuccess }: { onSuccess: () => void }) => {
	const { mutate, isPending, error } = useCreateProjectReportMutation();
	const { projectId } = useParams<{ projectId: string }>();
	const { data: conversationCounts } = useProjectConversationCounts(
		projectId ?? "",
	);
	const { iso639_1, language: appLocale } = useLanguage();
	const [language, setLanguage] = useState(iso639_1);
	const [userInstructions, setUserInstructions] = useState("");
	const [detailModalOpened, setDetailModalOpened] = useState(false);
	const [showSchedule, setShowSchedule] = useState(false);
	const [scheduledDate, setScheduledDate] = useState<Date | null>(null);
	const posthog = usePostHog();

	// Free tier: once this month's AI is used up, generating opens the AI wall.
	const { workspace } = useWorkspace();
	const { applies: allowanceApplies } = useAllowanceApplies(projectId);
	const freeAllowance = useFreeAllowance(workspace?.id);
	const aiWall = useAiBudgetWall();
	const [sampleWallOpened, sampleWall] = useDisclosure(false);
	const aiUsedUp =
		allowanceApplies && Boolean(freeAllowance.data?.ai?.exhausted);
	// A sample project keeps one report of its own.
	const isSampleRefusal = isFreeTierLimitError(error) === "report";
	const isAiRefusal = aiBudgetDetails(error) !== null;

	const hasConversations = conversationCounts && conversationCounts.total > 0;
	const hasFinishedConversations =
		conversationCounts && conversationCounts.finished > 0;
	const conversationTotal = conversationCounts?.total ?? 0;

	const is409Error =
		error instanceof AxiosError && error.response?.status === 409;

	const handleCreate = (schedule?: boolean) => {
		if (aiUsedUp) {
			aiWall.open(freeAllowance.data?.resets_at ?? null);
			return;
		}
		posthog?.capture("report_generated", {
			has_user_instructions: !!userInstructions,
			language,
			project_id: projectId,
			scheduled: !!schedule,
		});
		mutate(
			{
				language,
				projectId: projectId ?? "",
				scheduledAt:
					schedule && scheduledDate ? scheduledDate.toISOString() : undefined,
				userInstructions: userInstructions || undefined,
			},
			{
				onError: (err) => {
					if (aiWall.openFor(err)) return;
					if (isFreeTierLimitError(err) === "report") sampleWall.open();
				},
				onSuccess: () => onSuccess(),
			},
		);
	};

	if (error && !isSampleRefusal && !isAiRefusal) {
		return (
			<Alert
				title={
					is409Error ? t`Report already generating` : t`Error creating report`
				}
				color={is409Error ? "yellow" : "red"}
				mt="sm"
			>
				{is409Error ? (
					<Trans>
						A report is already being generated for this project. Please wait
						for it to complete.
					</Trans>
				) : (
					<Trans>
						There was an error creating your report. Please try again or contact
						support.
					</Trans>
				)}
			</Alert>
		);
	}

	return (
		<Stack maw="540px" className="pt-4">
			{workspace?.id && allowanceApplies && (
				<FreeAllowanceBanner
					workspaceId={workspace.id}
					feature="ai"
					action="report"
				/>
			)}
			{isSampleRefusal && (
				<Alert title={t`Report limit reached`} color="primary" variant="light">
					<Stack gap="sm" align="flex-start">
						<Text size="sm">
							<Trans>This sample project includes one report.</Trans>
						</Text>
						<Button
							data-testid="create-report-form-see-upgrade-options-button"
							size="xs"
							onClick={sampleWall.open}
						>
							{t`See upgrade options`}
						</Button>
					</Stack>
				</Alert>
			)}
			<Text size="sm" c="dimmed">
				{hasConversations ? (
					<Trans>
						It looks like you don't have a report for this project yet. Generate
						one to get an overview of your conversations.
					</Trans>
				) : (
					<Trans>
						No conversations yet. You can schedule a report now and
						conversations will be included once they are added.
					</Trans>
				)}
			</Text>

			{hasConversations && (
				<>
					<Text size="sm" c="dimmed">
						<Anchor
							data-testid="create-report-form-conversations-link"
							component="button"
							type="button"
							size="sm"
							onClick={() => setDetailModalOpened(true)}
						>
							{conversationTotal} <Trans>conversations</Trans>
						</Anchor>{" "}
						<Trans>will be included in your report</Trans>
					</Text>

					<Modal
						opened={detailModalOpened}
						onClose={() => setDetailModalOpened(false)}
						title={<Trans>Conversation status details</Trans>}
						size="lg"
						centered
						{...testId("report-conversation-status-modal")}
					>
						<ConversationStatusTable projectId={projectId ?? ""} />
					</Modal>
				</>
			)}

			{hasConversations && !hasFinishedConversations ? (
				<Text size="sm" c="dimmed">
					<Trans>
						Waiting for conversations to finish before generating a report.
					</Trans>
				</Text>
			) : showSchedule ? (
				<Stack>
					<Group gap="xs" align="center">
						<Title order={4}>
							<Trans>Schedule report</Trans>
						</Title>
						<Badge color="mauve" c="graphite" size="sm">
							<Trans>Beta</Trans>
						</Badge>
					</Group>

					{/* Summary of selected options */}
					<Stack gap="xs">
						<Text size="xs" c="dimmed">
							<Trans>Language</Trans>: {getLanguageLabel(language)}
							{getSelectedFocusLabels(userInstructions, language).length >
								0 && (
								<>
									{" · "}
									<Trans>Focus</Trans>:{" "}
									{getSelectedFocusLabels(userInstructions, language).join(
										", ",
									)}
								</>
							)}
							{getCustomFocusText(userInstructions) && (
								<>
									{" · "}
									<Text span fs="italic" size="xs" c="dimmed">
										"
										{getCustomFocusText(userInstructions).length > 60
											? `${getCustomFocusText(userInstructions).slice(0, 60)}…`
											: getCustomFocusText(userInstructions)}
										"
									</Text>
								</>
							)}
						</Text>
						<Anchor
							data-testid="create-report-form-edit-options-link"
							size="xs"
							component="button"
							onClick={() => setShowSchedule(false)}
						>
							<Group gap="xs">
								<ArrowLeftIcon size={16} />
								<Trans>Edit options</Trans>
							</Group>
						</Anchor>
					</Stack>

					<ScheduleDateTimePicker
						label={t`When should the report be generated?`}
						value={scheduledDate}
						onChange={setScheduledDate}
					/>

					<Text size="xs" c="dimmed">
						<Trans>
							The report may start up to 5 minutes after the chosen time.
						</Trans>
					</Text>

					<Stack mt="xs" gap="xs">
						<Button
							onClick={() => handleCreate(true)}
							loading={isPending}
							disabled={
								isPending || !isDateFarEnough(scheduledDate) || isSampleRefusal
							}
							fullWidth
							variant="filled"
							{...testId("report-create-button")}
						>
							<Trans>Schedule report</Trans>
						</Button>
						<Button
							data-testid="create-report-form-generate-now-instead-button"
							variant="subtle"
							color="gray"
							fullWidth
							onClick={() => setShowSchedule(false)}
						>
							<Trans>Generate now instead</Trans>
						</Button>
					</Stack>
				</Stack>
			) : (
				<Stack gap={0}>
					<Stack gap="md">
						<NativeSelect
							value={language}
							label={t`Language`}
							onChange={(e) => setLanguage(e.target.value)}
							data={languageOptionsByIso639_1}
							{...testId("report-language-select")}
						/>

						<ReportFocusSelector
							value={userInstructions}
							onChange={setUserInstructions}
							language={language}
						/>
					</Stack>

					<Group gap="xs" mt="lg" wrap="wrap">
						<Tooltip
							label={t`Add conversations to your project first`}
							disabled={!!hasConversations}
						>
							<Button
								onClick={() => handleCreate(false)}
								loading={isPending}
								disabled={isPending || !hasConversations || isSampleRefusal}
								variant="filled"
								style={{ flex: 7 }}
								{...testId("report-create-button")}
							>
								<Trans>Generate now</Trans>
							</Button>
						</Tooltip>
						<Button
							data-testid="create-report-form-schedule-button"
							onClick={() =>
								aiUsedUp
									? aiWall.open(freeAllowance.data?.resets_at ?? null)
									: setShowSchedule(true)
							}
							leftSection={<ClockIcon size={20} />}
							style={{ flex: 3 }}
							disabled={isSampleRefusal}
						>
							<Trans>Schedule</Trans>
						</Button>
					</Group>

					{SHOW_STRUCTURE_CTA && (
						<>
							<Divider mt="md" />
							<Text size="xs" c="dimmed" mt="sm">
								<Trans>Report templates are on our roadmap.</Trans>{" "}
								<Anchor
									data-testid="create-report-form-share-your-ideas-with-our-link"
									href={getProductFeedbackUrl(appLocale)}
									target="_blank"
									size="xs"
									td="underline"
								>
									<Trans>Share your ideas with our team</Trans>{" "}
									<ArrowSquareOutIcon
										size={16}
										style={{ display: "inline", verticalAlign: "middle" }}
									/>
								</Anchor>
							</Text>
						</>
					)}
				</Stack>
			)}
			<AiBudgetWall
				{...aiWall.props}
				action="report"
				workspaceId={workspace?.id ?? ""}
				projectId={projectId}
			/>
			<SampleCapWall
				cap="report"
				opened={sampleWallOpened}
				onClose={sampleWall.close}
				workspaceId={workspace?.id ?? ""}
				projectId={projectId}
			/>
		</Stack>
	);
};
