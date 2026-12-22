import { Box, Group, LoadingOverlay, Paper } from "@mantine/core";
import { type PropsWithChildren, useEffect } from "react";
import { Outlet, useLocation, useSearchParams } from "react-router";
import { useAuthenticated } from "@/components/auth/hooks";
import { resolveNextPath } from "@/components/auth/utils/nextPath";
import { Logo } from "@/components/common/Logo";
import { LanguagePicker } from "@/components/language/LanguagePicker";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useWorkspace } from "@/hooks/useWorkspace";
import { Toaster } from "../common/Toaster";
import { Footer } from "./Footer";
import {
	TransitionCurtainProvider,
	useTransitionCurtain,
} from "./TransitionCurtainProvider";

const AuthHeader = () => (
	<Paper
		component="header"
		withBorder={false}
		className="z-30 w-full"
		style={{ backgroundColor: "var(--app-background)" }}
	>
		<Group
			justify="space-between"
			align="center"
			wrap="nowrap"
			gap="sm"
			h={60}
			px="md"
		>
			<Group align="center" wrap="nowrap">
				<Logo hideTitle={false} alwaysDembrane to="/" />
			</Group>
			{/* Widest option measured: 189px (nl-NL). */}
			<Box w={190} className="shrink-0">
				<LanguagePicker />
			</Box>
		</Group>
	</Paper>
);

// Token-consuming routes render their own auth-aware UI; redirecting
// authed users away would race the token call (verify-email infinite-loading bug).
const SKIP_REDIRECT_PATHS = ["/verify-email", "/password-reset"];

export const AuthLayout = (props: PropsWithChildren) => (
	<TransitionCurtainProvider>
		<AuthLayoutInner {...props} />
	</TransitionCurtainProvider>
);

const AuthLayoutInner = (props: PropsWithChildren) => {
	const [query] = useSearchParams();
	const navigate = useI18nNavigate();
	const auth = useAuthenticated();
	const { isActive } = useTransitionCurtain();
	const location = useLocation();
	// Coming back from Microsoft, the login page finishes the sign-in itself.
	// "again" is a signed-in person logging in anew before a risky action.
	const skipRedirect =
		query.get("sso") === "complete" ||
		query.has("again") ||
		// A login waiting for its two-step code finishes on the login page too.
		query.has("two_step") ||
		SKIP_REDIRECT_PATHS.some((p) => location.pathname.endsWith(p));

	// Checked against their workspaces, as Login does, so a /w/ link of theirs still opens.
	const { workspaces, isLoading: workspacesLoading } = useWorkspace();

	useEffect(() => {
		if (
			auth.isAuthenticated &&
			!isActive &&
			!skipRedirect &&
			!workspacesLoading
		) {
			const nextLink = resolveNextPath(query.get("next"), workspaces) ?? "/o";
			navigate(nextLink);
		}
	}, [
		auth.isAuthenticated,
		isActive,
		navigate,
		query,
		skipRedirect,
		workspaces,
		workspacesLoading,
	]);

	return (
		<>
			<div
				className="relative flex min-h-dvh flex-col overflow-hidden lg:h-screen lg:flex lg:flex-row lg:items-stretch"
				style={{ backgroundColor: "var(--app-background)" }}
			>
				<LoadingOverlay visible={auth.loading} zIndex={2000} />
				<div className="flex w-full flex-1 flex-col lg:w-1/2 lg:min-h-screen lg:overflow-y-auto">
					<div
						className="border-b"
						style={{
							backgroundColor: "var(--app-background)",
							borderColor: "var(--app-rule-color)",
						}}
					>
						<AuthHeader />
					</div>
					<main className="flex flex-1 flex-col items-center justify-center px-6 py-12 sm:px-8 lg:px-14 lg:py-16">
						<div className="flex w-full max-w-md flex-col gap-8">
							<Outlet />
							{props.children}
						</div>
					</main>
					<div className="px-6 py-4 sm:px-8 lg:px-14">
						<Footer />
					</div>
				</div>
				<aside className="relative hidden h-full w-full flex-1 overflow-hidden lg:flex lg:min-h-screen">
					<video
						className="absolute inset-0 h-full w-full object-cover"
						src="/video/auth-hero.mp4"
						poster="/video/auth-hero-poster.jpg"
						autoPlay
						muted
						loop
						playsInline
						preload="auto"
					/>
					<div
						className="absolute inset-0 bg-white/45 backdrop-blur-md dark:bg-black/45"
						aria-hidden="true"
					/>
				</aside>
			</div>
			<Toaster />
		</>
	);
};
