import { createBrowserRouter, Navigate } from "react-router";
import {
	createLazyNamedRoute,
	createLazyRoute,
} from "./components/common/LazyRoute";
import { Protected } from "./components/common/Protected";
import { ErrorPage } from "./components/error/ErrorPage";
import { AuthLayout } from "./components/layout/AuthLayout";
// Layout components - keep as regular imports since they're used frequently
import { BaseLayout } from "./components/layout/BaseLayout";
import { LanguageLayout } from "./components/layout/LanguageLayout";
import { ProjectLayout } from "./components/layout/ProjectLayout";
import { ProjectLibraryLayout } from "./components/layout/ProjectLibraryLayout";
import { ProjectOverviewLayout } from "./components/layout/ProjectOverviewLayout";
import { WorkspaceLayout } from "./components/layout/WorkspaceLayout";
import { ProjectAccessGuard } from "./components/project/ProjectAccessGuard";
import { ENABLE_CANVAS, ENABLE_MONITOR, ENABLE_PRESENT } from "./config";
import { watchFetchForTimeouts } from "./lib/sessionTimeout";
import { LegacyProjectRedirect } from "./routes/project/LegacyProjectRedirect";
import { NewProjectRedirect } from "./routes/project/NewProjectRedirect";
import { ProjectHomeRoute } from "./routes/project/ProjectHomeRoute";
import { ProjectMonitorRoute } from "./routes/project/ProjectMonitorRoute";
// Tab-based routes - import directly for now to debug
import {
	PortalEditorRedirect,
	ProjectSettingsRedirect,
} from "./routes/project/ProjectRedirects";
import {
	ProjectAccessRoute,
	ProjectConversationsRoute,
	ProjectExportRoute,
	ProjectUploadRoute,
	ProjectUsageRoute,
} from "./routes/project/ProjectRoutes";

// Before the dashboard asks the server anything. A participant has no sign-in to time out,
// so the portal, which never loads this router, leaves the watching out.
watchFetchForTimeouts();

// Lazy-loaded route components
// A project's Brief, its portal editor and Manage's Advanced tab (ECHO-1060).
const ProjectBriefRoute = createLazyNamedRoute(
	() => import("./components/project/brief/ProjectBriefRoute"),
	"ProjectBriefRoute",
);
const PortalEditorRoute = createLazyNamedRoute(
	() => import("./components/project/portal-editor/PortalEditorRoute"),
	"PortalEditorRoute",
);
const ProjectAdvancedRoute = createLazyNamedRoute(
	() => import("./components/project/advanced/ProjectAdvancedRoute"),
	"ProjectAdvancedRoute",
);
const ProjectConversationRoute = createLazyNamedRoute(
	() => import("./routes/project/conversation/ProjectConversationRoute"),
	"ProjectConversationRoute",
);
const ProjectsHomeRoute = createLazyNamedRoute(
	() => import("./routes/project/ProjectsHome"),
	"ProjectsHomeRoute",
);

const LibraryRoute = createLazyNamedRoute(
	() => import("./routes/project/library/LibraryRoute"),
	"LibraryRoute",
);

const SetupLinkRoute = createLazyNamedRoute(
	() => import("./components/organisation/microsoft/setup/LinkPage"),
	"SetupLinkRoute",
);

const LoginRoute = createLazyNamedRoute(
	() => import("./routes/auth/Login"),
	"LoginRoute",
);
const RegisterRoute = createLazyNamedRoute(
	() => import("./routes/auth/Register"),
	"RegisterRoute",
);
const CheckYourEmailRoute = createLazyNamedRoute(
	() => import("./routes/auth/CheckYourEmail"),
	"CheckYourEmailRoute",
);
const VerifyEmailRoute = createLazyNamedRoute(
	() => import("./routes/auth/VerifyEmail"),
	"VerifyEmailRoute",
);
const PasswordResetRoute = createLazyNamedRoute(
	() => import("./routes/auth/PasswordReset"),
	"PasswordResetRoute",
);
const RequestPasswordResetRoute = createLazyNamedRoute(
	() => import("./routes/auth/RequestPasswordReset"),
	"RequestPasswordResetRoute",
);
const ProjectChatRoute = createLazyNamedRoute(
	() => import("./routes/project/chat/ProjectChatRoute"),
	"ProjectChatRoute",
);

