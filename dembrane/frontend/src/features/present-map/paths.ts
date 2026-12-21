export const projectHref = (projectId: string, workspaceId?: string) =>
	`${workspaceId ? `/w/${workspaceId}` : ""}/projects/${projectId}`;
