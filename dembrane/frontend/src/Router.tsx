import { createBrowserRouter } from "react-router";
import { createLazyNamedRoute } from "./components/common/LazyRoute";
import { IS_REPORT_EMBED } from "./config";
import { participantRoutes } from "./portal/routes";

// The portal's router stays in the entry so participants wait on no extra
// request. The dashboard's routes (with their eagerly imported layouts) load as
// their own chunk, which keeps them out of the portal's first load.
// An embedded page cannot navigate to the recorder or load its session or outbox.
const ReportEmbed = createLazyNamedRoute(
	() => import("./features/report-v2/routes/PublicReportV2"),
	"ReportEmbed",
);
export const participantRouter = createBrowserRouter(
	IS_REPORT_EMBED
		? [
				{
					element: <ReportEmbed />,
					path: "/:language/:projectId/report/embed/:reportId",
				},
			]
		: participantRoutes,
);

export const loadMainRouter = () =>
	import("./DashboardRouter").then((m) => m.mainRouter);