const NewChatRoute = createLazyNamedRoute(
	() => import("./routes/project/chat/NewChatRoute"),
	"NewChatRoute",
);

const ProjectReportRoute = createLazyNamedRoute(
	() => import("./routes/project/report/ProjectReportRoute"),
	"ProjectReportRoute",
);
const CanvasRoute = createLazyNamedRoute(
	() => import("./routes/project/canvas/CanvasRoute"),
	"CanvasRoute",
);
const PopcornRoute = createLazyNamedRoute(
	() => import("./routes/project/popcorn/PopcornRoute"),
	"PopcornRoute",
);
const PresentRoute = createLazyNamedRoute(
	() => import("./routes/project/present/PresentRoute"),
	"PresentRoute",
);
const ProjectAnalysisRoute = createLazyNamedRoute(
	() => import("./routes/project/analysis/ProjectAnalysisRoute"),
	"ProjectAnalysisRoute",
);
const AudienceScreenRoute = createLazyNamedRoute(
	() => import("./components/present/AudienceScreen"),
	"AudienceScreenRoute",
);
const MapRoute = createLazyNamedRoute(
	() => import("./routes/project/map/MapRoute"),
	"MapRoute",
);
const DebugPage = createLazyRoute(() => import("./routes/Debug"));
const UserSettingsRoute = createLazyNamedRoute(
	() => import("./routes/settings/UserSettingsRoute"),
	"UserSettingsRoute",
);
const AgentConsentRoute = createLazyNamedRoute(
	() => import("./routes/settings/AgentConsentRoute"),
	"AgentConsentRoute",
);
const ReleaseNotesRoute = createLazyNamedRoute(
	() => import("./routes/ReleaseNotesRoute"),
	"ReleaseNotesRoute",
);
const ProjectAudioRoute = createLazyNamedRoute(
	() => import("./routes/ProjectAudioRoute"),
	"ProjectAudioRoute",
);
const SupportRoute = createLazyNamedRoute(
	() => import("./features/support/SupportRoute"),
	"SupportRoute",
);

