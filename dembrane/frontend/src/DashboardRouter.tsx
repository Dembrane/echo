import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Container,
	Group,
	Loader,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import {
	Certificate,
	CheckCircle,
	Prohibit,
	Warning,
} from "@phosphor-icons/react";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import {
	createBrowserRouter,
	Navigate,
	useLocation,
	useParams,
} from "react-router";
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
import {
	API_BASE_URL,
	ENABLE_CANVAS,
	ENABLE_MONITOR,
	ENABLE_PRESENT,
} from "./config";
import { StaffI18n } from "./features/staff/i18n";
import { resolveAdminToStaffPath } from "./features/staff/shell/navConfig";
import { useV2Me } from "./hooks/useV2Me";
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
const PublicUnsubscribePage = createLazyNamedRoute(
	() => import("./features/account/PublicUnsubscribePage"),
	"PublicUnsubscribePage",
);

interface PublicCertificateRecord {
	readonly certificateCode: string;
	readonly status: "active" | "expired" | "revoked" | "unknown";
	readonly holderName: string | null;
	readonly offeringTitle: string | null;
	readonly organisationName: string | null;
	readonly issuedAt: string | null;
	readonly expiresAt: string | null;
	readonly revokedAt: string | null;
}

const VERIFY_CANVAS = {
	background: "var(--app-background)",
	minHeight: "100vh",
	paddingBottom: "32px",
	paddingTop: "32px",
} as const;

const VERIFY_CARD = {
	background: "var(--app-surface)",
	borderBottom: "1px solid var(--app-quiet)",
	borderTop: "1px solid var(--app-quiet)",
} as const;

const VERIFY_HAIRLINE = { borderTop: "1px solid var(--app-quiet)" } as const;

const VERIFY_MONO = {
	fontFamily: "var(--mantine-font-family-monospace)",
} as const;

const VERIFY_TABULAR = { fontVariantNumeric: "tabular-nums" } as const;

function readStringField(
	record: Record<string, unknown>,
	keys: readonly string[],
): string | null {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) {
			return value.trim();
		}
	}
	return null;
}

function parseCertificateResponse(
	raw: unknown,
	fallbackCode: string,
): PublicCertificateRecord | null {
	if (!raw || typeof raw !== "object") return null;
	const root = raw as Record<string, unknown>;
	const nested =
		root.certificate && typeof root.certificate === "object"
			? (root.certificate as Record<string, unknown>)
			: root;

	const rawStatus = readStringField(nested, ["status"])?.toLowerCase() ?? "";
	const expiresAt = readStringField(nested, ["expires_at", "expiresAt"]);
	const revokedAt = readStringField(nested, ["revoked_at", "revokedAt"]);
	const isExpiredByDate =
		expiresAt !== null &&
		!Number.isNaN(new Date(expiresAt).getTime()) &&
		new Date(expiresAt).getTime() < Date.now();

	let status: PublicCertificateRecord["status"] = "unknown";
	if (rawStatus === "revoked" || revokedAt) {
		status = "revoked";
	} else if (rawStatus === "expired" || isExpiredByDate) {
		status = "expired";
	} else if (
		rawStatus === "active" ||
		rawStatus === "valid" ||
		rawStatus === "completed" ||
		root.valid === true
	) {
		status = "active";
	}

	return {
		certificateCode:
			readStringField(nested, [
				"certificate_code",
				"certificateCode",
				"code",
			]) ?? fallbackCode,
		expiresAt,
		holderName: readStringField(nested, [
			"practitioner_name",
			"practitionerName",
			"holder_name",
			"holderName",
			"user_name",
			"userName",
			"name",
		]),
		issuedAt: readStringField(nested, [
			"issued_at",
			"issuedAt",
			"completed_at",
			"completedAt",
		]),
		offeringTitle: readStringField(nested, [
			"offering_title",
			"offeringTitle",
			"training_title",
			"trainingTitle",
			"training_name",
			"trainingName",
			"title",
		]),
		organisationName: readStringField(nested, [
			"org_name",
			"orgName",
			"originating_org_name",
			"organisation_name",
		]),
		revokedAt,
		status,
	};
}

function formatVerifyDate(iso: string | null): string {
	if (!iso) return "-";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
		parsed,
	);
}

