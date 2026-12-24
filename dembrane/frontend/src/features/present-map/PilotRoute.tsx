import { useParams } from "react-router";
import { createLazyNamedRoute } from "@/components/common/LazyRoute";
import { useReportV2Catalog } from "@/features/report-v2/i18n";
import { useHostSnapshot } from "./api";
import { usePilotCatalog } from "./i18n";
import type { SessionProps } from "./PilotSession";

const Session = createLazyNamedRoute<SessionProps>(
	() => import("./PilotSession"),
	"PilotSession",
);

/** Start the authorised read and both catalogs when the host enters, in
 * parallel with the player and Map code. Nothing is read on a hover. */
export function PilotRoute() {
	const { projectId = "" } = useParams();
	const query = useHostSnapshot(projectId);
	const report = useReportV2Catalog();
	const pilot = usePilotCatalog();
	return (
		<Session
			key={projectId}
			projectId={projectId}
			query={query}
			ready={report && pilot}
		/>
	);
}
