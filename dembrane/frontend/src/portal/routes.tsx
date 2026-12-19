import { Navigate, type RouteObject } from "react-router";
import { createLazyNamedRoute } from "@/components/common/LazyRoute";
import { ParticipantConversationAudio } from "./components/conversation/audio/ParticipantConversationAudio";
import { ParticipantConversationText } from "./components/conversation/text/ParticipantConversationText";
import { openLaterScreen } from "./laterScreens";
import { ParticipantErrorPage } from "./layout/ParticipantErrorPage";
import { ParticipantLayout } from "./layout/ParticipantLayout";
import { VersionedScreen } from "./PortalVersion";
import { ParticipantStartRoute } from "./routes/ParticipantStart";

const ParticipantConversationAudioContent = createLazyNamedRoute(
	() => openLaterScreen("talk"),
	"ParticipantConversationAudioContent",
);
const ExploreToTalk = createLazyNamedRoute(
	() => openLaterScreen("talk"),
	"ExploreToTalk",
);
const ClassicAudio = createLazyNamedRoute(
	() => openLaterScreen("classicAudio"),
	"ParticipantConversationAudio",
);
const ClassicTalk = createLazyNamedRoute(
	() => openLaterScreen("classicTalk"),
	"ParticipantConversationAudioContent",
);
const ClassicFinish = createLazyNamedRoute(
	() => openLaterScreen("classicFinish"),
	"ParticipantPostConversation",
);
const ClassicVerify = createLazyNamedRoute(
	() => openLaterScreen("classicVerify"),
	"VerifySelection",
);
const ClassicApprove = createLazyNamedRoute(
	() => openLaterScreen("classicApprove"),
	"VerifyArtefact",
);
const ClassicRefine = createLazyNamedRoute(
	() => openLaterScreen("classicRefine"),
	"RefineSelection",
);
const ReceiptDeck = createLazyNamedRoute(
	() => openLaterScreen("receiptDeck"),
	"ReceiptDeck",
);
const ParticipantPostConversation = createLazyNamedRoute(
	() => openLaterScreen("finish"),
	"ParticipantPostConversation",
);
const ParticipantReport = createLazyNamedRoute(
	() => import("./routes/ParticipantReport"),
	"ParticipantReport",
);
const ParticipantSharedReceipt = createLazyNamedRoute(
	() => import("./routes/ParticipantSharedReceipt"),
	"ParticipantSharedReceipt",
);
const ProjectUnsubscribe = createLazyNamedRoute(
	() => import("./routes/ProjectUnsubscribe"),
	"ProjectUnsubscribe",
);

/**
 * The start screen and recorder load up front. The portal prefetches the project's
 * own conversation screens on idle, keeping the chat client and unused portal
 * version out of a participant's first download.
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
						// Talk: the card deck, with the AI's follow-ups when Explore is on.
						element: (
							<VersionedScreen classic={<ClassicTalk />}>
								<ParticipantConversationAudioContent />
							</VersionedScreen>
						),
						index: true,
					},
					{
						// The retired Explore lens's address, now part of Talk.
						element: <ExploreToTalk />,
						path: "explore",
					},
					{
						// The retired refine screen's address, from portal bundles and bookmarks.
						element: (
							<VersionedScreen classic={<ClassicRefine />}>
								<Navigate to=".." replace />
							</VersionedScreen>
						),
						path: "refine",
					},
					{
						children: [
							{
								element: (
									<VersionedScreen classic={<ClassicVerify />}>
										<ReceiptDeck />
									</VersionedScreen>
								),
								index: true,
							},
							{
								// The old approve screen's address, from portal bundles still open.
								element: (
									<VersionedScreen classic={<ClassicApprove />}>
										<Navigate to=".." replace />
									</VersionedScreen>
								),
								path: "approve",
							},
						],
						path: "verify",
					},
				],
				element: (
					<VersionedScreen classic={<ClassicAudio />}>
						<ParticipantConversationAudio />
					</VersionedScreen>
				),
				path: "conversation/:conversationId",
			},
			{
				element: <ParticipantConversationText />,
				path: "conversation/:conversationId/text",
			},
			{
				element: (
					<VersionedScreen classic={<ClassicFinish />}>
						<ParticipantPostConversation />
					</VersionedScreen>
				),
				path: "conversation/:conversationId/finish",
			},
			{
				element: <ParticipantReport />,
				path: "report",
			},
			{
				// A read-only receipt behind a share link; the token is in `?k=`, never the path.
				element: <ParticipantSharedReceipt />,
				path: "receipt",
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
