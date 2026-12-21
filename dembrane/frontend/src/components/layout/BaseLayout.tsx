import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Text } from "@mantine/core";
import { lazy, type PropsWithChildren, Suspense } from "react";
import { Outlet, useSearchParams } from "react-router";
import { roles } from "@/colors";
import { useAuthenticated } from "@/components/auth/hooks";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { ProjectAskProvider } from "@/features/ask/ProjectAsk";
import { AppSidebar, useSidebarView } from "@/features/sidebar";
import { AppBreadcrumbs } from "@/features/sidebar/breadcrumbs/AppBreadcrumbs";
import { InboxView } from "@/features/sidebar/views/InboxView";
import { useProvideContactSupport } from "@/features/support/origin";
import { useTrailRecorder } from "@/features/support/trail";
import { Toaster } from "../common/Toaster";
import { ErrorBoundary } from "../error/ErrorBoundary";
import { TransitionCurtainProvider } from "./TransitionCurtainProvider";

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
	useProvideContactSupport(isAuthenticated);
	useTrailRecorder(isAuthenticated);
	const { overlay } = useSidebarView();
	// `?loading` holds the page in its loading state, to look at the loader.
	const [searchParams] = useSearchParams();
	const holdLoading = searchParams.has("loading");

	return (
		<TransitionCurtainProvider>
			<ProjectAskProvider>
				<div className="flex h-dvh w-screen overflow-hidden">
					{isAuthenticated ? (
						<ErrorBoundary fallback={<SidebarFailure />}>
							<AppSidebar />
						</ErrorBoundary>
					) : null}
					<ErrorBoundary>
						<main className="relative flex flex-1 flex-col overflow-hidden">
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
			</ProjectAskProvider>
		</TransitionCurtainProvider>
	);
};
