import { Trans } from "@lingui/react/macro";
import { Stack, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import posthog from "posthog-js";
import { lazy, Suspense, useCallback, useEffect } from "react";
import { useParams, useSearchParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { Logo } from "@/components/common/Logo";
import { usePublicProjectReportViews } from "@/components/report/hooks";
import { ReportRenderer } from "@/components/report/ReportRenderer";
import { apiNoAuth, createPublicReportMetric } from "@/lib/api";
import { testId } from "@/lib/testUtils";

type PublicLatestReport = Pick<
	ProjectReport,
	"id" | "status" | "project_id" | "show_portal_link"
> & {
	kind?: string | null;
};

const PublicReportV2 = lazy(
	() => import("@/features/report-v2/routes/PublicReportV2"),
);

export const ParticipantReport = () => {
	const [searchParams] = useSearchParams();
	const print = searchParams.get("print") === "true";

	const { language, projectId } = useParams();

	const { data: report, isLoading } = useQuery({
		enabled: Boolean(projectId),
		queryFn: () =>
			apiNoAuth.get<unknown, PublicLatestReport | null>(
				`/participant/${projectId}/report/latest`,
				{ params: { kinds: "report,report_v2" } },
			),
		queryKey: ["public-report-latest", projectId, "report,report_v2"],
	});
	const { data: views, refetch: refetchViews } = usePublicProjectReportViews(
		projectId ?? "",
	);

	const contributeLink = `${window.location.origin}/${language}/${projectId}/start?utm_source=report`;

	const recordView = useCallback(
		(reportId: number) => {
			const key = `rm_${reportId}_updated`;
			try {
				const lastUpdated = localStorage.getItem(key);
				if (lastUpdated) {
					const hoursDiff =
						(Date.now() - new Date(lastUpdated).getTime()) / (1000 * 60 * 60);
					if (hoursDiff < 24) return;
				}
				localStorage.setItem(key, new Date().toISOString());
			} catch {
				// Ignore localStorage errors
			}

			createPublicReportMetric(projectId ?? "", {
				project_report_id: reportId,
				type: "view",
			})
				.then(() => {
					setTimeout(() => refetchViews(), 1000);
				})
				.catch(() => {});
		},
		[projectId, refetchViews],
	);

	useEffect(() => {
		if (report) {
			recordView(Number(report.id));
			posthog.capture("report_viewed", {
				project_id: projectId,
				report_id: Number(report.id),
			});

			if (print) {
				setTimeout(() => {
					window.print();
				}, 1000);
			}
		}
	}, [report, print, recordView, projectId]);

	if (isLoading) {
		return <BeautifulLoading quiet className="min-h-dvh" />;
	}

	if (!report || report.status !== "published") {
		return (
			<Stack
				gap="xl"
				className="container mx-auto max-w-2xl p-8"
				{...testId("public-report-not-available")}
			>
				<a href="https://dembrane.com">
					<Logo hideEnvBadge />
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

	if (report.kind === "report_v2") {
		return (
			<div {...testId("public-report-view")}>
				<Suspense fallback={<BeautifulLoading quiet className="min-h-dvh" />}>
					<PublicReportV2
						projectId={projectId ?? ""}
						reportId={Number(report.id)}
						language={language}
					/>
				</Suspense>
			</div>
		);
	}

	return (
		<div {...testId("public-report-view")}>
			<ReportRenderer
				projectId={projectId ?? ""}
				reportId={Number(report.id)}
				isPublic
				opts={{
					contributeLink: report.show_portal_link ? contributeLink : undefined,
					readingNow: views?.recent ?? 0,
				}}
			/>
		</div>
	);
};
