import { BadRequestError } from "@dembrane/core";
import type { ProjectsStorage } from "./storage";

/**
 * The legal basis cascade: project override, then workspace, then the legacy owner's
 * setting, then client-managed. Basis and privacy link always come from one level.
 */
export const LEGAL_BASIS_VALUES = ["client-managed", "consent", "dembrane-events"] as const;

interface Level {
  legal_basis?: string | null;
  privacy_policy_url?: string | null;
}

export function effectiveLegalBasis(levels: {
  project?: Level | null;
  workspace?: Level | null;
  owner?: Level | null;
}) {
  const order: [Level | null | undefined, string][] = [
    [levels.project, "project"],
    [levels.workspace, "workspace"],
    [levels.owner, "legacy_user"],
  ];
  for (const [lvl, source] of order)
    if (lvl?.legal_basis)
      return {
        legal_basis: lvl.legal_basis,
        privacy_policy_url: lvl.privacy_policy_url ?? null,
        source,
      };
  return { legal_basis: "client-managed", privacy_policy_url: null, source: "default" };
}

export interface OrganiserCascade {
  workspace: {
    data_owner_org_name?: string | null;
    usage_context?: string | null;
    data_owner_email?: string | null;
    billed_to_team_id?: string | null;
    org_id?: string | null;
  } | null;
  org: {
    name?: string | null;
    name_confirmed_at?: string | null;
  } | null;
}

/**
 * The organiser shown on participant consent cards and project legal views.
 * An organisation's name counts only after an admin has confirmed it (`name_confirmed_at`),
 * so an auto-generated signup name never reaches a participant consent card.
 */
export function organiserName(rows: OrganiserCascade): string | null {
  const ws = rows.workspace;
  if (ws?.data_owner_org_name) return ws.data_owner_org_name;
  if (ws && isExternalClient(ws)) return null;
  if (!rows.org || rows.org.name_confirmed_at === null || rows.org.name_confirmed_at === undefined)
    return null;
  return rows.org.name ?? null;
}

/**
 * Whether a newly created project starts behind the pre-share organiser gate.
 * True when the workspace's organisation has not confirmed its host name yet.
 */
export function initialShareGatePending(
  org: { name_confirmed_at?: string | null } | null | undefined,
): boolean {
  return Boolean(org && (org.name_confirmed_at === null || org.name_confirmed_at === undefined));
}

/**
 * Whether a project is open to participants: the portal toggle is on and the
 * pre-share organiser gate is clear.
 */
export function admitsParticipants(project: {
  is_conversation_allowed?: boolean | null;
  is_share_gate_pending?: boolean | null;
}): boolean {
  return project.is_conversation_allowed === true && project.is_share_gate_pending === false;
}

/** The `_legal` block of the project detail: effective, what it would be without the override, and the organiser. */
export async function legalBlock(
  store: ProjectsStorage,
  project: Level & { workspace_id: string | null; directus_user_id: string | null },
) {
  const rows = await store.legalCascade(project.workspace_id, project.directus_user_id);
  const ws = rows.workspace;
  return {
    effective: effectiveLegalBasis({ project, workspace: ws, owner: rows.owner }),
    inherited: effectiveLegalBasis({ workspace: ws, owner: rows.owner }),
    organiser_name: organiserName(rows),
  };
}

/**
 * Validates a legal edit against the merged state of one level. Null when the request
 * carries no legal field, so stale rows never block other edits.
 */
export function legalWrite(input: {
  fieldsSet: ReadonlySet<string>;
  legalBasis: string | null;
  privacyPolicyUrl: string | null;
  storedLegalBasis: string | null;
  storedPrivacyPolicyUrl: string | null;
}) {
  const basisSent = input.fieldsSet.has("legal_basis");
  const urlSent = input.fieldsSet.has("privacy_policy_url");
  if (!basisSent && !urlSent) return null;
  if (
    basisSent &&
    input.legalBasis !== null &&
    !(LEGAL_BASIS_VALUES as readonly string[]).includes(input.legalBasis)
  )
    throw new BadRequestError("project.legal_basis_invalid");
  const basis = basisSent ? input.legalBasis : input.storedLegalBasis;
  let url = urlSent ? input.privacyPolicyUrl : input.storedPrivacyPolicyUrl;
  if (basis === "consent") {
    if (!url?.trim()) throw new BadRequestError("project.privacy_policy_required");
    url = url.trim();
    if (url.length > 255) throw new BadRequestError("project.privacy_policy_too_long");
    if (!/^https?:\/\//i.test(url)) throw new BadRequestError("project.privacy_policy_invalid_url");
  } else url = null;
  return {
    payload: { legal_basis: basis, privacy_policy_url: url },
    requiresDembraneEmail:
      basis === "dembrane-events" && input.storedLegalBasis !== "dembrane-events",
  };
}

/** A workspace run for an external client (a partner's customer) rather than internal use. */
export function isExternalClient(ws: {
  usage_context?: unknown;
  data_owner_email?: unknown;
  billed_to_team_id?: unknown;
  org_id?: unknown;
}): boolean {
  const uc = String(ws.usage_context ?? "")
    .trim()
    .toLowerCase();
  if (uc) return uc === "external";
  if (String(ws.data_owner_email ?? "").trim()) return true;
  return Boolean(ws.billed_to_team_id) && ws.billed_to_team_id !== ws.org_id;
}
