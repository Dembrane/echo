export const projectHref = (projectId: string, workspaceId?: string) =>
	`${workspaceId ? `/w/${workspaceId}` : ""}/projects/${projectId}`;

/** Use the minimal audience shell, separate from the editor and public links. */
export const mapScreenPath = "/present/screen/map";
