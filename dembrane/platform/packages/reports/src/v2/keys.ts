/**
 * The ids and keys a Report v2 artifact is built with and later checked against (4.3).
 * build.ts writes them, source.ts recomputes them at read time; both go through here so
 * they cannot drift. A drift would blank every title and all generated text on each read.
 */
import { createHash } from "node:crypto";
import { nodeId } from "@dembrane/verify";

/** A Popcorn's node id: the same id it has on the portal map. */
export const popcornNodeId = (projectId: string, conversationId: string, popcornId: string) =>
  nodeId(projectId, conversationId, popcornId);

/** A Conversation's node id. */
export const conversationNodeId = (projectId: string, conversationId: string) =>
  nodeId(projectId, conversationId, "conversation");

/** A project's node id, on a report of 2+ projects (decision B). */
export const projectNodeId = (projectId: string) => nodeId(projectId, "project", "project");

/**
 * Node ids of a source row: each conversation's ids are built from its own project, so a
 * Popcorn keeps the id it has on its project's portal map. `projectId` falls back to the
 * report's project, which is every row of a one-project report.
 */
export const sourcePopcornNodeId = (
  source: { projectId: string },
  p: { projectId?: string | undefined; conversationId: string; popcornId: string },
) => popcornNodeId(p.projectId ?? source.projectId, p.conversationId, p.popcornId);

export const sourceConversationNodeId = (
  source: { projectId: string },
  c: { projectId?: string | undefined; conversationId: string },
) => conversationNodeId(c.projectId ?? source.projectId, c.conversationId);

/** The database ids of the projects a stored spec covers besides `projectId` (decision B). */
export const otherProjectIds = (
  spec: { host: { projectIds?: Record<string, string> | undefined } },
  projectId: string,
): string[] => Object.values(spec.host.projectIds ?? {}).filter((id) => id !== projectId);

/** The first 12 base64url characters of sha256(title + "\n" + summary), over the text the report used. */
export const textKey = (title: string, summary: string | null) =>
  createHash("sha256")
    .update(`${title}\n${summary ?? ""}`)
    .digest("base64url")
    .slice(0, 12);

/** An entry of `LiveSet.popcorns`. */
export const popcornLiveKey = (id: string, rev: number) => `${id}:${rev}`;
