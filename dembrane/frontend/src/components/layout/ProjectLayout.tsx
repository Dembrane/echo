import { lazy, Suspense, useEffect, useState } from "react";
import { Outlet, useLocation, useParams } from "react-router";
import { ENABLE_AGENTIC_CHAT, ENABLE_PRESENT } from "@/config";
import { useProjectAsk } from "@/features/ask/ProjectAsk";
import { usePilotAccess } from "@/features/present-map/api";
import { useWorkspace } from "@/hooks/useWorkspace";
import { isReadOnlyRole } from "@/lib/roles";
import { ErrorBoundary } from "../error/ErrorBoundary";
import classes from "./ProjectLayout.module.css";

const AskDock = lazy(() => import("@/features/ask/AskDock"));

/** Keep the same outlet across the access check and dock changes. In particular,
 * opening Ask must never reset a recording, editor or the Map's camera. */
export function ProjectLayout() {
	const { projectId = "", workspaceId = "" } = useParams();
	const { workspace } = useWorkspace();
	const { pathname } = useLocation();
	const ask = useProjectAsk();
	const allowed =
		ENABLE_PRESENT && ENABLE_AGENTIC_CHAT && !isReadOnlyRole(workspace?.role);
	const access = usePilotAccess(allowed ? projectId : "");
	const permitted =
		allowed &&
		!!workspaceId &&
		!access.isError &&
		access.data?.enabled === true;
	const key = permitted ? `${workspaceId}/${projectId}` : null;
	const { register } = ask;
	const [loaded, setLoaded] = useState<string | null>(null);
	useEffect(() => {
		register(key);
		return () => register(null);
	}, [key, register]);
	const dedicated = pathname.includes("/chats/");
	const show = !!key && ask.opened && !dedicated;
	useEffect(() => {
		if (show || !key) setLoaded(key);
	}, [key, show]);
	return (
		<div className={classes.project}>
			<section className={classes.page} data-project-content>
				<Outlet />
			</section>
			{key && (show || key === loaded) && (
				<div hidden={!show} className={classes.dock} key={key} data-project-ask>
					<ErrorBoundary>
						<Suspense fallback={null}>
							<AskDock projectId={projectId} visible={show} />
						</Suspense>
					</ErrorBoundary>
				</div>
			)}
		</div>
	);
}
