import type { Policy, ProjectAccess } from "@dembrane/access";
import { ForbiddenError, NotFoundError } from "@dembrane/core";
import { schema } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import { projectFor } from "@dembrane/http";
import { and, eq, isNull } from "drizzle-orm";
import type { ConversationsDeps } from "./deps";
import { type ConversationRow, conversationStore, isUuid } from "./storage";

const { project, project_conversation_link } = schema;

/**
 * The conversation access checks of the Python API, decided by @dembrane/access. Two
 * surfaces word them differently and the dashboard shows the words:
 *   BFF (resolve_conversation_access): the conversation must exist and not be deleted
 *     (404 "Conversation not found"), then project access with conversation:read, then
 *     the route's policy (403 "Not allowed", or the tier message).
 *   v1 (raise_if_conversation_not_found_or_not_authorized): the same checks. The Python
 *     let staff skip the project check (spec H-14); staff now reach a tenant's
 *     conversations only through a support session, like every other project read.
 *
 * A live shortcut in `project_conversation_link` grants strictly read-only access
 * (`conversation:read`) to a single canonical recording from a linked project (for example
 * a client's shared workspace). Mutation policies never pass through a link.
 */
export interface ConversationAccess {
  readonly conversation: ConversationRow;
  readonly project: ProjectAccess | null;
  readonly readOnlyLink?: boolean;
}

export async function conversationForBff(
  d: Pick<ConversationsDeps, "db" | "access">,
  who: Signed,
  conversationId: string,
  policy?: Policy,
): Promise<ConversationAccess & { project: ProjectAccess }> {
  const conv = await conversationStore(d.db).conversation(conversationId);
  if (!conv) throw new NotFoundError("conversation.not_found");
  try {
    const owned = await projectFor(d.access, who, conv.project_id, "conversation:read");
    if (policy && policy !== "conversation:read")
      await projectFor(d.access, who, conv.project_id, policy);
    return { conversation: conv, project: owned, readOnlyLink: false };
  } catch (err) {
    if (!(err instanceof ForbiddenError || err instanceof NotFoundError)) throw err;
    const links = await d.db
      .select({ projectId: project_conversation_link.projectId })
      .from(project_conversation_link)
      .innerJoin(
        project,
        and(eq(project.id, project_conversation_link.projectId), isNull(project.deleted_at)),
      )
      .where(eq(project_conversation_link.conversationId, conv.id));
    for (const link of links) {
      try {
        const linkedProject = await projectFor(d.access, who, link.projectId, "conversation:read");
        if (policy && policy !== "conversation:read") {
          throw new ForbiddenError("access.forbidden", {
            message: "Linked recordings are read-only in this workspace",
          });
        }
        return { conversation: conv, project: linkedProject, readOnlyLink: true };
      } catch (linkErr) {
        if (linkErr instanceof ForbiddenError && policy && policy !== "conversation:read") {
          throw linkErr;
        }
        if (!(linkErr instanceof ForbiddenError || linkErr instanceof NotFoundError)) {
          throw linkErr;
        }
      }
    }
    throw err;
  }
}

export async function conversationForV1(
  d: Pick<ConversationsDeps, "db" | "access">,
  who: Signed,
  conversationId: string,
  policy?: Policy,
): Promise<ConversationAccess> {
  return conversationForBff(d, who, conversationId, policy);
}

export { isUuid };
