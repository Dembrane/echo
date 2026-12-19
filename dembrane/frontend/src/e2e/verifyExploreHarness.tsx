import "@mantine/core/styles.css";
import "@/index.css";

import { MantineProvider } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { IconContext } from "@phosphor-icons/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider, useParams } from "react-router";
import { Toaster } from "@/components/common/Toaster";
import { I18nProvider } from "@/components/layout/I18nProvider";
import { useSettingsCatalog } from "@/components/project/portal-editor/i18n";
import { PortalSectionEditor } from "@/components/project/portal-editor/PortalSectionEditor/PortalSectionEditor";
import {
	isSectionKey,
	portalDefaults,
} from "@/components/project/portal-editor/portalForm";
import { buildPreviewMessage } from "@/components/project/portal-editor/preview/buildPreviewMessage";
import { ADMIN_BASE_URL } from "@/config";
import { AppPreferencesProvider } from "@/hooks/useAppPreferences";
import {
	WorkspaceContext,
	type WorkspaceContextValue,
} from "@/hooks/useWorkspace";
import { DEFAULT_RECEIPT_TEMPLATE } from "@/lib/receiptTemplate";
import { serializeTalkCards } from "@/lib/talkCards";
import { StopRecordingConfirmationModal } from "@/portal/components/conversation/audio/StopRecordingConfirmationModal";
import { ReceiptDeck } from "@/portal/components/verify/ReceiptDeck";
import {
	answerRequests,
	PREVIEW_CONVERSATION_ID,
	seedPreview,
} from "@/portal/preview/fixtures";
import {
	FinishScreen,
	RecordingScreen,
	VerifyDeckContext,
	VerifyDeckScreen,
} from "@/portal/preview/PreviewScreens";
import { ProjectConversationRoute } from "@/routes/project/conversation/ProjectConversationRoute";
import { cssVariablesResolver, theme } from "@/theme";

// The participant's recording frame (Agenda, Talk and Verify), Verify deck and Now paused menu, and
// the portal editor's Verify and Explore sections (ECHO-1052), outside the app shell, for
// screenshots and for clicking through with HMR. ?view= picks the state (frame, deck,
// reminder, editor, history), ?section= the editor's page (welcome, privacy, explore, verify,
// finish; verify by default) and ?option= its open option, ?modes=
// the project's Explore and Verify switches for the frame (both, verify, explore, none),
// ?card=popcorn opens the deck on a popcorn instead of the summary, and ?lang= the
// language; the data is seeded here, the spec answers anything else.
const params = new URLSearchParams(window.location.search);
const view = params.get("view") ?? "frame";
const modes = params.get("modes") ?? "both";
const lang = params.get("lang") ?? "en-US";
const popcorn = params.get("card") === "popcorn";
const nl = lang === "nl-NL";

const LABELS: Record<string, [string, string]> = {
	actions: ["Decisions and actions", "Besluiten en acties"],
	agreements: ["Table check", "Tafelcheck"],
	disagreements: ["Differences", "Verschillen"],
	gems: ["Ideas worth keeping", "Ideeën om te bewaren"],
	heard: ["What we heard", "Wat we hoorden"],
	moments: ["Turning points", "Kantelpunten"],
	truths: ["Hard points", "Lastige punten"],
};
const topic = (key: string) => ({
	is_custom: false,
	key,
	translations: {
		"en-US": { label: LABELS[key]?.[0] ?? key },
		"nl-NL": { label: LABELS[key]?.[1] ?? key },
	},
});
const custom = {
	is_custom: true,
	key: "our-question-1a2b3c4d",
	translations: {
		"en-US": { label: "What should the council hear first?" },
		"nl-NL": { label: "Wat moet de gemeente als eerste horen?" },
	},
};
const allTopics = [
	"agreements",
	"disagreements",
	"actions",
	"gems",
	"truths",
	"heard",
	"moments",
].map(topic);

const switches = {
	is_get_reply_enabled: modes === "both" || modes === "explore",
	is_verify_enabled: modes === "both" || modes === "verify",
};

// With Explore on, a sample AI follow-up comes after the host's three cards (Card 5).
const followUp = switches.is_get_reply_enabled
	? nl
		? "Je noemde het Kastanjeplein. Wat zou daar het eerst moeten veranderen?"
		: "You mentioned Kastanjeplein. What should change there first?"
	: undefined;

