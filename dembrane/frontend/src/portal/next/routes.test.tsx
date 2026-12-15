// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import {
	createMemoryRouter,
	matchRoutes,
	type RouteObject,
	RouterProvider,
} from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
	vi.stubGlobal("MediaRecorder", { isTypeSupported: () => true });
});

import { participantRoutes as today } from "../routes";
import { participantRoutes as next } from "./routes";

afterEach(cleanup);

describe.each([
	["today's", today],
	["the next", next],
])("%s portal's routes", (_name, routes: RouteObject[]) => {
	it("sends the preview address to the project's start screen", async () => {
		const preview = matchRoutes(routes, "/project-1/preview")?.at(-1)?.route;
		expect(preview?.path).toBe("preview");
		const router = createMemoryRouter(
			[
				{
					children: [
						{ element: preview?.element, path: "preview" },
						{ element: <p>start screen</p>, path: "start" },
						{ element: <p>nowhere</p>, path: "*" },
					],
					path: "/:projectId",
				},
			],
			{ initialEntries: ["/project-1/preview"] },
		);
		render(<RouterProvider router={router} />);
		expect(await screen.findByText("start screen")).toBeTruthy();
		expect(router.state.location.pathname).toBe("/project-1/start");
	});
});
