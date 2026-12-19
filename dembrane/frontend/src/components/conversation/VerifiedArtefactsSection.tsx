import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Accordion,
	Group,
	Skeleton,
	Stack,
	Text,
	ThemeIcon,
	Title,
} from "@mantine/core";
import { SealCheckIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { CopyRichTextIconButton } from "@/components/common/CopyRichTextIconButton";
import { Markdown } from "@/components/common/Markdown";
import { useVerificationTopicsQuery } from "@/components/project/hooks";
import { getVerificationArtefacts, type VerificationArtifact } from "@/lib/api";
import { testId } from "@/lib/testUtils";

type VerifiedArtefactsSectionProps = {
	artifacts?: VerificationArtifact[];
	conversationId: string;
	projectId: string;
	projectLanguage?: string | null;
};

const formatArtefactTime = (timestamp: string | null | undefined): string => {
	if (!timestamp) return "";

	try {
		return format(new Date(timestamp), "MMM d, yyyy 'at' h:mm a");
	} catch {
		return "";
	}
};

const LANGUAGE_TO_LOCALE: Record<string, string> = {
	cs: "cs-CZ",
	de: "de-DE",
	en: "en-US",
	es: "es-ES",
	fr: "fr-FR",
	it: "it-IT",
	nl: "nl-NL",
	uk: "uk-UA",
};

export const VerifiedArtefactsSection = ({
	artifacts,
	conversationId,
	projectId,
	projectLanguage,
}: VerifiedArtefactsSectionProps) => {
	// Fetch all artefacts with content for display
	const { data: fetched, isLoading } = useQuery({
		enabled: !artifacts && !!conversationId,
		queryFn: () => getVerificationArtefacts(conversationId),
		queryKey: ["verify", "conversation_artifacts", conversationId],
	});

	const artefacts = artifacts ?? fetched;
	const topicsQuery = useVerificationTopicsQuery(projectId);
	const locale =
		LANGUAGE_TO_LOCALE[projectLanguage ?? "en"] ?? LANGUAGE_TO_LOCALE.en;

	const availableTopics = topicsQuery.data?.available_topics ?? [];
	const topicLabelMap = new Map(
		availableTopics.map((topic) => [
			topic.key,
			topic.translations?.[locale]?.label ??
				topic.translations?.["en-US"]?.label ??
				topic.key,
		]),
	);

	if (isLoading) {
		return (
			<Stack gap="sm">
				<Skeleton height={60} width="50%" />
				<Skeleton height={60} width="50%" />
			</Stack>
		);
	}

	// Don't show the section if there are no artefacts
	if (!artefacts || artefacts.length === 0) {
		return null;
	}

	return (
		<Stack gap="lg">
			<Group>
				<Title order={4}>
					<Trans>Outcomes</Trans>
				</Title>
				<ThemeIcon
					variant="subtle"
					color="gray"
					aria-label={t`outcomes`}
					size={22}
				>
					<SealCheckIcon size={16} />
				</ThemeIcon>
			</Group>

			<Accordion {...testId("conversation-artefacts-accordion")}>
				{artefacts.map((artefact) => {
					const formattedDate = formatArtefactTime(artefact.approved_at);

					return (
						<Accordion.Item
							key={artefact.id}
							value={artefact.id}
							{...testId(`conversation-artefact-item-${artefact.id}`)}
						>
							<Accordion.Control>
								<Group gap="sm" wrap="nowrap">
									<Stack gap="xs">
										<Text>
											{artefact.key === "receipt"
												? t`Receipt`
												: (topicLabelMap.get(artefact.key) ??
													artefact.topic_label ??
													artefact.key ??
													"")}
										</Text>
										<Group gap="md" wrap="nowrap">
											{formattedDate && (
												<Text size="xs" c="dimmed">
													<Trans id="conversation.verified.approved">
														Approved
													</Trans>{" "}
													{formattedDate}
												</Text>
											)}
											{/* biome-ignore lint/a11y/noStaticElementInteractions: wrapper only stops propagation so the accordion doesn't toggle when interacting with the nested copy button */}
											<span
												onClick={(e) => e.stopPropagation()}
												onKeyDown={(e) => e.stopPropagation()}
												role="presentation"
											>
												<CopyRichTextIconButton
													markdown={artefact.content ?? ""}
													size="sm"
													iconSize={16}
												/>
											</span>
										</Group>
									</Stack>
								</Group>
							</Accordion.Control>
							<Accordion.Panel>
								<Markdown content={artefact.content ?? ""} />
							</Accordion.Panel>
						</Accordion.Item>
					);
				})}
			</Accordion>
		</Stack>
	);
};