const ConnectAgentRoute = createLazyNamedRoute(
	() => import("./routes/agent-access/ConnectAgentRoute"),
	"ConnectAgentRoute",
);
const HostGuidePage = createLazyNamedRoute(
	() => import("./routes/project/HostGuidePage"),
	"HostGuidePage",
);
const OnboardingRoute = createLazyNamedRoute(
	() => import("./routes/onboarding/OnboardingRoute"),
	"OnboardingRoute",
);
const WorkspaceSelectorRoute = createLazyNamedRoute(
	() => import("./routes/workspaces/WorkspaceSelectorRoute"),
	"WorkspaceSelectorRoute",
);
const RootRedirect = createLazyNamedRoute(
	() => import("./routes/workspaces/WorkspaceSelectorRoute"),
	"RootRedirect",
);
const CreateWorkspaceRoute = createLazyNamedRoute(
	() => import("./routes/workspaces/CreateWorkspaceRoute"),
	"CreateWorkspaceRoute",
);
const CreateProjectRoute = createLazyNamedRoute(
	() => import("./routes/project/CreateProjectRoute"),
	"CreateProjectRoute",
);
const WorkspaceSettingsRoute = createLazyNamedRoute(
	() => import("./routes/workspaces/WorkspaceSettingsRoute"),
	"WorkspaceSettingsRoute",
);
const AcceptInviteRoute = createLazyNamedRoute(
	() => import("./routes/invite/AcceptInviteRoute"),
	"AcceptInviteRoute",
);
const MyInvitesRoute = createLazyNamedRoute(
	() => import("./routes/invite/MyInvitesRoute"),
	"MyInvitesRoute",
);
const OrganisationRoute = createLazyNamedRoute(
	() => import("./routes/organisation/OrganisationRoute"),
	"OrganisationRoute",
);
const AdminSettingsRoute = createLazyNamedRoute(
	() => import("./routes/admin/AdminSettingsRoute"),
	"AdminSettingsRoute",
);
// Customer accounts (src/features/accounts). Dashboard only and lazy: pdf.js, the
// signature pad and the cal.com step load with these screens, never with the shell or the
// portal.
const AccountRedirect = createLazyNamedRoute(
	() => import("./features/accounts/customer/AccountRoute"),
	"AccountRedirect",
);
const AccountTasksRoute = createLazyNamedRoute(
	() => import("./features/accounts/customer/AccountRoute"),
	"AccountTasksRoute",
);
const AccountDocumentsRoute = createLazyNamedRoute(
	() => import("./features/accounts/customer/AccountRoute"),
	"AccountDocumentsRoute",
);
const RoomJoinGate = createLazyNamedRoute(
	() => import("./features/accounts/signing/SignGate"),
	"RoomJoinGate",
);
const SignGate = createLazyNamedRoute(
	() => import("./features/accounts/signing/SignGate"),
	"SignGate",
);
const AccountCardRoute = createLazyNamedRoute(
	() => import("./features/accounts/staff/AccountCardRoute"),
	"AccountCardRoute",
);
const NewDemoRoute = createLazyNamedRoute(
	() => import("./features/accounts/staff/NewDemoRoute"),
	"NewDemoRoute",
);
const DemoRoute = createLazyNamedRoute(
	() => import("./features/accounts/staff/DemoRoute"),
	"DemoRoute",
);
const DemoDraftRoute = createLazyNamedRoute(
	() => import("./features/accounts/staff/DemoDraftRoute"),
	"DemoDraftRoute",
);
const AccountPickerRoute = createLazyNamedRoute(
	() => import("./features/accounts/customer/AccountPickerRoute"),
	"AccountPickerRoute",
);
const StaffDocumentRoute = createLazyNamedRoute(
	() => import("./features/accounts/staff/DocumentRoute"),
	"DocumentRoute",
);
const FieldEditorRoute = createLazyNamedRoute(
	() => import("./features/accounts/staff/FieldEditorRoute"),
	"FieldEditorRoute",
);
// Project route children — shared between /projects and /w/:workspaceId/projects
const projectRouteChildren = [
	{
		element: <Navigate to="../home" replace />,
		index: true,
	},
	{
		element: <CreateProjectRoute />,
		path: "new",
	},
	{
		children: [
			{
				children: [
					{
						element: <ProjectHomeRoute />,
						path: "home",
					},
					...(ENABLE_MONITOR
						? [
								{
									element: <ProjectMonitorRoute />,
									path: "monitor",
								},
							]
						: []),
					{
						children: [
							{
								element: <Navigate to="home" replace />,
								index: true,
							},
							{
								// Name, goal, context, key terms and memory (ECHO-1060).
								element: <ProjectBriefRoute />,
								path: "brief",
							},
							{
								// The portal editor: one page per part of the portal, the
								// open option in the address (ECHO-1060).
								children: [
									{
										element: <Navigate to="welcome" replace />,
										index: true,
									},
									{
										element: <PortalEditorRoute />,
										path: ":section/:option?",
									},
								],
								path: "portal",
							},
							{
								// General and the one-page portal editor retired with ECHO-1060:
								// their settings live in Brief, the portal editor and Advanced.
								element: <ProjectSettingsRedirect to="brief" />,
								path: "overview",
							},
							{
								element: <PortalEditorRedirect />,
								path: "portal-editor",
							},
							{
								// "Access" tab — dedicated surface for project sharing,
								// and the list of who can actually see the project.
								element: <ProjectAccessRoute />,
								path: "access",
							},
							{
								// "Usage" tab — dedicated surface for per-project usage.
								element: <ProjectUsageRoute />,
								path: "usage",
							},
							{
								element: <ProjectExportRoute />,
								path: "export",
							},
							{
								// Webhooks, the experimental switch, moving and deleting.
								element: <ProjectAdvancedRoute />,
								path: "advanced",
							},
							{
								// Webhooks moved to Manage, Advanced (ECHO-1060).
								element: <ProjectSettingsRedirect to="advanced" />,
								path: "integrations",
							},
							{
								// /sharing tab retired 2026-04-23 — bookmark redirect
								// now points at the new /access tab.
								element: <Navigate to="../access" replace />,
								path: "sharing",
							},
						],
						element: <ProjectOverviewLayout />,
						path: "",
					},
					{
						element: <NewChatRoute />,
						path: "chats/new",
					},
					{
						element: <ProjectChatRoute />,
						path: "chats/:chatId",
					},
					{
						element: <DebugPage />,
						path: "chats/:chatId/debug",
					},
					{
						children: [
							{
								element: <ProjectConversationRoute />,
								index: true,
							},
							{
								element: <Navigate to=".." replace />,
								path: "overview",
							},
							{
								element: <Navigate to=".." replace />,
								path: "transcript",
							},
							{
								element: <DebugPage />,
								path: "debug",
							},
						],
						path: "conversations/:conversationId",
					},
					...(ENABLE_PRESENT
						? [
								{ element: <PresentRoute />, path: "present" },
								{
									element: <PresentRoute />,
									path: "present/:presentationId/edit",
								},
								{ element: <ProjectAnalysisRoute />, path: "analysis" },
								{ element: <ProjectAnalysisRoute />, path: "analysis/:tab" },
								{
									element: <ProjectAnalysisRoute />,
									path: "analysis/recipes/:recipeId",
								},
								{
									element: (
										<Navigate to="../../present" relative="path" replace />
									),
									path: "library/popcorn",
								},
							]
						: []),
					...(ENABLE_CANVAS
						? [
								{
									children: [
										{
											element: ENABLE_PRESENT ? (
												<Navigate to="../../present" relative="path" replace />
											) : (
												<PopcornRoute />
											),
											path: "popcorn",
										},
										{
											element: <LibraryRoute />,
											index: true,
										},
									],
									element: <ProjectLibraryLayout />,
									path: "library",
								},
							]
						: []),
					{
						element: <ProjectReportRoute />,
						path: "report",
					},
					{
						element: <MapRoute />,
						path: "map",
					},
					...(ENABLE_CANVAS
						? [
								{
									element: <CanvasRoute />,
									path: "canvases/:canvasId",
								},
							]
						: []),
					{
						element: <ProjectConversationsRoute />,
						path: "conversations",
					},
					{
						element: <ProjectUploadRoute />,
						path: "upload",
					},
					{
						element: <DebugPage />,
						path: "debug",
					},
				],
				element: (
					<ProjectAccessGuard>
						<ProjectLayout />
					</ProjectAccessGuard>
				),
			},
		],
		path: ":projectId",
	},
];

