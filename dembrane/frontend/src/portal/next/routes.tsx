import { Navigate, type RouteObject } from "react-router";
import { createLazyNamedRoute } from "@/components/common/LazyRoute";
import { ParticipantConversationAudioContent } from "@/portal/components/conversation/audio/ParticipantConversationAudioContent";
import { ParticipantConversationText } from "@/portal/components/conversation/text/ParticipantConversationText";
import { openLaterScreen } from "@/portal/laterScreens";
import { ParticipantErrorPage } from "@/portal/layout/ParticipantErrorPage";
import { ParticipantLayout } from "@/portal/layout/ParticipantLayout";
import { ParticipantConversationAudio } from "./components/conversation/audio/ParticipantConversationAudio";
import { VerifySelection } from "./components/verify/VerifySelection";
import { ParticipantStartRoute } from "./routes/ParticipantStart";

const RefineSelection = createLazyNamedRoute(
	() => openLaterScreen("refine"),
	"RefineSelection",
);
const Verify = createLazyNamedRoute(() => openLaterScreen("verify"), "Verify");
const VerifyArtefact = createLazyNamedRoute(
	() => openLaterScreen("verifyArtefact"),
	"VerifyArtefact",
);
const ParticipantPostConversation = createLazyNamedRoute(
	() => openLaterScreen("finish"),
	"ParticipantPostConversation",
);
const ParticipantReport = createLazyNamedRoute(
	() => import("@/portal/routes/ParticipantReport"),
	"ParticipantReport",
);
const ProjectUnsubscribe = createLazyNamedRoute(
	() => import("@/portal/routes/ProjectUnsubscribe"),
	"ProjectUnsubscribe",
);

/**
 * The whole portal behind the WEB_PORTAL_NEXT flag (PORTAL_NEXT in config.ts). A screen
 * lives in src/portal/next only once it differs from today's; every other screen, and the
 * outbox that keeps audio on the device, is shared with src/portal. Once this version is on
 * everywhere, its files replace their namesakes there. See ../STATE_MACHINES.md.
 */
export const participantRoutes: RouteObject[] = [
	{
		children: [
			{
				element: <Navigate to="start" />,
				path: "",
			},
			{
				element: <ParticipantStartRoute />,
				path: "start",
			},
			{
				// The portal editor's preview address (ECHO-1060). Inside the dashboard's frame
				// main.tsx draws the preview instead of this router; opened any other way it is
				// the start screen, and preview mode does nothing.
				element: <Navigate to="../start" replace />,
				path: "preview",
			},
			{
				children: [
					{
						element: <ParticipantConversationAudioContent />,
						index: true,
					},
					{
						element: <RefineSelection />,
						path: "refine",
					},
					{
						children: [
							{
								element: <VerifySelection />,
								index: true,
							},
							{
								element: <VerifyArtefact />,
								path: "approve",
							},
						],
						element: <Verify />,
						path: "verify",
					},
				],
				element: <ParticipantConversationAudio />,
				path: "conversation/:conversationId",
			},
			{
				element: <ParticipantConversationText />,
				path: "conversation/:conversationId/text",
			},
			{
				element: <ParticipantPostConversation />,
				path: "conversation/:conversationId/finish",
			},
			{
				element: <ParticipantReport />,
				path: "report",
			},
			{
				element: <ProjectUnsubscribe />,
				path: "unsubscribe",
			},
			{
				element: <ParticipantErrorPage />,
				path: "*",
			},
		],
		element: <ParticipantLayout />,
		errorElement: <ParticipantErrorPage />,
		path: "/:language?/:projectId",
	},
];
