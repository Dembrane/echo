import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Text } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	lazy,
	type PropsWithChildren,
	Suspense,
	useEffect,
	useState,
} from "react";
import { Outlet, useLocation, useSearchParams } from "react-router";
import { roles } from "@/colors";
import { useAuthenticated } from "@/components/auth/hooks";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import {
	type SupportVisitStatus,
	supportVisitKey,
	useSupportVisitActions,
} from "@/components/workspace/supportVisit";
import { API_BASE_URL } from "@/config";
import { AppSidebar, useSidebarView } from "@/features/sidebar";
import { AppBreadcrumbs } from "@/features/sidebar/breadcrumbs/AppBreadcrumbs";
import { InboxView } from "@/features/sidebar/views/InboxView";
import { useProvideContactSupport } from "@/features/support/origin";
import { useTrailRecorder } from "@/features/support/trail";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { Toaster } from "../common/Toaster";
import { ErrorBoundary } from "../error/ErrorBoundary";
import { TransitionCurtainProvider } from "./TransitionCurtainProvider";

const WORKSPACE_PATH_RE =
	/^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?w\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

function workspaceIdFromPathname(pathname: string): string | null {
	const match = WORKSPACE_PATH_RE.exec(pathname);
	return match?.[1] ?? null;
}

function formatSupportExpiry(expiresAt: string | null, nowMs: number): string {
	if (!expiresAt) return "";
	const targetMs = Date.parse(expiresAt);
	if (Number.isNaN(targetMs)) return "";
	const diffMinutes = Math.max(0, Math.ceil((targetMs - nowMs) / 60_000));
	if (diffMinutes <= 0) return t`Expiring soon`;
	if (diffMinutes < 60) return t`Expires in ${diffMinutes}m`;
	const hours = Math.floor(diffMinutes / 60);
	const mins = diffMinutes % 60;
	if (mins === 0) return t`Expires in ${hours}h`;
	return t`Expires in ${hours}h ${mins}m`;
}

function SupportVisitBanner({ workspaceId }: { workspaceId: string }) {
	const navigate = useI18nNavigate();
	const queryClient = useQueryClient();
	const { leave } = useSupportVisitActions(workspaceId);
	const [nowMs, setNowMs] = useState(() => Date.now());

	const visit = useQuery({
		queryFn: async (): Promise<SupportVisitStatus> => {
			const res = await fetch(
				`${API_BASE_URL}/v2/admin/workspaces/${workspaceId}/join-support`,
				{ credentials: "include" },
			);
			if (!res.ok) return { active: false, expires_at: null };
			return res.json();
		},
		queryKey: supportVisitKey(workspaceId),
		staleTime: 30_000,
	});

	useEffect(() => {
		if (!visit.data?.active || !visit.data.expires_at) return;
		const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
		return () => window.clearInterval(timer);
	}, [visit.data?.active, visit.data?.expires_at]);

	if (!visit.data?.active) return null;

	const expiryText = formatSupportExpiry(visit.data.expires_at, nowMs);

	const handleEndVisit = () => {
		leave.mutate(undefined, {
			onSuccess: () => {
				queryClient.invalidateQueries({
					queryKey: ["v2", "workspaces-context"],
				});
				queryClient.invalidateQueries({
					queryKey: ["v2", "workspace-projects"],
				});
				queryClient.invalidateQueries({ queryKey: ["projects"] });
				navigate("/staff/support");
			},
		});
	};

	return (
		<output
			data-testid="support-visit-banner"
			className="block shrink-0 border-b px-4 py-2"
			style={{
				backgroundColor: "var(--app-action-tint)",
				borderColor: "var(--app-rule-color)",
			}}
		>
			<Group justify="space-between" align="center" gap="sm" wrap="wrap">
				<Text size="xs" fw={500}>
					<Trans>Viewing customer workspace as dembrane support</Trans>
					{expiryText ? ` · ${expiryText}` : ""}
				</Text>
				<Button
					size="xs"
					variant="default"
					loading={leave.isPending}
					onClick={handleEndVisit}
					data-testid="end-support-visit-button"
				>
					<Trans>End support visit</Trans>
				</Button>
			</Group>
		</output>
	);
}

// The banner for someone with tasks waiting. Its own chunk: it fetches the account tasks
// summary, which the portal never needs.
const SignPromptBanner = lazy(
	() => import("@/features/accounts/help/TasksPrompt"),
);
// The consent dialog for a support access request, in its own chunk as well.
const SupportAccessRequestPrompt = lazy(
	() => import("@/components/workspace/SupportAccessRequestPrompt"),
);

const SidebarFailure = () => (
	<aside
		className="flex h-dvh w-[240px] shrink-0 flex-col items-start gap-2 border-r p-4"
		style={{
			backgroundColor: roles.bg,
			borderColor: "var(--app-rule-color)",
		}}
	>
		<Text size="sm" c="dimmed" className="app-muted">
			<Trans>Sidebar couldn't load.</Trans>
		</Text>
		<Button
			variant="subtle"
			color="gray"
			size="xs"
			onClick={() => window.location.reload()}
		>
			<Trans>Reload page</Trans>
		</Button>
	</aside>
);

export const BaseLayout = ({ children }: PropsWithChildren) => {
	const { isAuthenticated } = useAuthenticated();
	const { data: me } = useV2Me({ enabled: isAuthenticated });
	const { pathname } = useLocation();
	const activeWorkspaceId = workspaceIdFromPathname(pathname);
	useProvideContactSupport(isAuthenticated);
	useTrailRecorder(isAuthenticated);
	const { overlay } = useSidebarView();
	// `?loading` holds the page in its loading state, to look at the loader.
	const [searchParams] = useSearchParams();
	const holdLoading = searchParams.has("loading");

	return (
		<TransitionCurtainProvider>
			<div className="flex h-dvh w-screen overflow-hidden">
				{isAuthenticated ? (
					<ErrorBoundary fallback={<SidebarFailure />}>
						<AppSidebar />
					</ErrorBoundary>
				) : null}
				<ErrorBoundary>
					<main className="relative flex flex-1 flex-col overflow-hidden">
						{isAuthenticated && me?.is_staff === true && activeWorkspaceId ? (
							<ErrorBoundary fallback={null}>
								<SupportVisitBanner workspaceId={activeWorkspaceId} />
							</ErrorBoundary>
						) : null}
						{isAuthenticated ? <AppBreadcrumbs /> : null}
						{isAuthenticated ? (
							<ErrorBoundary fallback={null}>
								<Suspense fallback={null}>
									<SignPromptBanner />
								</Suspense>
							</ErrorBoundary>
						) : null}
						{isAuthenticated ? (
							<ErrorBoundary fallback={null}>
								<Suspense fallback={null}>
									<SupportAccessRequestPrompt />
								</Suspense>
							</ErrorBoundary>
						) : null}
						<div className="flex-1 overflow-auto" data-app-scroll-root>
							{holdLoading ? (
								<BeautifulLoading />
							) : (
								<>
									<Outlet />
									{children}
								</>
							)}
						</div>
						{overlay === "inbox" && (
							<div
								role="dialog"
								aria-modal="true"
								aria-label={t`Inbox`}
								tabIndex={-1}
								className="absolute inset-0 z-50 flex flex-col overflow-hidden"
								style={{ backgroundColor: "var(--app-background)" }}
							>
								<InboxView />
							</div>
						)}
					</main>
				</ErrorBoundary>
				<Toaster />
			</div>
		</TransitionCurtainProvider>
	);
};
