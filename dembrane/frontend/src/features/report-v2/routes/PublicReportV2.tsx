import { Trans } from "@lingui/react/macro";
import { Stack, Text } from "@mantine/core";
import { lazy, Suspense } from "react";
import { useParams, useSearchParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { Logo } from "@/components/common/Logo";
import { I18nProvider } from "@/components/layout/I18nProvider";
import { testId } from "@/lib/testUtils";
import { usePublicReportV2 } from "../api";
import { useReportV2Catalog } from "../i18n";
import { ReportV2 } from "../ui/ReportV2";

const PublishedReader = lazy(() =>
	import("@/features/present-map/presentation/ReportReader").then((m) => ({
		default: m.PublishedReader,
	})),
);

export function ReportEmbed() {
	const { reportId = "" } = useParams<{ reportId: string }>();
	return (
		<I18nProvider>
			<PublicReportV2
				reportId={/^[1-9]\d{0,14}$/.test(reportId) ? Number(reportId) : 0}
			/>
		</I18nProvider>
	);
}

export interface PublicReportV2Props {
	language?: string;
	projectId?: string;
	reportId: number;
}

export function PublicReportV2({
	language,
	projectId,
	reportId,
}: PublicReportV2Props) {
	const ready = useReportV2Catalog();
	const params = useParams<{ language?: string; projectId?: string }>();
	const [searchParams] = useSearchParams();
	const resolvedProjectId = projectId ?? params.projectId ?? "";
	const resolvedLanguage = language ?? params.language;
	const initialViewId =
		searchParams.get("view") ?? searchParams.get("layout") ?? undefined;

	const { data, isError, isLoading } = usePublicReportV2(
		resolvedProjectId,
		reportId,
	);

	if (isLoading || !ready) {
		return <BeautifulLoading quiet className="min-h-dvh" />;
	}

	if (isError || !data) {
		return (
			<Stack
				gap="xl"
				className="container mx-auto max-w-2xl p-8"
				{...testId("public-report-not-available")}
			>
				<a href="https://dembrane.com">
					<Logo alwaysDembrane hideEnvBadge />
				</a>

				<Text size="sm" c="dimmed">
					<Trans>This report is not yet available.</Trans>
				</Text>

				<Text size="sm" c="dimmed">
					<Trans>
						Please check back later or contact the project owner for more
						information.
					</Trans>
				</Text>
			</Stack>
		);
	}

	const portalHref = data.show_portal_link
		? resolvedLanguage
			? `${window.location.origin}/${resolvedLanguage}/${resolvedProjectId}/start?utm_source=report`
			: `${window.location.origin}/${resolvedProjectId}/start?utm_source=report`
		: null;

	return (
		<ReportV2
			artifact={data.artifact}
			initialViewId={initialViewId}
			portalHref={portalHref}
			reportKey={String(data.id)}
			reader={
				data.artifact.chapters.some((chapter) => chapter.stage.savedView)
					? {
							mode: "public",
							render: (surface) => (
								<Suspense fallback={<BeautifulLoading quiet />}>
									<PublishedReader surface={surface} portalHref={portalHref} />
								</Suspense>
							),
						}
					: undefined
			}
		/>
	);
}

export default PublicReportV2;
