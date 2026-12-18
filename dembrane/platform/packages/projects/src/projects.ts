import type { Access } from "@dembrane/access";
import {
  allowanceForProject,
  allowanceForWorkspace,
  requireProjectRoom,
  withAllowanceLock,
} from "@dembrane/allowance";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  newId,
  ValidationError,
  zip,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import { projectAllows, projectFor, projectSource } from "@dembrane/http";
import { directusRow, pythonIso } from "@dembrane/legacy-shape";
import { PROJECT_PROVIDER_EVENT } from "@dembrane/llm";
import type { JobSink } from "@dembrane/queue";
import {
  admitsParticipants,
  isExternalClient,
  legalBlock,
  legalWrite,
  refreshShareGates,
  shareGateHeld,
  workspaceNamesOrganiser,
} from "./legal";
import { imagesOf, preparePortalCards, readPortalCards } from "./portal-cards";
import { parseReceiptTemplate } from "./receipt-template";
import { type ProjectsStorage, projectsStorage, type Row } from "./storage";

export interface ProjectDeps {
  readonly db: Db;
  readonly store: ProjectsStorage;
  readonly access: Access;
  readonly jobs: JobSink;
  readonly now: () => Date;
  /** ENABLE_PARTICIPANT_EMAIL. Unset means off. */
  readonly participantEmail?: boolean;
  /** Shared org-rename helper from tenancy (`confirmOrgName`), invoked inside the share-gate tx. */
  readonly renameOrg?: (db: Db, orgId: string, name: string, now: Date) => Promise<void>;
}

const notFound = () => new NotFoundError("project.not_found");

async function liveProject(store: ProjectsStorage, id: string) {
  const p = await store.project(id);
  if (!p || p.deleted_at) throw notFound();
  return p;
}

// ── v1 /api/projects ────────────────────────────────────────────────────

/**
 * Pinning curates the workspace home everyone sees, so it needs project:update (spec
 * M-12: the Python rule read one direct row and let workspace billing pin while refusing
 * inherited admins). A legacy project's creator pins it by Directus id.
 */
export async function pinProject(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  pinOrder: number | null,
) {
  if (pinOrder !== null && ![1, 2, 3].includes(pinOrder))
    throw new BadRequestError("project.pin_order_invalid");
  await liveProject(d.store, projectId);
  await projectFor(d.access, who, projectId, "project:update", "any");
  await d.store.updateProject(projectId, {
    pin_order: pinOrder,
    updated_at: d.now().toISOString(),
  });
  return { success: true, pin_order: pinOrder };
}

/** Soft delete. Needs project:delete like the BFF route (spec C-5: v1 let any role delete). */
export async function deleteProjectV1(d: ProjectDeps, who: Signed, projectId: string) {
  await projectFor(d.access, who, projectId, "project:delete", "v1");
  const now = d.now().toISOString();
  await d.store.updateProject(projectId, { deleted_at: now, updated_at: now });
  return { status: "success" };
}

/**
 * Shallow clone into the source's workspace: settings, tag names and custom verify topics,
 * no conversations. The Python kept the clone owned by the source's creator; that stays.
 */
export async function cloneProject(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  body: { name: string | null; language: string | null },
) {
  const pa = await projectFor(d.access, who, projectId, "project:create");
  const src = await liveProject(d.store, pa.project.id);
  const id = newId();
  const at = d.now();
  // Hiding the event invitation is paid; a workspace since dropped to free shows it again.
  const tier = src.workspace_id ? await d.store.workspaceTier(src.workspace_id) : null;
  const clone = { src, id, body, who, now: at.toISOString(), tier };
  const a =
    who.isStaff || !src.workspace_id
      ? null
      : await allowanceForWorkspace(d.db, src.workspace_id, at);
  if (a)
    await withAllowanceLock(d.db, a, async (tx) => {
      await requireProjectRoom(tx, a);
      await writeClone(projectsStorage(tx), clone);
    });
  else await d.store.transaction(({ store }) => writeClone(store, clone));
  return id;
}

