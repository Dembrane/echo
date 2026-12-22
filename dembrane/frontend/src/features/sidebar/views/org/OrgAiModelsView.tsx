import { Trans } from "@lingui/react/macro";
import {
	BrainIcon,
	ClockCounterClockwiseIcon,
	ListChecksIcon,
	MicrophoneIcon,
} from "@phosphor-icons/react";
import { useParams } from "react-router";
import { BackButton } from "../../primitives/BackButton";
import { NavItem } from "../../primitives/NavItem";

/** AI models has its own menu, pushed from Settings: one page per part. */
export const OrgAiModelsView = () => {
	const { orgId: routeOrgId, organisationId } = useParams<{
		orgId?: string;
		organisationId?: string;
	}>();
	const orgId = routeOrgId ?? organisationId;
	if (!orgId) return null;
	const base = `/o/${orgId}/settings/ai-models`;
	return (
		<nav className="flex h-full flex-col gap-0.5 p-1.5">
			<BackButton
				to={`/o/${orgId}/settings/general`}
				label={<Trans>AI models</Trans>}
				center
			/>
			<NavItem
				to={base}
				end
				label={<Trans>Overview</Trans>}
				icon={ListChecksIcon}
			/>
			<NavItem
				to={`${base}/transcription`}
				label={<Trans>Transcription</Trans>}
				icon={MicrophoneIcon}
			/>
			<NavItem
				to={`${base}/analysis`}
				label={<Trans>Analysis</Trans>}
				icon={BrainIcon}
			/>
			<NavItem
				to={`${base}/changes`}
				label={<Trans>Change log</Trans>}
				icon={ClockCounterClockwiseIcon}
			/>
		</nav>
	);
};
