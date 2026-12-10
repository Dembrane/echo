import "@/index.css";

import { createRoot } from "react-dom/client";
import { setFixtureActor } from "@/features/accounts/api/fixtureRoom";
import * as fx from "@/features/accounts/contract/fixtures.gen";
import { storeLanguage } from "@/lib/language";
import { inEnglish } from "./accountFixturesEnglish";
import { IDS } from "./aiProviderFixtures";

// The AI models screens in the real app, for screenshots: the whole shell (sidebar,
// breadcrumbs, settings navigation) on the app's own routes. ?view= picks the page a person
// lands on (overview | transcription | analysis | changes | staff; fast and smart are the old addresses), ?as=member who looks. The spec answers the API with aiProviderFixtures.ts; the account
// pages run on their fixture backend, so the dev server needs VITE_ACCOUNTS_FIXTURES=1.
const search = new URLSearchParams(window.location.search);
const PAGES: Record<string, string> = {
	analysis: `/en-US/o/${IDS.org}/settings/ai-models/analysis`,
	changes: `/en-US/o/${IDS.org}/settings/ai-models/changes`,
	fast: `/en-US/o/${IDS.org}/settings/ai-models/fast`,
	overview: `/en-US/o/${IDS.org}/settings/ai-models`,
	smart: `/en-US/o/${IDS.org}/settings/ai-models/smart`,
	staff: `/en-US/admin/accounts/${IDS.org}`,
	transcription: `/en-US/o/${IDS.org}/settings/ai-models/transcription`,
};

for (const v of Object.values(fx)) inEnglish(v);
storeLanguage("en-US");
// A plain member has no part in the account: no tasks and no room beside the name.
setFixtureActor(search.get("as") === "member" ? "member" : "admin");
window.history.replaceState({}, "", PAGES[search.get("view") ?? "overview"]);

// The router reads the address as it is created, so it loads after the address is set.
const [{ App }, { mainRouter }] = await Promise.all([
	import("@/App"),
	import("@/DashboardRouter"),
]);

createRoot(document.getElementById("root") as HTMLElement).render(
	<App router={mainRouter} />,
);
