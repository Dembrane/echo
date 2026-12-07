import { useEffect } from "react";
import { Outlet, useLocation, useParams } from "react-router";
import { useWhitelabelLogo } from "@/hooks/useWhitelabelLogo";
import { logoUrl } from "@/lib/avatar";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { Toaster } from "../../components/common/Toaster";
import { I18nProvider } from "../../components/layout/I18nProvider";
import { prefetchLaterScreens } from "../laterScreens";
import { ParticipantHeader } from "./ParticipantHeader";

export const ParticipantLayout = () => {
	const { pathname } = useLocation();
	const { projectId } = useParams();
	const isReportPage = pathname.includes("report");

	// Resolve the whitelabel logo here, not in ParticipantHeader: the report
	// page renders without the header and Logo spins until the context resolves.
	const { setLogoUrl } = useWhitelabelLogo();
	const projectQuery = useParticipantProjectById(projectId ?? "");

	useEffect(() => prefetchLaterScreens(), []);

	useEffect(() => {
		// A file id, or an absolute URL on older workspace rows. No project (loading, or a
		// failed fetch) shows ours; a failed refetch keeps the logo it has.
		setLogoUrl(logoUrl(projectQuery.data?.whitelabel_logo_url) ?? null);
	}, [projectQuery.data, setLogoUrl]);

	if (isReportPage) {
		return (
			<I18nProvider>
				<Toaster />
				<main className="relative min-h-dvh">
					<Outlet />
				</main>
			</I18nProvider>
		);
	}

	return (
		<I18nProvider>
			<Toaster />
			<main className="relative !h-dvh overflow-y-auto">
				<div className="flex h-full flex-col">
					<ParticipantHeader />
					<main className="relative grow">
						<Outlet />
					</main>
				</div>
			</main>
		</I18nProvider>
	);
};