function PublicCertificateVerifyRoute() {
	const { code } = useParams<{ code: string }>();
	const trimmedCode = code?.trim() ?? "";

	const [loading, setLoading] = useState(true);
	const [certificate, setCertificate] =
		useState<PublicCertificateRecord | null>(null);
	const [notFound, setNotFound] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const abortRef = useRef<AbortController | null>(null);

	const loadCertificate = useCallback(() => {
		abortRef.current?.abort();
		if (!trimmedCode) {
			setLoading(false);
			setNotFound(true);
			setCertificate(null);
			setErrorMsg(null);
			return;
		}
		const controller = new AbortController();
		abortRef.current = controller;
		setLoading(true);
		setNotFound(false);
		setErrorMsg(null);
		setCertificate(null);

		fetch(
			`${API_BASE_URL}/v2/public/certificates/${encodeURIComponent(trimmedCode)}`,
			{
				method: "GET",
				signal: controller.signal,
			},
		)
			.then(async (res) => {
				if (res.status === 404) {
					setNotFound(true);
					setLoading(false);
					return;
				}
				if (!res.ok) {
					throw new Error(
						t`Could not verify this certificate right now. Please try again later.`,
					);
				}
				const json: unknown = await res.json();
				const parsed = parseCertificateResponse(json, trimmedCode);
				if (!parsed) {
					setNotFound(true);
				} else {
					setCertificate(parsed);
				}
				setLoading(false);
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				setErrorMsg(
					err instanceof Error
						? err.message
						: t`Could not verify this certificate right now.`,
				);
				setLoading(false);
			});
	}, [trimmedCode]);

	useEffect(() => {
		loadCertificate();
		return () => abortRef.current?.abort();
	}, [loadCertificate]);

	const statusMeta =
		certificate?.status === "active"
			? {
					color: "green",
					icon: <CheckCircle size={20} weight="light" />,
					label: t`Verified active`,
				}
			: certificate?.status === "revoked"
				? {
						color: "red",
						icon: <Prohibit size={20} weight="light" />,
						label: t`Revoked`,
					}
				: certificate?.status === "expired"
					? {
							color: "gray",
							icon: <Warning size={20} weight="light" />,
							label: t`Expired`,
						}
					: {
							color: "gray",
							icon: <Certificate size={20} weight="light" />,
							label: t`Recorded`,
						};

	return (
		<Box style={VERIFY_CANVAS}>
			<Container size="sm">
				<Stack gap="lg">
					<Group gap="xs" align="center">
						<Certificate size={20} weight="light" />
						<Text size="md">
							<b>dembrane</b>
						</Text>
					</Group>

					<Box p="xl" style={VERIFY_CARD}>
						{loading ? (
							<Group gap="sm">
								<Loader size="xs" />
								<Text size="sm" c="dimmed">
									<Trans>Verifying certificate...</Trans>
								</Text>
							</Group>
						) : errorMsg ? (
							<Stack gap="md">
								<Title order={2}>
									<Trans>Certificate verification</Trans>
								</Title>
								<Alert color="red" icon={<Warning size={16} weight="light" />}>
									<Text size="sm">{errorMsg}</Text>
								</Alert>
								<Group>
									<Button variant="default" size="xs" onClick={loadCertificate}>
										<Trans>Try again</Trans>
									</Button>
								</Group>
							</Stack>
						) : notFound || !certificate ? (
							<Stack gap="md">
								<Title order={2}>
									<Trans>Certificate not found</Trans>
								</Title>
								<Text size="sm" c="dimmed">
									<Trans>
										We could not find an active dembrane facilitator certificate
										matching code{" "}
										<Text span style={VERIFY_MONO}>
											{trimmedCode || "-"}
										</Text>
										.
									</Trans>
								</Text>
								<Box pt="md" style={VERIFY_HAIRLINE}>
									<Text size="xs" c="dimmed">
										<Trans>
											If you believe this credential should be listed, check the
											code and try again or contact support@dembrane.com.
										</Trans>
									</Text>
								</Box>
							</Stack>
						) : (
							<Stack gap="lg">
								<Group justify="space-between" align="center" wrap="wrap">
									<Group gap="xs" align="center">
										{statusMeta.icon}
										<Title order={2}>
											<Trans>Certificate verification</Trans>
										</Title>
									</Group>
									<Badge size="sm" variant="light" color={statusMeta.color}>
										{statusMeta.label}
									</Badge>
								</Group>

								<Stack gap="sm" pt="md" style={VERIFY_HAIRLINE}>
									<Group justify="space-between" wrap="wrap" gap="xs">
										<Text size="sm" c="dimmed">
											<Trans>Certificate code</Trans>
										</Text>
										<Text size="sm" style={VERIFY_MONO}>
											<b>{certificate.certificateCode}</b>
										</Text>
									</Group>
									{certificate.holderName && (
										<Group justify="space-between" wrap="wrap" gap="xs">
											<Text size="sm" c="dimmed">
												<Trans>Certified host</Trans>
											</Text>
											<Text size="sm">
												<b>{certificate.holderName}</b>
											</Text>
										</Group>
									)}
									{certificate.offeringTitle && (
										<Group justify="space-between" wrap="wrap" gap="xs">
											<Text size="sm" c="dimmed">
												<Trans>Credential</Trans>
											</Text>
											<Text size="sm">{certificate.offeringTitle}</Text>
										</Group>
									)}
									{certificate.organisationName && (
										<Group justify="space-between" wrap="wrap" gap="xs">
											<Text size="sm" c="dimmed">
												<Trans>Originating organisation</Trans>
											</Text>
											<Text size="sm">{certificate.organisationName}</Text>
										</Group>
									)}
									<Group justify="space-between" wrap="wrap" gap="xs">
										<Text size="sm" c="dimmed">
											<Trans>Issued</Trans>
										</Text>
										<Text size="sm" style={VERIFY_TABULAR}>
											{formatVerifyDate(certificate.issuedAt)}
										</Text>
									</Group>
									<Group justify="space-between" wrap="wrap" gap="xs">
										<Text size="sm" c="dimmed">
											<Trans>Valid until</Trans>
										</Text>
										<Text size="sm" style={VERIFY_TABULAR}>
											{formatVerifyDate(certificate.expiresAt)}
										</Text>
									</Group>
								</Stack>

								<Box pt="md" style={VERIFY_HAIRLINE}>
									<Text size="xs" c="dimmed">
										<Trans>
											dembrane facilitator credentials are portable across
											organisations for the duration of their validity window.
										</Trans>
									</Text>
								</Box>
							</Stack>
						)}
					</Box>
				</Stack>
			</Container>
		</Box>
	);
}
const AgentConsentRoute = createLazyNamedRoute(
	() => import("./routes/settings/AgentConsentRoute"),
	"AgentConsentRoute",
);
const ReleaseNotesRoute = createLazyNamedRoute(
	() => import("./routes/ReleaseNotesRoute"),
	"ReleaseNotesRoute",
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
const LazyStaffCommandPalette = lazy(() =>
	import("@/features/staff/shell/StaffCommandPalette").then((m) => ({
		default: m.StaffCommandPalette,
	})),
);

const StaffAdminChrome = () => {
	const { data: me } = useV2Me();
	if (me?.is_staff !== true) return null;
	return (
		<StaffI18n fallback={null}>
			<Suspense fallback={null}>
				<LazyStaffCommandPalette />
			</Suspense>
		</StaffI18n>
	);
};

const AdminToStaffRedirect = () => {
	const { language } = useParams();
	const { pathname, search, hash } = useLocation();
	const prefix = language ? `/${language}` : "";
	const target = resolveAdminToStaffPath(pathname, search, hash);
	return <Navigate to={`${prefix}${target}`} replace />;
};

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
const SalesDataRoomPage = createLazyNamedRoute(
	() => import("./features/accounts/customer/dataroom/SalesDataRoomPage"),
	"SalesDataRoomPage",
);
const PublicShareResourcePage = createLazyNamedRoute(
	() => import("./features/accounts/customer/dataroom/PublicShareResourcePage"),
	"PublicShareResourcePage",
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
						element: <SalesDataRoomPage />,
						path: ":organisationId/room",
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
				// A document forwarded from a data room: no sign-in, no dashboard chrome.
				element: <PublicShareResourcePage />,
				path: "r/:shareToken",
			},
			{
				// Safe-Links-proof public email unsubscribe confirmation page: no sign-in, no dashboard chrome.
				element: <PublicUnsubscribePage />,
				path: "unsubscribe/:token",
			},
			{
				// Public portable practitioner certificate verification: resolves both /verify/:code and /:language/verify/:code.
				element: <PublicCertificateVerifyRoute />,
				path: "verify/:code",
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
				// Staff-only: billing rollup, at-risk watch, partners, upgrades.
				// Client-side guard lives inside AdminSettingsRoute (reads
				// the current grants). The API authorises each request separately.
				children: [
					{ element: <Navigate to="overview" replace />, index: true },
					{ element: <AdminSettingsRoute />, path: ":tab" },
					// Operational workflow views (/staff/workflows/sales, gtm, renewals, accounting, analytics, access).
					{ element: <Navigate to="sales" replace />, path: "workflows" },
					{ element: <AdminSettingsRoute />, path: "workflows/:workflow" },
					// Object table views (/staff/objects/tickets, campaigns, policies, automations, ...).
					{
						element: <Navigate to="../organisations" replace />,
						path: "objects",
					},
					{ element: <AdminSettingsRoute />, path: "objects/:object" },
					// The support inbox with a ticket open, inside the same staff page.
					{ element: <AdminSettingsRoute />, path: "support/:ticketId" },
					// Record pages, inside the same staff page until each gets its own.
					{ element: <AdminSettingsRoute />, path: "people/:personId" },
					{ element: <AdminSettingsRoute />, path: "deals/:dealId" },
					{ element: <AdminSettingsRoute />, path: "partners/:partnerOrgId" },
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
						<StaffAdminChrome />
					</Protected>
				),
				path: "staff",
			},
			{
				element: <AdminToStaffRedirect />,
				path: "admin",
			},
			{
				element: <AdminToStaffRedirect />,
				path: "admin/*",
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
