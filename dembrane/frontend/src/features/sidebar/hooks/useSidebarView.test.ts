import { describe, expect, it } from "vitest";
import { resolveSidebarView } from "./useSidebarView";

describe("project navigation groups", () => {
	it.each(["overview", "access", "usage", "export", "advanced"])(
		"opens %s inside Manage",
		(section) => {
			expect(
				resolveSidebarView(`/en-US/w/workspace/projects/project/${section}`),
			).toMatchObject({
				params: { projectId: "project", section, workspaceId: "workspace" },
				scope: "project",
				view: "project-settings",
			});
		},
	);

	// ECHO-1060: the portal editor pushes its own menu; Brief stays in the project's.
	it("opens the portal editor's pages in its own menu", () => {
		expect(
			resolveSidebarView(
				"/en-US/w/workspace/projects/project/portal/about/tags",
			),
		).toMatchObject({
			backTo: "/w/workspace/projects/project/home",
			params: {
				projectId: "project",
				section: "about",
				workspaceId: "workspace",
			},
			scope: "project",
			view: "project-portal",
		});
		expect(
			resolveSidebarView("/w/workspace/projects/project/brief"),
		).toMatchObject({ params: { section: "brief" }, view: "project-home" });
	});

	it("keeps the retired Automation address in the project navigation", () => {
		expect(
			resolveSidebarView("/w/workspace/projects/project/integrations"),
		).toMatchObject({
			params: {
				projectId: "project",
				section: "integrations",
				workspaceId: "workspace",
			},
			scope: "project",
			view: "project-home",
		});
	});

	it("opens /staff/* and legacy /admin/* in the staff sidebar view", () => {
		expect(resolveSidebarView("/en-US/staff/overview")).toMatchObject({
			backTo: "/",
			params: { section: "overview" },
			scope: "admin",
			view: "admin-home",
		});
		expect(resolveSidebarView("/staff/workflows/sales")).toMatchObject({
			backTo: "/",
			params: { section: "workflows" },
			scope: "admin",
			view: "admin-home",
		});
		expect(resolveSidebarView("/en-US/admin/deals/deal-1")).toMatchObject({
			backTo: "/",
			params: { section: "deals" },
			scope: "admin",
			view: "admin-home",
		});
	});
});

describe("organisation settings", () => {
	it("opens each part of AI models in its own menu, back to Settings", () => {
		for (const [path, section] of [
			["/en-US/o/org/settings/ai-models", undefined],
			["/en-US/o/org/settings/ai-models/analysis", "analysis"],
			["/en-US/o/org/settings/ai-models/changes", "changes"],
		] as const) {
			expect(resolveSidebarView(path)).toMatchObject({
				backTo: "/o/org/settings/general",
				params: { orgId: "org", section },
				view: "org-ai-models",
			});
		}
		expect(resolveSidebarView("/o/org/settings/billing")).toMatchObject({
			view: "org-settings",
		});
	});
});
