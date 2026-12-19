import { useEffect } from "react";
import { Outlet, useLocation, useParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { createLazyNamedRoute } from "@/components/common/LazyRoute";
import { useWhitelabelLogo } from "@/hooks/useWhitelabelLogo";
import { logoUrl } from "@/lib/avatar";
import { OutboxProvider } from "@/portal/components/conversation/audio/outbox/OutboxProvider";
import { ConversationErrorView } from "@/portal/components/conversation/ConversationErrorView";
import { useConversationQuery } from "@/portal/components/conversation/queries";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { Toaster } from "../../components/common/Toaster";
import { I18nProvider } from "../../components/layout/I18nProvider";
import { prefetchLaterScreens } from "../laterScreens";
import { PortalVersion, VersionedScreen } from "../PortalVersion";
import { IncognitoFrame } from "./IncognitoFrame";
import { ParticipantHeader } from "./ParticipantHeader";

const ClassicHeader = createLazyNamedRoute(
	() => import("../classic/ParticipantHeader"),
	"ParticipantHeader",
	() => null,
);

export const ParticipantLayout = () => {
	const { pathname } = useLocation();
	const { projectId, conversationId } = useParams();
	const isReportPage = pathname.includes("report");
	const canRecord = !isReportPage && !/\/(?:receipt|finish)\/?$/.test(pathname);

	// Resolve the whitelabel logo here, not in ParticipantHeader: the report
	// page renders without the header and Logo spins until the context resolves.
	const { setLogoUrl } = useWhitelabelLogo();
	const projectQuery = useParticipantProjectById(projectId ?? "");

	const ready = !!projectQuery.data;
	const session = useConversationQuery(
		ready ? projectId : undefined,
		conversationId,
	);
	// A later project edit cannot change the promise made for an existing recording.
	const incognito = conversationId
		? session.data?.is_anonymized === true
		: /\/start(?:\/|$)/.test(pathname) &&
			projectQuery.data?.anonymize_transcripts === true;
	const cards = projectQuery.data?.is_card_portal_enabled === true;
	useEffect(() => {
		if (ready && canRecord) return prefetchLaterScreens(!cards);
	}, [ready, canRecord, cards]);

	useEffect(() => {
		// A file id, or an absolute URL on older workspace rows. No project (loading, or a
		// failed fetch) shows ours; a failed refetch keeps the logo it has.
		setLogoUrl(logoUrl(projectQuery.data?.whitelabel_logo_url) ?? null);
	}, [projectQuery.data, setLogoUrl]);

	// The outbox wraps every portal page, so audio left unsent by an earlier
	// visit goes out from whichever page the participant opens next.
	if (isReportPage) {
		return (
			<OutboxProvider>
				<I18nProvider>
					<Toaster />
					<main className="relative min-h-dvh">
						<Outlet />
					</main>
				</I18nProvider>
			</OutboxProvider>
		);
	}

	const content = (
		<div className="flex h-full flex-col">
			<VersionedScreen classic={<ClassicHeader />}>
				<ParticipantHeader />
			</VersionedScreen>
			<main className="relative grow">
				<Outlet />
			</main>
		</div>
	);

	return (
		<OutboxProvider>
			<I18nProvider>
				<Toaster />
				<IncognitoFrame active={canRecord && incognito}>
					{!conversationId ? (
						content
					) : projectQuery.isPending ? (
						<BeautifulLoading />
					) : !ready ? (
						<ConversationErrorView
							conversationDeletedDuringRecording={false}
							newConversationLink={null}
						/>
					) : (
						<PortalVersion
							key={conversationId}
							conversationId={conversationId}
							cards={cards}
						>
							{content}
						</PortalVersion>
					)}
				</IncognitoFrame>
			</I18nProvider>
		</OutboxProvider>
	);
};
