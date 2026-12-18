import { t } from "@lingui/core/macro";
import { Box, Skeleton, Stack } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useState } from "react";
import type { VerificationArtifact } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import { ArtefactModal } from "./ArtefactModal";
import { useConversationArtefacts, useVerificationTopics } from "./hooks";
import { VerifiedArtefactItem } from "./VerifiedArtefactItem";

type VerifiedArtefactsListProps = {
	conversationId: string;
	projectId: string;
	projectLanguage?: string | null;
};

export const VerifiedArtefactsList = ({
	conversationId,
	projectId,
	projectLanguage,
}: VerifiedArtefactsListProps) => {
	const { data: artefacts, isLoading } =
		useConversationArtefacts(conversationId);
	const [opened, { open, close }] = useDisclosure(false);
	const [selectedArtefactId, setSelectedArtefactId] = useState<string | null>(
		null,
	);
	const topicsQuery = useVerificationTopics(projectId);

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

	const locale =
		LANGUAGE_TO_LOCALE[projectLanguage ?? "en"] ?? LANGUAGE_TO_LOCALE.en;

	const availableTopics = topicsQuery.data?.available_topics ?? [];
	const topicMetadataMap = new Map(
		availableTopics.map((topic) => [
			topic.key,
			{
				// A host's own emoji; built-in topics carry the seal the item already shows.
				icon:
					topic.icon && !topic.icon.startsWith(":") ? topic.icon : undefined,
				label:
					topic.translations?.[locale]?.label ??
					topic.translations?.["en-US"]?.label ??
					topic.key,
			},
		]),
	);

	const handleViewArtefact = (artefactId: string) => {
		setSelectedArtefactId(artefactId);
		open();
	};

	const handleCloseModal = () => {
		close();
	};

	const handleModalExited = () => {
		setSelectedArtefactId(null);
	};

	const artefactList: VerificationArtifact[] = artefacts ?? [];

	if (isLoading) {
		return (
			<Stack
				gap="sm"
				align="flex-end"
				{...testId("portal-verified-artefacts-loading")}
			>
				<Skeleton my="sm" height={54} width="80%" />
			</Stack>
		);
	}

	if (artefactList.length === 0) {
		return null;
	}

	return (
		<>
			<Box {...testId("portal-verified-artefacts-list")}>
				{artefactList.map((artefact, index) => (
					<VerifiedArtefactItem
						key={artefact.id}
						artefact={artefact}
						label={
							artefact.key === "receipt"
								? t`Receipt`
								: (topicMetadataMap.get(artefact.key)?.label ??
									artefact.topic_label ??
									artefact.key)
						}
						icon={topicMetadataMap.get(artefact.key)?.icon}
						onViewArtefact={handleViewArtefact}
						dataTestId={`portal-verified-artefact-item-${index}`}
					/>
				))}
			</Box>
			<ArtefactModal
				opened={opened}
				onClose={handleCloseModal}
				onExited={handleModalExited}
				isLoading={false}
				artefact={
					selectedArtefactId
						? (artefactList.find(
								(item) =>
									(item as VerificationArtifact).id === selectedArtefactId,
							) ?? null)
						: null
				}
			/>
		</>
	);
};