const queryClient = new QueryClient({
	defaultOptions: {
		queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
	},
});
queryClient.setQueryData(["verify", "topics", "p1"], {
	available_topics: [...allTopics, custom],
	selected_topics: ["agreements", "disagreements", "actions", "heard"],
});
queryClient.setQueryData(["v2", "me"], { is_staff: false });
const clientManaged = {
	legal_basis: "client-managed",
	privacy_policy_url: null,
	source: "system",
};
queryClient.setQueryData(["projects", "p1", "legal"], {
	_legal: {
		effective: clientManaged,
		inherited: clientManaged,
		organiser_name: null,
	},
	legal_basis: null,
	privacy_policy_url: null,
});

const workspace = {
	id: "w1",
	is_default: true,
	logo_url: null,
	member_count: 1,
	name: "Sam's workspace",
	org_id: "o1",
	org_logo_url: null,
	org_name: "Sam's organisation",
	project_count: 1,
	role: "owner",
	tier: "innovator",
};
const context: WorkspaceContextValue = {
	clearWorkspace: () => {},
	isError: false,
	isLoading: false,
	refetch: () => {},
	setWorkspace: () => {},
	workspace,
	workspaceId: "w1",
	workspaceName: workspace.name,
	workspaces: [workspace],
};

const editorProject = {
	default_conversation_ask_for_participant_email: false,
	default_conversation_ask_for_participant_name: true,
	// The host's own Talk cards, after Card 1 (how to record).
	default_conversation_description: serializeTalkCards(
		nl
			? [
					"Wat gaat er goed in Lindenwijk?",
					"Wat zou je morgen veranderen aan het Kastanjeplein?",
					"Op welke plek in de buurt blijf je terugkomen, en wat maakt die plek anders dan de rest?",
				]
			: [
					"What works well in Lindenwijk today?",
					"What would you change on Kastanjeplein tomorrow?",
					"Which spot in the neighbourhood do you keep coming back to, and what makes it feel different from the rest?",
				],
	),
	default_conversation_finish_text: "",
	default_conversation_title: "",
	default_conversation_transcript_prompt: "Lindenwijk, Kastanjeplein",
	default_conversation_tutorial_slug: "none",
	get_reply_mode: "summarize",
	get_reply_prompt: "",
	id: "p1",
	is_card_portal_enabled: true,
	is_get_reply_cross_pollination_enabled: true,
	is_get_reply_enabled: true,
	is_project_notification_subscription_allowed: false,
	is_verify_enabled: true,
	is_verify_on_finish_enabled: true,
	language: nl ? "nl" : "en",
	name: nl ? "Toekomst van Lindenwijk" : "The future of Lindenwijk",
	tags: [],
	updated_at: "2026-11-10T09:00:00Z",
};

// ECHO-1060: the editor's pages at their own address, as in the app, so stepping through
// the options moves the address and the editor follows it. Saves answer here with the
// saved values, so the page works without the API.
const Editor = () => {
	const { section, option } = useParams();
	const ready = useSettingsCatalog();
	if (!ready || !isSectionKey(section)) return null;
	return (
		<PortalSectionEditor
			key={section}
			section={section}
			option={option}
			readOnly={false}
			tags={[]}
			project={{ ...editorProject, workspace_id: "w1" } as never}
			verificationTopics={{
				available_topics: [...allTopics, custom],
				selected_topics: ["agreements", "actions"],
			}}
		/>
	);
};
// The live preview frame takes messages only from the dashboard's origin (ADMIN_BASE_URL,
// :5173 locally) and answers only to it. Here the harness and the frame share one origin,
// so the harness carries both ways itself, as the dashboard would: what the frame sends
// the dashboard arrives here from the frame, and what this page sends the frame arrives
// from the dashboard. Only on this page; the portal's own checks stay as they are.
const relayPreview = () => {
	const dashboard = new URL(ADMIN_BASE_URL).origin;
	const post = window.postMessage.bind(window);
	window.postMessage = ((
		data: unknown,
		target?: string | WindowPostMessageOptions,
	) => {
		const frame = document.querySelector("iframe")?.contentWindow;
		if (target !== dashboard || !frame) return post(data, target as string);
		frame.postMessage = ((message: unknown) =>
			frame.dispatchEvent(
				new MessageEvent("message", {
					data: message,
					origin: dashboard,
					source: window,
				}),
			)) as typeof frame.postMessage;
		window.dispatchEvent(
			new MessageEvent("message", {
				data,
				origin: window.location.origin,
				source: frame,
			}),
		);
	}) as typeof window.postMessage;
};

