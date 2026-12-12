import "@mantine/core/styles.css";
import "@/index.css";
import { Group, MantineProvider, Stack, Title } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider, useParams } from "react-router";
import { Toaster } from "@/components/common/Toaster";
import { I18nProvider } from "@/components/layout/I18nProvider";
import { PageContainer } from "@/components/layout/PageContainer";
import { API_BASE_URL } from "@/config";
import {
	ACTORS,
	fixtureActor,
	roomInviteToken,
} from "@/features/accounts/api/fixtureRoom";
import * as fx from "@/features/accounts/contract/fixtures.gen";
import {
	AccountDocumentsRoute,
	AccountOverviewContact,
	AccountOverviewCorner,
	AccountOverviewRoom,
	AccountOverviewWork,
	AccountTasksRoute,
} from "@/features/accounts/customer/AccountRoute";
import { AccountsI18n } from "@/features/accounts/i18n";
import { RoomJoinGate, SignGate } from "@/features/accounts/signing/SignGate";
import { SignRoute } from "@/features/accounts/signing/SignRoute";
import { AccountCardRoute } from "@/features/accounts/staff/AccountCardRoute";
import { DemoRoute } from "@/features/accounts/staff/DemoRoute";
import { DocumentRoute } from "@/features/accounts/staff/DocumentRoute";
import { NewDemoRoute } from "@/features/accounts/staff/NewDemoRoute";
import { storeLanguage } from "@/lib/language";
import { cssVariablesResolver, theme } from "@/theme";
import { inEnglish } from "./accountFixturesEnglish";

// The customer account pages on the fixture backend (VITE_ACCOUNTS_FIXTURES=1), outside
// the signed-in shell, for screenshots. ?path= picks the route; ?as=admin|billing|
// colleague|member|invitee who is looking (fixtureRoom.ts); ?room=empty|typical|crowded|
// unfilled how full the room is; ?visit=0|1|3 the labels a colleague was given. The join
// page (a path ending in /account/join) takes the invitation's real token from
// ?join=open|accepted|closed: Noor's waiting invitation, Sam's taken up, Noor's lapsed.
// The staff demo screens are here too: /en-US/staff/accounts/new-demo, which goes on to
// /en-US/staff/accounts/demos/:demoId when the form is sent. Two drafts in an organisation
// whose publish with the email on is refused open directly by their ids in
// PUBLISH_REFUSALS (fixtureBackend.ts): one whose contact left the organisation, one
// whose organisation was deleted.
// A signing path with ?invite= opens the signer's invitation page (SignGate), signed out.
const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: false } },
});
const search = new URLSearchParams(window.location.search);
const join = search.get("join");
const tokenOf = (email: string) => {
	const p = fx.roomPage.people.find((x) => x.email === email);
	return roomInviteToken({
		access_granted_at: p?.invited_at ?? null,
		id: p?.id ?? "",
	});
};
const given =
	search.get("path") ?? "/en-US/o/5f1a2b3c-0d4e-4f60-8a71-92b3c4d5e6f7/tasks";
const path =
	join && given.endsWith("/account/join")
		? `${given}?invite=${tokenOf(
				join === "accepted"
					? "sam@example-town.example"
					: "noor@example-town.example",
			)}`
		: given;

if (path.split("/")[1]?.startsWith("en"))
	for (const v of Object.values(fx)) inEnglish(v);
// The harness's language provider sits outside the router, so the address's language is
// stored first, as choosing it in the app would.
storeLanguage(path.split("/")[1] ?? "en-US");
// The staff card asks who is looking; the harness answers "staff".
if (path.includes("/staff/") || path.includes("/admin/")) {
	const readOnly = search.get("access") === "accounts-reader";
	const viewer = {
		directus_user_id: "staff",
		display_name: "Staff",
		email: "staff@dembrane.com",
		is_staff: true,
		staff_policies: readOnly
			? ["staff:accounts"]
			: ["staff:accounts", "staff:support_join"],
		staff_read_only: readOnly ? ["staff:accounts"] : [],
	};
	queryClient.setQueryData(["v2", "me"], viewer);
	// Staff pages recheck the session on entry and when the tab regains focus.
	const realFetch = window.fetch.bind(window);
	window.fetch = (url, init) =>
		String(url) === `${API_BASE_URL}/v2/me`
			? search.get("access") === "session"
				? realFetch("/e2e/staff-session.json", init)
				: Promise.resolve(Response.json(viewer))
			: realFetch(url, init);
} else if (!path.includes("/account/join") && !path.includes("?invite=")) {
	queryClient.setQueryData(["v2", "me"], {
		email: ACTORS[fixtureActor()].email,
	});
}

/** The organisation overview's account parts, as OrganisationRoute lays them out. */
function Overview() {
	const { organisationId = "" } = useParams();
	return (
		<AccountsI18n>
			<PageContainer width="xl">
				<Stack gap={24}>
					<Group
						justify="space-between"
						align="flex-start"
						gap="sm"
						className="app-stack-narrow"
					>
						<Title order={2}>{fx.accountPage.organisation.name}</Title>
						<AccountOverviewCorner orgId={organisationId} />
					</Group>
					<Stack gap={32}>
						<AccountOverviewWork orgId={organisationId} />
						<AccountOverviewRoom orgId={organisationId} />
						<AccountOverviewContact orgId={organisationId} />
					</Stack>
				</Stack>
			</PageContainer>
		</AccountsI18n>
	);
}

const router = createMemoryRouter(
	[
		{
			element: <Overview />,
			path: "/:language/o/:organisationId/overview",
		},
		{
			element: <AccountTasksRoute />,
			path: "/:language/o/:organisationId/tasks",
		},
		{
			element: <AccountDocumentsRoute />,
			path: "/:language/o/:organisationId/documents",
		},
		{
			element: path.includes("?invite=") ? (
				<SignGate />
			) : (
				<AccountsI18n signing>
					<SignRoute />
				</AccountsI18n>
			),
			path: "/:language/o/:organisationId/account/documents/:docId/sign",
		},
		{
			element: <RoomJoinGate />,
			path: "/:language/o/:organisationId/account/join",
		},
		{
			element: <NewDemoRoute />,
			path: "/:language/staff/accounts/new-demo",
		},
		{
			element: <DemoRoute />,
			path: "/:language/staff/accounts/demos/:demoId",
		},
		{ element: <AccountCardRoute />, path: "/:language/staff/accounts/:orgId" },
		{
			element: <DocumentRoute />,
			path: "/:language/staff/accounts/:orgId/documents/:docId",
		},
	],
	{ initialEntries: [path] },
);
createRoot(document.getElementById("root") as HTMLElement).render(
	<QueryClientProvider client={queryClient}>
		<MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver}>
			<I18nProvider>
				<ModalsProvider>
					<RouterProvider router={router} />
					<Toaster />
				</ModalsProvider>
			</I18nProvider>
		</MantineProvider>
	</QueryClientProvider>,
);