export const mainRouter = createBrowserRouter([
	...(ENABLE_PRESENT
		? [
				{
					element: <AudienceScreenRoute />,
					path: "/present/screen/:presentationId",
				},
				{ element: <AudienceScreenRoute />, path: "/present/public/:token" },
			]
		: []),
	{
		children: [
			{
				// Root entry: RootRedirect sends single-org users to their org
				// overview, everyone else to the /o home list.
				element: (
					<Protected>
						<RootRedirect />
					</Protected>
				),
				path: "",
			},
			{
				element: (
					<AuthLayout>
						<LoginRoute />
					</AuthLayout>
				),
				path: "login",
			},
			{
				element: (
					<AuthLayout>
						<RegisterRoute />
					</AuthLayout>
				),
				path: "register",
			},
			{
				element: (
					<AuthLayout>
						<CheckYourEmailRoute />
					</AuthLayout>
				),
				path: "check-your-email",
			},
			{
				element: (
					<AuthLayout>
						<PasswordResetRoute />
					</AuthLayout>
				),
				path: "password-reset",
			},
			{
				element: (
					<AuthLayout>
						<RequestPasswordResetRoute />
					</AuthLayout>
				),
				path: "request-password-reset",
			},
			{
				element: (
					<AuthLayout>
						<VerifyEmailRoute />
					</AuthLayout>
				),
				path: "verify-email",
			},
			{
				// Onboarding - one-time setup after first login
				element: (
					<Protected>
						<OnboardingRoute />
					</Protected>
				),
				path: "onboarding",
			},
			{
				// The Microsoft sign-in setup link — public: the token in its fragment is what
				// the server checks, and the person opening it may have no account.
				element: <SetupLinkRoute />,
				path: "setup",
			},
			{
				// Accept invite — public (email link target). Handles logged-out,
				// logged-in-wrong-email, and logged-in-matching-email states.
				element: <AcceptInviteRoute />,
				path: "invite/accept",
			},
			{
				// My pending invites (authenticated list view with accept/decline)
				element: (
					<Protected>
						<MyInvitesRoute />
					</Protected>
				),
				path: "invites",
			},
			{
				// Request-workspace wizard. Bare /w is retired (home moved to /o)
				// and falls through to the 404; /w/:workspaceId/* is defined below.
				children: [
					{
						element: <CreateWorkspaceRoute />,
						index: true,
					},
				],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "w/new",
			},
			{
				// Bare /o is the home list (organisations); /o/:organisationId is a
				// single org's admin surface.
				children: [
					{
						element: <WorkspaceSelectorRoute />,
						index: true,
					},
					{
						// The customer account's pages; ranked above the splat below. The old
						// single account page now lives on the overview.
						element: <AccountRedirect />,
						path: ":organisationId/account",
					},
					{
						element: <AccountTasksRoute />,
						path: ":organisationId/tasks",
					},
					{
						element: <AccountDocumentsRoute />,
						path: ":organisationId/documents",
					},
					{
						// Splat so tab state lives in the path
						// (/o/:organisationId/:tab) — matches the project-tab pattern.
						// The component parses the trailing segment itself.
						element: <OrganisationRoute />,
						path: ":organisationId/*",
					},
				],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "o",
			},
			{
				// Workspace-scoped projects: /w/:workspaceId/projects/...
				// SINGLE canonical shape — legacy /projects/:projectId is gone.
				children: [
					{
						element: <Navigate to="home" replace />,
						index: true,
					},
					{
						children: [
							{
								element: <ProjectsHomeRoute />,
								path: "home",
							},
							{
								element: <HostGuidePage />,
								path: "projects/:projectId/host-guide",
							},
							{
								// Splat so the tab lives in the path
								// (/w/:workspaceId/settings/:tab). The component parses
								// the trailing segment.
								element: <WorkspaceSettingsRoute />,
								path: "settings/*",
							},
							{
								// Map /w/:workspaceId/members under the same component
								element: <WorkspaceSettingsRoute />,
								path: "members/*",
							},
							{
								children: projectRouteChildren,
								path: "projects",
							},
						],
						element: <BaseLayout />,
					},
				],
				element: (
					<Protected>
						<WorkspaceLayout />
					</Protected>
				),
				path: "w/:workspaceId",
			},
			{
				// Pre-v3 links (bookmarks, emails, ?next) open the project in its workspace.
				element: (
					<Protected>
						<LegacyProjectRedirect />
					</Protected>
				),
				path: "projects",
			},
			{
				// Static link for emails and sites: opens project creation in the
				// person's workspace. Ranked above the :projectId splat.
				element: (
					<Protected>
						<NewProjectRedirect />
					</Protected>
				),
				path: "projects/new",
			},
			{
				element: (
					<Protected>
						<LegacyProjectRedirect />
					</Protected>
				),
				path: "projects/:projectId/*",
			},
			{
				// Signing is one focused screen without the dashboard chrome: a person
				// named to sign may not be a member of the organisation, and it has to
				// work on a phone. SignGate shows a signed-out invitee (?invite=) their
				// invitation and a code sign-in; anyone else signed out goes through
				// /login?next=..., which lands them back here.
				element: <SignGate />,
				path: "o/:organisationId/account/documents/:docId/sign",
			},
			{
				// The data room's invitation: as the signing page, outside the dashboard
				// chrome, with the same code sign-in; accepting lands on the overview.
				element: <RoomJoinGate />,
				path: "o/:organisationId/account/join",
			},
			{
				// OAuth consent step for agent access. The backend redirects the
				// agent's browser here with ?request=<id>, without a language
				// prefix, so this must resolve with :language unset. No sidebar:
				// the page is one decision, then a redirect back to the agent.
				// Protected bounces a logged-out user to /login?next=... and
				// Login honours next, so they land back here.
				element: (
					<Protected>
						<AgentConsentRoute />
					</Protected>
				),
				path: "settings/agents/authorize",
			},
			{
				// Where the email about deleting a project's audio leads. Outside the
				// workspace, so an organisation admin who is not in it can keep the audio.
				children: [{ element: <ProjectAudioRoute />, index: true }],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "audio/:projectId",
			},
			{
				children: [{ element: <ReleaseNotesRoute />, index: true }],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "release-notes",
			},
			{
				// The organisations with account tasks, one card each; once Help's "Tasks".
				children: [{ element: <AccountPickerRoute />, index: true }],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "account",
			},
			{
				children: [{ element: <ConnectAgentRoute />, index: true }],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "connect-agent",
			},
			{
				children: [
					{
						element: <UserSettingsRoute />,
						index: true,
					},
					{
						element: <UserSettingsRoute />,
						path: ":section",
					},
				],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "settings",
			},
			{
				children: [
					{
						// The list keeps its place behind New ticket and an open ticket.
						children: [
							{ index: true },
							// Before :ticketId, so "new" is a page of its own and never read as an id.
							{ path: "new" },
							// SupportRoute draws the ticket itself, so its first open never waits on a lazy chunk.
							{ path: ":ticketId" },
						],
						element: <SupportRoute />,
					},
				],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "support",
			},
			{
				// Staff-only — billing rollup, at-risk watch, partners, upgrades.
				// Client-side guard lives inside AdminSettingsRoute (reads
				// meV2.is_staff); backend /v2/admin/* also gates on is_admin.
				children: [
					{ element: <Navigate to="usage-and-billing" replace />, index: true },
					{ element: <AdminSettingsRoute />, path: ":tab" },
					// The support inbox with a ticket open, inside the same admin page.
					{ element: <AdminSettingsRoute />, path: "support/:ticketId" },
					{ element: <NewDemoRoute />, path: "accounts/new-demo" },
					{ element: <DemoRoute />, path: "accounts/demos/:demoId" },
					{
						element: <DemoDraftRoute />,
						path: "accounts/demos/:demoId/draft/:deckLanguage",
					},
					{ element: <AccountCardRoute />, path: "accounts/:orgId" },
					{
						element: <StaffDocumentRoute />,
						path: "accounts/:orgId/documents/:docId",
					},
					{
						element: <FieldEditorRoute />,
						path: "accounts/:orgId/documents/:docId/fields",
					},
				],
				element: (
					<Protected>
						<BaseLayout />
					</Protected>
				),
				path: "admin",
			},
			{
				element: <ErrorPage />,
				path: "*",
			},
		],
		element: <LanguageLayout />,
		errorElement: <ErrorPage />,
		path: "/:language?",
	},
]);
