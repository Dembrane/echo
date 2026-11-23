import type { MessageVisibility, TicketKind, TicketScope, ViewerFacts } from "./model";

type Seen = {
  kind: TicketKind;
  scope: TicketScope;
  private: boolean;
  requesterUserId: string | null;
};

export function canSee(v: ViewerFacts, t: Seen): boolean {
  if (v.staff) return true;
  if (t.kind === "internal" || t.scope === "internal") return false;
  if (t.requesterUserId !== null && t.requesterUserId === v.userId) return true;
  if (t.private) return false;
  if (t.scope === "workspace") return v.workspaceAdmin;
  if (t.scope === "account") return v.accountRole;
  return false;
}

export function visibleMessages<M extends { visibility: MessageVisibility }>(
  v: ViewerFacts,
  ms: readonly M[],
): M[] {
  return v.staff ? [...ms] : ms.filter((m) => m.visibility === "public");
}