/** The clone's rows. Takes a store already inside a transaction. */
async function writeClone(
  store: ProjectsStorage,
  c: {
    src: NonNullable<Awaited<ReturnType<ProjectsStorage["project"]>>>;
    id: string;
    body: { name: string | null; language: string | null };
    who: Signed;
    now: string;
    tier: string | null;
  },
) {
  const { src, id, body, who, now, tier } = c;
  // Topic keys are global, so the clone's topics get fresh ones and the selection follows.
  const topics = await store.customTopics(src.id);
  const renamed = new Map(topics.map(({ topic }) => [topic.key, cloneTopicKey(topic.key)]));
  const selected =
    src.selected_verification_key_list
      ?.split(",")
      .map((k) => renamed.get(k.trim()) ?? k.trim())
      .join(",") ?? null;
  const gateRows = await store.legalCascade(src.workspace_id, src.directus_user_id);
  await store.insertProject({
    id,
    name: body.name || src.name,
    language: body.language || src.language,
    is_conversation_allowed: src.is_conversation_allowed,
    is_share_gate_pending: shareGateHeld(gateRows, src),
    directus_user_id: src.directus_user_id,
    context: src.context,
    default_conversation_title: src.default_conversation_title,
    default_conversation_description: src.default_conversation_description,
    default_conversation_finish_text: src.default_conversation_finish_text,
    default_conversation_ask_for_participant_name:
      src.default_conversation_ask_for_participant_name,
    default_conversation_ask_for_participant_email:
      src.default_conversation_ask_for_participant_email,
    default_conversation_tutorial_slug: src.default_conversation_tutorial_slug,
    default_conversation_transcript_prompt: src.default_conversation_transcript_prompt,
    conversation_ask_for_participant_name_label: src.conversation_ask_for_participant_name_label,
    image_generation_model: src.image_generation_model,
    is_enhanced_audio_processing_enabled: src.is_enhanced_audio_processing_enabled,
    is_get_reply_enabled: src.is_get_reply_enabled,
    explore_card_positions: src.explore_card_positions,
    portal_card_settings: src.portal_card_settings,
    // Starting another portal from a receipt is an opt-in for each new project.
    is_project_invite_enabled: false,
    is_receipt_map_shared: src.is_receipt_map_shared,
    is_get_reply_cross_pollination_enabled: src.is_get_reply_cross_pollination_enabled,
    get_reply_mode: src.get_reply_mode,
    get_reply_prompt: src.get_reply_prompt,
    is_project_notification_subscription_allowed: src.is_project_notification_subscription_allowed,
    is_verify_enabled: src.is_verify_enabled,
    is_verify_on_finish_enabled: src.is_verify_on_finish_enabled,
    selected_verification_key_list: selected,
    is_canvas_enabled: src.is_canvas_enabled,
    is_dembrane_event_cta_enabled: tier === "free" || src.is_dembrane_event_cta_enabled,
    // A copy is a new project. Start in Incognito mode even when its source opted out.
    enable_ai_title_and_tags: src.enable_ai_title_and_tags,
    conversation_title_prompt: src.conversation_title_prompt,
    host_guide: src.host_guide,
    receipt_template: src.receipt_template,
    methodology_version_id: src.methodology_version_id,
    legal_basis: src.legal_basis,
    privacy_policy_url: src.privacy_policy_url,
    ...(src.workspace_id && { workspace_id: src.workspace_id }),
    created_at: now,
  });
  const imageIds = imagesOf(readPortalCards(src.portal_card_settings)).map((image) => image.id);
  if (imageIds.length && !(await store.copyCardImages(src.id, id, imageIds)))
    throw new ValidationError("request.invalid");
  for (const { topic, labels } of topics)
    await store.insertCustomTopic(
      {
        ...topic,
        key: renamed.get(topic.key) as string,
        project_id: id,
        user_created: who.directusUserId,
        date_created: now,
        user_updated: null,
        date_updated: null,
      },
      labels.map((l) => ({ languages_code: l.languages_code, label: l.label })),
    );
  const tags = await store.tags(src.id);
  await store.insertTags(
    tags.map((t) => ({
      id: newId(),
      project_id: id,
      text: (t.text as string | null) ?? "",
      created_at: now,
    })),
  );
}

/** Swaps the random suffix createCustomTopic puts on a topic key for a new one. */
function cloneTopicKey(key: string): string {
  return `${key.replace(/-[0-9a-f]{8}$/, "")}-${newId().replace(/-/g, "").slice(-8)}`;
}

/** Keeps letters and digits, joins the rest with single underscores, as the export names files. */
export function safeForFilename(text: string | null, max: number): string {
  if (!text) return "";
  const replaced = [...text].map((c) => (/[\p{L}\p{N}]/u.test(c) ? c : "_")).join("");
  return [...replaced.split("_").filter(Boolean).join("_")].slice(0, max).join("");
}

