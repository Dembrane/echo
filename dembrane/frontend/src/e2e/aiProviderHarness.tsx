import "@/index.css";

import { createRoot } from "react-dom/client";
import {
	type CostVariant,
	CostVariantContext,
} from "@/components/ai-provider/costVariant";
import * as fx from "@/features/accounts/contract/fixtures.gen";
import { storeLanguage } from "@/lib/language";
import { inEnglish } from "./accountFixturesEnglish";
import { IDS, projectMoved } from "./aiProviderFixtures";

// The AI provider screens in the real app, for screenshots: the whole shell (sidebar,
// breadcrumbs, settings navigation) on the app's own routes. ?view= picks the page a person
// lands on (settings | org | project | staff), ?variant= the way cost is shown (receipt |
// big | compare) and ?moved=1 puts a project's move on the staff timeline. The spec answers
// the API with aiProviderFixtures.ts; the account pages run on their fixture backend, so
// the dev server needs VITE_ACCOUNTS_FIXTURES=1.
const search = new URLSearchParams(window.location.search);
const PAGES: Record<string, string> = {
	org: `/en-US/o/${IDS.org}/settings/ai-provider`,
	project: `/en-US/w/${IDS.workspace}/projects/${IDS.project}/advanced`,
	settings: `/en-US/o/${IDS.org}/settings/general`,
	staff: `/en-US/admin/accounts/${IDS.org}`,
};
const view = search.get("view") ?? "org";
const variant = (search.get("variant") ?? "receipt") as CostVariant;

for (const v of Object.values(fx)) inEnglish(v);
if (search.has("moved")) fx.accountCard.timeline.unshift(projectMoved);
storeLanguage("en-US");
window.history.replaceState({}, "", PAGES[view]);

// The router reads the address as it is created, so it loads after the address is set.
const [{ App }, { mainRouter }] = await Promise.all([
	import("@/App"),
	import("@/DashboardRouter"),
]);

createRoot(document.getElementById("root") as HTMLElement).render(
	<CostVariantContext.Provider value={variant}>
		<App router={mainRouter} />
	</CostVariantContext.Provider>,
);
