import { createBrowserRouter } from "react-router";
import { participantRoutes } from "./portal/routes";

// The portal's router stays in the entry so participants wait on no extra
// request. The dashboard's routes (with their eagerly imported layouts) load as
// their own chunk, which keeps them out of the portal's first load.
export const participantRouter = createBrowserRouter(participantRoutes);

/**
 * The portal behind PORTAL_NEXT, in its own chunk so today's portal loads none of it. If the
 * chunk can't load, today's portal opens instead: the two share the audio kept on the device.
 */
export const loadNextParticipantRouter = () =>
	import("./portal/next/routes").then(
		(m) => createBrowserRouter(m.participantRoutes),
		() => participantRouter,
	);

export const loadMainRouter = () =>
	import("./DashboardRouter").then((m) => m.mainRouter);