function stamp(iso: string | null, now: Date): string {
  const d = iso ? new Date(iso.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00")) : now;
  const t = Number.isNaN(d.getTime()) ? now : d;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}_${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}`;
}

/** Every transcribed conversation as one markdown file each, zipped. Reading transcripts needs conversation:read. */
export async function exportTranscripts(d: ProjectDeps, who: Signed, projectId: string) {
  await projectFor(d.access, who, projectId, "conversation:read", "v1");
  const project = await liveProject(d.store, projectId);
  const conversations = await d.store.conversationsWithChunks(projectId);
  if (!conversations.length) throw new NotFoundError("project.no_conversations");
  const enc = new TextEncoder();
  const files = conversations.flatMap((c) => {
    const lines = c.chunks.filter((t): t is string => Boolean(t));
    if (!lines.length) return [];
    let name = stamp(c.created_at, d.now());
    const safeName = safeForFilename(c.participant_name, 50);
    if (safeName) name += `_${safeName}`;
    const safeEmail = c.participant_email
      ? safeForFilename(c.participant_email.split("@")[0] ?? "", 30)
      : "";
    if (safeEmail) name += `_${safeEmail}`;
    name += `_${c.id.slice(0, 8)}`;
    return [
      { name: `${name}-transcript.md`, data: enc.encode(lines.map((l) => `${l}\n`).join("")) },
    ];
  });
  if (!files.length) throw new NotFoundError("project.no_transcripts");
  const label = (project.name ?? projectId).replace(/[/\\ ]/g, "_");
  return { filename: `${label}_transcripts.zip`, body: zip(files, d.now()) };
}

// ── v2 /api/v2/projects ─────────────────────────────────────────────────

/** Read-time detail for the project header. Needs project:read (spec M-4: billing got it). */
export async function projectDetail(d: ProjectDeps, who: Signed, projectId: string) {
  const pa = await projectFor(d.access, who, projectId, "project:read");
  const p = await liveProject(d.store, projectId);
  const row = directusRow(p);
  return {
    id: p.id,
    name: p.name,
    workspace_id: p.workspace_id,
    visibility: p.visibility || "workspace",
    role: pa.role,
    source: await projectSource(d.access, who, pa),
    language: p.language,
    updated_at: row.updated_at ?? null,
  };
}

/** The whole project row for the detail page, trimmed by `fields`, with the caller's role. */
export async function projectBff(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  opts: { includeTags: boolean; includeLegal: boolean; fields: string | null },
) {
  if (!who.appUserId) throw new ForbiddenError("access.not_onboarded");
  const item = await d.store.projectItem(projectId);
  if (!item || item.deleted_at) throw notFound();
  const pa = await projectFor(d.access, who, projectId, "project:read");

  const legal = opts.includeLegal
    ? await legalBlock(
        d.store,
        item as { workspace_id: string | null; directus_user_id: string | null } & Row,
      )
    : null;

  let out: Row = item;
  if (opts.fields) {
    const wanted = new Set(
      opts.fields
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean),
    );
    wanted.add("id");
    out = Object.fromEntries(Object.entries(item).filter(([k]) => wanted.has(k)));
  }
  out._role = pa.role;
  out._source = await projectSource(d.access, who, pa);
  if (legal) out._legal = legal;
  if (opts.includeTags) out.tags = await d.store.tags(projectId);
  return out;
}

/**
 * The move rules shared by single and bulk moves: project:move on the source and the
 * target workspace (spec M-6: the Python compared raw role strings), a legacy project only
 * by its creator, and both sides in one billing and data-ownership context.
 */
async function authorizeMove(
  d: ProjectDeps,
  who: Signed,
  project: { workspace_id: string | null; directus_user_id: string | null },
  target: { id: string; usage_context: string | null; data_owner_email: string | null } & Row,
) {
  const src = project.workspace_id;
  if (!src) {
    if (project.directus_user_id !== who.directusUserId)
      throw new ForbiddenError("project.not_owner");
  } else await canMove(d, who, src, "source");
  await canMove(d, who, target.id, "target");
  if (!(await sameMoveContext(d.store, src, target.id)))
    throw new ForbiddenError("project.move_context_mismatch");
  return src;
}

/**
 * Whether data may move from workspace `src` to `dst` (null: a legacy project with no
 * workspace): one billing and data-ownership context. Conversation moves share it.
 */
export async function sameMoveContext(
  store: ProjectsStorage,
  src: string | null,
  dst: string | null,
): Promise<boolean> {
  if (!dst) return !src;
  if (src) return sameBillingContext(store, src, dst);
  const ws = await store.workspace(dst);
  return !!ws && !isExternalClient(ws);
}

async function canMove(d: ProjectDeps, who: Signed, wsId: string, side: "source" | "target") {
  try {
    await d.access.workspace(who, wsId, "project:move");
  } catch (err) {
    if (err instanceof NotFoundError)
      throw new ForbiddenError("project.move_no_workspace_access", { params: { side } });
    if (err instanceof ForbiddenError)
      throw new ForbiddenError("project.move_needs_admin", { params: { side } });
    throw err;
  }
}

async function sameBillingContext(store: ProjectsStorage, a: string, b: string) {
  if (a === b) return true;
  const key = async (id: string) => {
    const acc = await store.billingAccountForWorkspace(id);
    if (!acc) return null;
    return acc.orgId ? `org:${acc.orgId}` : `workspace:${acc.id}`;
  };
  const [ka, kb] = [await key(a), await key(b)];
  return ka !== null && ka === kb;
}

function moveEntry(
  history: unknown,
  e: {
    from: string | null;
    fromLabel: string | null;
    to: string;
    toLabel: string | null;
    by: string;
    byLabel: string | null;
  },
  now: Date,
) {
  const entries = Array.isArray(history) ? [...history] : [];
  entries.push({
    from: e.from,
    from_label: e.fromLabel,
    to: e.to,
    to_label: e.toLabel,
    by: e.by,
    by_label: e.byLabel,
    at: pythonIso(now),
  });
  return entries;
}

/**
 * Runs a move's writes, under the free project cap when the target is a free account.
 * Projects already counted by that account (and samples) are not incoming. Staff skip it.
 */
async function moveUnderCap(
  d: ProjectDeps,
  who: Signed,
  targetId: string,
  moving: readonly { id: string; is_sample: boolean | null }[],
  write: (store: ProjectsStorage) => Promise<void>,
) {
  const now = d.now();
  const a = who.isStaff ? null : await allowanceForWorkspace(d.db, targetId, now);
  if (!a) return d.store.transaction(({ store }) => write(store));
  return withAllowanceLock(d.db, a, async (tx) => {
    let incoming = 0;
    for (const p of moving)
      if (!p.is_sample && (await allowanceForProject(tx, p.id, now))?.accountId !== a.accountId)
        incoming++;
    if (incoming > 0) await requireProjectRoom(tx, a, incoming);
    await write(projectsStorage(tx));
  });
}

/**
 * A move clears the project's AI provider choices (they were made under the old account's
 * setting), so each choice it clears is written as a change to null to the history of both
 * accounts, the one it leaves and the one it joins: the daily provider check rebuilds a
 * project's choice from these events, and a project that comes back to the account it left
 * would otherwise still carry the choice that account last recorded for it.
 */
function clearedChoiceEvents(
  p: { id: string; ai_transcription_provider: string | null; ai_analysis_provider: string | null },
  orgIds: readonly (string | null | undefined)[],
  who: Signed,
  at: Date,
) {
  const before = { transcription: p.ai_transcription_provider, analysis: p.ai_analysis_provider };
  const orgs = [...new Set(orgIds.filter((o): o is string => Boolean(o)))];
  return (["transcription", "analysis"] as const).flatMap((job) =>
    before[job] === null
      ? []
      : orgs.map((orgId) => ({
          id: newId(),
          orgId,
          actorKind: who.isStaff ? "staff" : "customer",
          actorUserId: who.directusUserId,
          type: PROJECT_PROVIDER_EVENT,
          subjectType: "project",
          subjectId: p.id,
          detail: { job, before: before[job], after: null, cause: "project_move" },
          createdAt: at,
        })),
  );
}

export async function moveProject(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  targetId: string,
) {
  if (!who.appUserId) throw new ForbiddenError("access.not_onboarded");
  const project = await liveProject(d.store, projectId);
  const target = await d.store.liveWorkspace(targetId);
  if (!target) throw new NotFoundError("project.move_target_not_found");
  const src = await authorizeMove(d, who, project, target);
  const me = await d.store.appUser(who.appUserId);
  const fromLabel = src ? ((await d.store.workspace(src))?.name ?? null) : null;
  const now = d.now();
  const by = who.appUserId;
  await moveUnderCap(d, who, targetId, [project], async (store) => {
    const from = src ? await store.workspace(src) : null;
    // Read under the row lock, not from before the transaction: a choice made while the move
    // waited is the one it clears and records.
    const choices = (await store.lockProviderChoices(projectId)) ?? project;
    await store.updateProject(projectId, {
      workspace_id: targetId,
      // The choices were made under the old account's setting; the new account's defaults apply until a project admin chooses.
      ai_transcription_provider: null,
      ai_analysis_provider: null,
      move_history: moveEntry(
        project.move_history,
        {
          from: src,
          fromLabel,
          to: targetId,
          toLabel: target.name,
          by,
          byLabel: me?.display_name || me?.email || null,
        },
        now,
      ),
      updated_at: now.toISOString(),
    });
    await refreshShareGates(store, { projectIds: [projectId] }, now.toISOString());
    // Stamped here, as the last write before the commit and not when the request began: the
    // daily check treats a project as cleared from this moment, so a call that started while
    // the move waited for a lock, still on the old choice, is not read as made after it.
    await store.insertAccountEvents(
      clearedChoiceEvents(choices, [from?.org_id, target.org_id], who, d.now()),
    );
  });
  return { project_id: projectId, workspace_id: targetId };
}

/** All or nothing: every project is authorised before any moves. */
export async function bulkMoveProjects(
  d: ProjectDeps,
  who: Signed,
  projectIds: string[],
  targetId: string,
) {
  if (!projectIds.length) throw new BadRequestError("project.move_none_selected");
  const ids = [...new Set(projectIds)];
  if (ids.length > 500)
    throw new BadRequestError("project.move_too_many", { params: { max: 500 } });
  if (!who.appUserId) throw new ForbiddenError("access.not_onboarded");
  const target = await d.store.liveWorkspace(targetId);
  if (!target) throw new NotFoundError("project.move_target_not_found");
  const pending: {
    project: NonNullable<Awaited<ReturnType<ProjectsStorage["project"]>>>;
    src: string | null;
  }[] = [];
  for (const id of ids) {
    const project = await d.store.project(id);
    if (!project || project.deleted_at)
      throw new NotFoundError("project.not_found", {
        message: `Project ${id} not found`,
        params: { project_id: id },
      });
    pending.push({ project, src: await authorizeMove(d, who, project, target) });
  }
  const me = await d.store.appUser(who.appUserId);
  const byLabel = me?.display_name || me?.email || null;
  const names = new Map<string, string | null>();
  const orgs = new Map<string, string | null>();
  const now = d.now();
  const moved: string[] = [];
  const projects = pending.map((x) => x.project);
  const cleared = new Map<string, Parameters<typeof clearedChoiceEvents>[0]>();
  await moveUnderCap(d, who, targetId, projects, async (store) => {
    for (const { project, src } of pending) {
      // As in moveProject: what the move clears is read under the row lock.
      cleared.set(project.id, (await store.lockProviderChoices(project.id)) ?? project);
      if (src && !names.has(src)) {
        const from = await store.workspace(src);
        names.set(src, from?.name ?? null);
        orgs.set(src, from?.org_id ?? null);
      }
      await store.updateProject(project.id, {
        workspace_id: targetId,
        // The choices were made under the old account's setting; the new account's defaults apply until a project admin chooses.
        ai_transcription_provider: null,
        ai_analysis_provider: null,
        move_history: moveEntry(
          project.move_history,
          {
            from: src,
            fromLabel: src ? (names.get(src) ?? null) : null,
            to: targetId,
            toLabel: target.name,
            by: who.appUserId as string,
            byLabel,
          },
          now,
        ),
        updated_at: now.toISOString(),
      });
      moved.push(project.id);
    }
    await refreshShareGates(store, { projectIds: moved }, now.toISOString());
    // As in moveProject: stamped at the end of the transaction, after any wait for a lock.
    const at = d.now();
    for (const { project, src } of pending)
      await store.insertAccountEvents(
        clearedChoiceEvents(
          cleared.get(project.id) ?? project,
          [src ? orgs.get(src) : null, target.org_id],
          who,
          at,
        ),
      );
  });
  return { moved, count: moved.length };
}

const NOW_PRIVATE = {
  event_code: "PROJECT_NOW_PRIVATE",
  severity: "destructive",
  action: "NONE",
  message:
    "It's no longer visible to the whole workspace. Only the people explicitly shared can see it.",
} as const;

/**
 * Workspace or private. Changing it needs project:set_private, whose innovator tier gate
 * applies only when going private: making a project visible again is never a paid feature.
 * Members are told, since a project they saw may disappear.
 */
export async function setVisibility(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  visibility: "workspace" | "private",
) {
  if (!who.appUserId) throw new ForbiddenError("access.not_onboarded");
  const project = await liveProject(d.store, projectId);
  const wsId = project.workspace_id;
  if (!wsId) throw new BadRequestError("project.no_workspace");
  const ws = await d.store.liveWorkspace(wsId);
  try {
    await d.access.workspace(who, wsId, "project:set_private");
  } catch (err) {
    // A deleted workspace grants nobody a role, so it reads as no access, as before.
    if (err instanceof NotFoundError) throw new ForbiddenError("project.no_access");
    if (!(err instanceof ForbiddenError)) throw err;
    const details = err.details;
    const tierGate = !!details && !Array.isArray(details) && "requiredTier" in details;
    if (!tierGate) throw new ForbiddenError("project.visibility_admin_only");
    const current = project.visibility || "workspace";
    if (current === visibility) return { status: "unchanged", visibility: current };
    if (visibility === "private") throw new ForbiddenError("project.private_requires_tier");
  }
  if (!ws) throw new NotFoundError("workspace.not_found");
  const current = project.visibility || "workspace";
  if (current === visibility) return { status: "unchanged", visibility: current };

  const now = d.now().toISOString();
  await d.store.updateProject(projectId, { visibility, updated_at: now });
  const name = project.name || "A project";
  const audience = (await d.store.effectiveMemberIds(wsId)).filter((u) => u !== who.appUserId);
  const note =
    visibility === "private"
      ? { ...NOW_PRIVATE, title: `${name} is now private` }
      : {
          event_code: "PROJECT_NOW_WORKSPACE",
          severity: "info",
          action: "NAVIGATE_PROJECT",
          title: `${name} is now shared with the workspace`,
          message: `Everyone in ${ws.name} can see it.`,
        };
  // Frozen breadcrumb, as the inbox shows it even after a rename.
  const scope = [ws.name, project.name].filter(Boolean).join(" › ") || null;
  await d.store.insertNotifications(
    audience.map((uid) => ({
      id: newId(),
      audience_user_id: uid,
      actor_user_id: who.appUserId,
      ...note,
      scope,
      ref_workspace_id: wsId,
      ref_project_id: projectId,
      created_at: now,
    })),
  );
  return { status: "updated", visibility };
}

/** Python's round(x, 2): round half to even on the exact binary value. */
export function round2(x: number): number {
  const scaled = x * 100;
  const floor = Math.floor(scaled);
  const diff = scaled - floor;
  if (Math.abs(diff - 0.5) < 1e-9 && Number((x * 100).toPrecision(15)) === floor + 0.5)
    return (floor % 2 === 0 ? floor : floor + 1) / 100;
  return Number(x.toFixed(2));
}

/** Audio hours per conversation for the usage tab, deleted ones in their own bucket. */
export async function conversationUsage(d: ProjectDeps, who: Signed, projectId: string) {
  await projectFor(d.access, who, projectId, "project:read");
  const rows = await d.store.conversationUsage(projectId);
  const active: Row[] = [];
  const deleted: Row[] = [];
  for (const c of rows) {
    const r = {
      id: c.id,
      title: c.title,
      hours: round2((c.duration ?? 0) / 3600),
      is_deleted: Boolean(c.deleted_at),
    };
    (r.is_deleted ? deleted : active).push(r);
  }
  const byHours = (a: Row, b: Row) => (b.hours as number) - (a.hours as number);
  active.sort(byHours);
  deleted.sort(byHours);
  const sum = (xs: Row[]) => round2(xs.reduce((n, r) => n + (r.hours as number), 0));
  const activeHours = sum(active);
  const deletedHours = sum(deleted);
  return {
    active,
    deleted,
    total_hours: round2(activeHours + deletedHours),
    active_hours: activeHours,
    deleted_hours: deletedHours,
  };
}

// ── BFF /api/v2/bff/projects ────────────────────────────────────────────

/** Every project the caller can open, across workspaces, for pickers. */
export async function listMyProjects(
  d: ProjectDeps,
  who: Signed,
  opts: { limit: number; offset: number; search: string | null; workspaceId: string | null },
) {
  if (!who.appUserId) throw new ForbiddenError("access.not_onboarded");
  const wsIds = (await d.store.reachableWorkspaceIds(who.appUserId)).filter(
    (id) => !opts.workspaceId || id === opts.workspaceId,
  );
  if (!wsIds.length) return [];
  const rows = await d.store.projectsInWorkspaces(wsIds, {
    search: opts.search?.trim() || null,
    limit: opts.limit,
    offset: opts.offset,
  });
  const out: Row[] = [];
  for (const r of rows)
    if (await projectAllows(d.access, who, r.id as string, "project:read")) out.push(r);
  return out;
}

/**
 * The fields the BFF project PATCH accepts (bff/tags.py ProjectUpdate). The assistant's
 * project settings and proposed updates read the same list, so both agree on what exists.
 */
export const PROJECT_UPDATE_FIELDS = [
  "name",
  "context",
  "language",
  "is_conversation_allowed",
  "default_conversation_title",
  "default_conversation_description",
  "default_conversation_finish_text",
  "default_conversation_ask_for_participant_name",
  // The name box's label (ECHO-1053), at most NAME_LABEL_MAX characters; blank clears it.
  "conversation_ask_for_participant_name_label",
  "default_conversation_ask_for_participant_email",
  "default_conversation_transcript_prompt",
  "default_conversation_tutorial_slug",
  "get_reply_mode",
  "get_reply_prompt",
  "is_get_reply_enabled",
  "is_card_portal_enabled",
  "explore_card_positions",
  "portal_card_settings",
  "is_project_invite_enabled",
  "is_receipt_map_shared",
  "is_get_reply_cross_pollination_enabled",
  "is_verify_enabled",
  "is_verify_on_finish_enabled",
  "is_canvas_enabled",
  "is_dembrane_event_cta_enabled",
  "selected_verification_key_list",
  "is_project_notification_subscription_allowed",
  "anonymize_transcripts",
  "enable_ai_title_and_tags",
  "conversation_title_prompt",
  "image_generation_model",
  "tutorial_slug",
  "host_guide",
  "receipt_template",
  "methodology_version_id",
  "legal_basis",
  "privacy_policy_url",
] as const;

/**
 * The settings that collect participant email (ECHO-1052), held behind ENABLE_PARTICIPANT_EMAIL:
 * asking for it on the thank-you page, and the report notifications it feeds.
 */
export const PARTICIPANT_EMAIL_FIELDS = [
  "default_conversation_ask_for_participant_email",
  "is_project_notification_subscription_allowed",
] as const;

/**
 * The first email setting a write would switch on while ENABLE_PARTICIPANT_EMAIL is off, or
 * null. Keeping a setting that is already on, or switching it off, is always allowed.
 */
export function newlyEnabledEmailField(
  enabled: boolean,
  payload: Record<string, unknown>,
  stored: Record<string, unknown>,
): (typeof PARTICIPANT_EMAIL_FIELDS)[number] | null {
  if (enabled) return null;
  for (const f of PARTICIPANT_EMAIL_FIELDS) if (payload[f] === true && stored[f] !== true) return f;
  return null;
}

/**
 * Edits whitelisted fields; explicit nulls clear. Hiding the event invitation is a paid
 * feature. The legal basis can switch consent off, so it needs settings:manage (spec M-6:
 * the Python compared raw role strings) and dembrane-events a dembrane account.
 */
async function resolveAuthorizedLegalWrite(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  project: { legal_basis: string | null; privacy_policy_url: string | null },
  input: { legal_basis: string | null; privacy_policy_url: string | null },
  fieldsSet: ReadonlySet<string>,
) {
  const legal = legalWrite({
    fieldsSet,
    legalBasis: input.legal_basis,
    privacyPolicyUrl: input.privacy_policy_url,
    storedLegalBasis: project.legal_basis,
    storedPrivacyPolicyUrl: project.privacy_policy_url,
  });
  if (!legal) return null;
  const canSetLegal = await d.access
    .project(who, projectId, "settings:manage")
    .then(() => true)
    .catch(() => false);
  if (!canSetLegal) throw new ForbiddenError("project.legal_basis_admin_only");
  if (legal.requiresDembraneEmail) {
    const email = (await d.store.directusUser(who.directusUserId))?.email ?? "";
    if (!email.toLowerCase().endsWith("@dembrane.com"))
      throw new ForbiddenError("project.events_dembrane_only");
  }
  return legal;
}

/** The editor can show its draft on a closed portal. Participant reads must
 * pass the same admission gate as the portal itself, even with an old link. */
export async function cardImage(d: ProjectDeps, who: Signed | null, projectId: string, id: string) {
  const project = await liveProject(d.store, projectId);
  if (who) await projectFor(d.access, who, projectId, "project:read");
  else if (!admitsParticipants(project) || !project.is_card_portal_enabled) throw notFound();
  const data = await d.store.cardImage(projectId, id);
  if (!data) throw notFound();
  return data;
}

export async function updateProject(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  body: Record<string, unknown>,
  fieldsSet: ReadonlySet<string>,
) {
  const pa = await projectFor(d.access, who, projectId, "project:update");
  const project = await liveProject(d.store, projectId);
  const payload: Record<string, unknown> = {};
  for (const k of PROJECT_UPDATE_FIELDS) if (fieldsSet.has(k)) payload[k] = body[k];
  if (!Object.keys(payload).length) throw new BadRequestError("request.nothing_to_update");
  if (payload.is_card_portal_enabled === null || payload.is_project_invite_enabled === null)
    throw new ValidationError("request.invalid");
  const positions = payload.explore_card_positions;
  if (
    positions != null &&
    (!Array.isArray(positions) ||
      positions.length === 0 ||
      positions.length > 5 ||
      positions.some(
        (n, i) =>
          !Number.isSafeInteger(n) || n < 0 || n > 2147483647 || (i > 0 && n < positions[i - 1]),
      ))
  )
    throw new ValidationError("request.invalid");
  const changesCards = fieldsSet.has("portal_card_settings");
  const change = changesCards ? await preparePortalCards(payload.portal_card_settings) : null;
  if (change) payload.portal_card_settings = change.cards;
  if (payload.receipt_template != null) {
    const template = parseReceiptTemplate(payload.receipt_template);
    if (!template) throw new ValidationError("project.receipt_template_invalid");
    payload.receipt_template = template;
  }

  const emailField = newlyEnabledEmailField(Boolean(d.participantEmail), payload, project);
  if (emailField)
    throw new ValidationError("project.participant_email_off", { params: { field: emailField } });

  if (payload.is_dembrane_event_cta_enabled === false) {
    const tier = project.workspace_id ? await d.store.workspaceTier(project.workspace_id) : null;
    if (tier === "free") throw new ForbiddenError("project.event_invite_paid");
  }

  const legal = await resolveAuthorizedLegalWrite(
    d,
    who,
    projectId,
    project,
    {
      legal_basis: (body.legal_basis as string | null) ?? null,
      privacy_policy_url: (body.privacy_policy_url as string | null) ?? null,
    },
    fieldsSet,
  );
  if (legal) Object.assign(payload, legal.payload);
  // A blank name box label means the portal's own default ("Session name").
  if (typeof payload.conversation_ask_for_participant_name_label === "string")
    payload.conversation_ask_for_participant_name_label =
      payload.conversation_ask_for_participant_name_label.trim() || null;
  // tutorial_slug is accepted by the whitelist but has no column; Directus dropped it too.
  delete payload.tutorial_slug;
  void pa;
  const nowIso = d.now().toISOString();
  await d.store.transaction(async ({ store }) => {
    await store.updateProject(projectId, { ...payload, updated_at: nowIso });
    if (change || fieldsSet.has("explore_card_positions")) {
      // Validate the final state under the row lock, including concurrent edits.
      const saved = await liveProject(store, projectId);
      const cards = readPortalCards(saved.portal_card_settings);
      if (cards && cards.explore.length !== (saved.explore_card_positions?.length ?? 0))
        throw new ValidationError("request.invalid");
      if (change && !(await store.syncCardImages(projectId, change.ids, change.uploads)))
        throw new ValidationError("request.invalid");
    }
    if (legal) await refreshShareGates(store, { projectIds: [projectId] }, nowIso);
  });
  return (await d.store.projectItem(projectId)) ?? {};
}

/**
 * Unlocks a project's pre-share organiser gate: confirms or updates the organisation's
 * public host name (requiring `org:manage` via `d.access.org`), validates optional legal basis
 * overrides through `legalWrite`, and clears `is_share_gate_pending`.
 */
export async function completeShareGate(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  body: {
    host_name: string | null;
    legal_basis: string | null;
    privacy_policy_url: string | null;
  },
  fieldsSet: ReadonlySet<string>,
) {
  await projectFor(d.access, who, projectId, "project:update");
  const project = await liveProject(d.store, projectId);
  const cascade = await d.store.legalCascade(project.workspace_id, project.directus_user_id);

  const normalizedHostName =
    typeof body.host_name === "string" ? body.host_name.trim().replace(/\s+/g, " ") : null;
  if (fieldsSet.has("host_name") && body.host_name !== null && !normalizedHostName)
    throw new BadRequestError("request.field_empty", {
      params: { field: "host_name" },
      message: "Host name cannot be empty",
    });

  // An external-client workspace names the organiser itself; the org name is never shown,
  // so it is neither required nor renamed here.
  const orgRow = workspaceNamesOrganiser(cascade.workspace) ? null : cascade.org;
  const orgUnconfirmed = Boolean(orgRow && !orgRow.name_confirmed_at);
  const orgChanging = Boolean(
    orgRow && normalizedHostName !== null && normalizedHostName !== orgRow.name,
  );
  const needsOrgWrite = orgUnconfirmed || orgChanging;

  if (needsOrgWrite && orgRow) {
    try {
      await d.access.org(who, orgRow.id, "org:manage");
    } catch (err) {
      if (err instanceof ForbiddenError || err instanceof NotFoundError)
        throw new ForbiddenError("share_gate.needs_org_admin");
      throw err;
    }
    if (orgUnconfirmed && !normalizedHostName)
      throw new BadRequestError("request.field_empty", {
        params: { field: "host_name" },
        message: "Host name is required",
      });
  }

  const legal = await resolveAuthorizedLegalWrite(d, who, projectId, project, body, fieldsSet);

  const nowDate = d.now();
  const nowIso = nowDate.toISOString();
  await d.store.transaction(async ({ db: txDb, store }) => {
    if (needsOrgWrite && orgRow && normalizedHostName) {
      if (d.renameOrg) {
        await d.renameOrg(txDb, orgRow.id, normalizedHostName, nowDate);
      } else {
        await store.updateOrg(orgRow.id, {
          name: normalizedHostName,
          name_confirmed_at: nowIso,
          updated_at: nowIso,
        });
      }
    }
    await store.updateProject(projectId, {
      ...(legal?.payload ?? {}),
      is_share_gate_pending: false,
      updated_at: nowIso,
    });
  });

  const updated = (await d.store.projectItem(projectId)) ?? {};
  const legalOut = await legalBlock(
    d.store,
    updated as { workspace_id: string | null; directus_user_id: string | null } & Row,
  );
  return { ...updated, _legal: legalOut };
}
