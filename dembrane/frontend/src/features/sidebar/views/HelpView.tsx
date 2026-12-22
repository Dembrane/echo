import { Trans } from "@lingui/react/macro";
import {
	ChatCircle,
	Lifebuoy,
	Note,
	Pulse,
	Users,
} from "@phosphor-icons/react";
import { useParams } from "react-router";
import { COMMUNITY_SLACK_URL, getDocumentationUrl } from "@/config";
import { useUnreadReplies } from "@/features/support/api";
import { useOpenSupport } from "@/features/support/origin";
import { useHelpModals } from "../hooks/useHelpModals";
import { useSidebarView } from "../hooks/useSidebarView";
import { NavButton } from "../primitives/NavButton";
import { ViewHeader } from "../primitives/ViewHeader";

export const HelpView = () => {
	const { backTo } = useSidebarView();
	const { language } = useParams();
	const { openFeedback } = useHelpModals();
	const openSupport = useOpenSupport();
	const { data: unread = 0 } = useUnreadReplies();
	const docUrl = getDocumentationUrl(language);

	return (
		<nav className="flex h-full flex-col gap-0.5 p-1.5">
			<ViewHeader to={backTo ?? "/o"} title={<Trans>Help</Trans>} />
			<NavButton
				testId="nav-support-button"
				label={<Trans>Support</Trans>}
				icon={Lifebuoy}
				badge={unread > 0 ? unread : undefined}
				badgeTone="notification"
				onClick={openSupport}
			/>
			<NavButton
				testId="nav-documentation-button"
				label={<Trans>Documentation</Trans>}
				icon={Note}
				external
				onClick={() => window.open(docUrl, "_blank", "noopener,noreferrer")}
			/>
			<NavButton
				testId="nav-slack-community-button"
				label={<Trans>Slack community</Trans>}
				icon={Users}
				external
				onClick={() =>
					window.open(COMMUNITY_SLACK_URL, "_blank", "noopener,noreferrer")
				}
			/>
			<NavButton
				testId="nav-system-status-button"
				label={<Trans>System status</Trans>}
				icon={Pulse}
				onClick={() => undefined}
				badge={<Trans>Planned</Trans>}
				disabled
			/>

			<div className="mt-auto" />
			<NavButton
				testId="nav-give-feedback-button"
				label={<Trans>Give feedback</Trans>}
				icon={ChatCircle}
				iconColor="var(--app-action)"
				labelColor="var(--app-action)"
				onClick={openFeedback}
			/>
		</nav>
	);
};
