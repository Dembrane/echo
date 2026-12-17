export type SidebarScope = "user" | "org" | "workspace" | "project";

export type SidebarViewId =
	| "inbox"
	| "help"
	| "user-home"
	| "user-settings"
	| "org-home"
	| "org-settings"
	| "org-ai-models"
	| "workspace-home"
	| "workspace-settings"
	| "project-home"
	| "project-settings"
	| "project-portal";

export interface ResolvedSidebarView {
	view: SidebarViewId;
	scope: SidebarScope;
	backTo: string | null;
	params: {
		orgId?: string;
		workspaceId?: string;
		projectId?: string;
		section?: string;
		canvasId?: string;
		conversationId?: string;
		chatId?: string;
	};
	overlay?: "inbox" | "help";
}
