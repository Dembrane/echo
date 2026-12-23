import { t } from "@lingui/core/macro";
import { Container } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { useParams } from "react-router";
import { ProjectAudioRetention } from "@/components/project/advanced/ProjectAudioRetention";
import { useSettingsCatalog } from "@/components/project/portal-editor/i18n";

export const ProjectAudioRoute = () => {
	useDocumentTitle(t`Audio | dembrane`);
	const { projectId = "" } = useParams();
	// The line's words live with the project settings'.
	const ready = useSettingsCatalog();
	if (!ready) return null;
	return (
		<Container size="sm" py="xl">
			<ProjectAudioRetention projectId={projectId} alone />
		</Container>
	);
};