if (view === "editor") {
	relayPreview();
	const fetchApi = window.fetch.bind(window);
	// A save answers with the saved project; the refetch after it reads the seeded legal basis.
	window.fetch = (input, init) => {
		const url = String(input);
		if (init?.method === "PATCH" && url.includes("/v2/bff/projects/"))
			return Promise.resolve(
				Response.json({
					...editorProject,
					...JSON.parse(String(init.body ?? "{}")),
				}),
			);
		if (url.includes("/v2/projects/p1/bff"))
			return Promise.resolve(
				Response.json(queryClient.getQueryData(["projects", "p1", "legal"])),
			);
		return fetchApi(input, init);
	};
}

const Reminder = () => (
	<StopRecordingConfirmationModal
		opened
		close={() => {}}
		isStopping={false}
		handleConfirmFinish={() => {}}
		handleResume={() => {}}
		handleSwitchToText={() => {}}
		showVerifyOnFinish
		handleSkipVerification={() => {}}
		handleVerify={() => {}}
	/>
);

// The recording frame (the host preview's recording screen, built from the frame kit) and
// the Verify deck in it, on a made-up receipt opened on its summary card, answered in the
// page as the portal preview answers it: nothing is sent.
if (view === "frame" || view === "deck") {
	seedPreview(
		queryClient,
		"p1",
		buildPreviewMessage({
			highlight:
				view !== "deck" ? null : popcorn ? "verify-moments" : "verify-summary",
			legal: null,
			screen: view === "deck" ? "verify-deck" : "recording",
			tags: [],
			topics: {
				available_topics: allTopics,
				selected_topics: ["agreements", "actions"],
			},
			values: {
				...portalDefaults(editorProject as never, ["agreements", "actions"]),
				...(view === "frame" ? switches : {}),
				...(popcorn
					? {
							receipt_template: {
								...DEFAULT_RECEIPT_TEMPLATE,
								popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
							},
						}
					: {}),
				language: nl ? "nl" : "en",
			},
		}),
	);
	answerRequests(queryClient, "p1");
}
const Deck = () => (
	<VerifyDeckContext.Provider value={{ key: "deck" }}>
		<VerifyDeckScreen />
	</VerifyDeckContext.Provider>
);

const element = (() => {
	// The deck's Talk lens leads back to the recording frame.
	if (view === "frame" || view === "deck")
		return <RecordingScreen followUp={followUp} />;
	return <Reminder />;
})();

const router = createMemoryRouter(
	[
		{
			element:
				view === "frame" || view === "deck" ? (
					element
				) : (
					<main
						style={{
							margin: "0 auto",
							maxWidth: 672,
							padding: "0 16px",
						}}
					>
						{element}
					</main>
				),
			path: "/:language/:projectId/conversation/:conversationId/*",
		},
		{
			element: <FinishScreen />,
			path: "/:language/:projectId/conversation/:conversationId/finish",
		},
		{
			children: [{ element: <ReceiptDeck />, index: true }],
			element: <Deck />,
			path: "/:language/:projectId/conversation/:conversationId/verify",
		},
		{
			element: (
				<main style={{ margin: "0 auto", maxWidth: 1280, padding: 24 }}>
					<Editor />
				</main>
			),
			path: "/:language/w/:workspaceId/projects/:projectId/portal/:section/:option?",
		},
		{
			element: <ProjectConversationRoute />,
			path: "/:language/w/:workspaceId/projects/:projectId/conversations/:conversationId",
		},
		{ element: <div data-testid="harness-landed" />, path: "*" },
	],
	{
		initialEntries: [
			view === "history"
				? `/${lang}/w/w1/projects/p1/conversations/c1`
				: view === "editor"
					? `/${lang}/w/w1/projects/p1/portal/${params.get("section") ?? "verify"}/${params.get("option") ?? ""}`
					: view === "deck"
						? `/${lang}/p1/conversation/${PREVIEW_CONVERSATION_ID}/verify`
						: `/${lang}/p1/conversation/${PREVIEW_CONVERSATION_ID}`,
		],
	},
);

createRoot(document.getElementById("root") as HTMLElement).render(
	<QueryClientProvider client={queryClient}>
		<MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver}>
			<IconContext.Provider value={{ weight: "light" }}>
				<AppPreferencesProvider>
					<WorkspaceContext.Provider value={context}>
						<I18nProvider>
							<ModalsProvider>
								<RouterProvider router={router} />
								<Toaster />
							</ModalsProvider>
						</I18nProvider>
					</WorkspaceContext.Provider>
				</AppPreferencesProvider>
			</IconContext.Provider>
		</MantineProvider>
	</QueryClientProvider>,
);
