import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import { completeShareGate, projectsStorage } from "@dembrane/projects";
import postgres from "postgres";
import { publicReportRoutes } from "../src/portal/reports";
import {
  initiate,
  type PortalDeps,
  participantChunks,
  participantConversation,
  publicProject,
} from "../src/portal/service";
import { UPLOAD_SOURCE } from "../src/storage";
import { admin, freshDatabase, quiet } from "./pipeline-harness";

const run = admin ? describe : describe.skip;

run("portal share gate enforcement and verified host-upload bypass", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  let access: Access;
  let portalDeps: PortalDeps;

  const orgId = newId();
  const wsId = newId();
  const billingId = newId();
  const projectId = newId();
  const existingConvId = newId();
  const hostAppUser = newId();
  const hostDirectus = newId();
  const viewerAppUser = newId();
  const viewerDirectus = newId();

  const hostPrincipal: Signed = {
    appUserId: hostAppUser,
    directusUserId: hostDirectus,
    isStaff: false,
  };
  const viewerPrincipal: Signed = {
    appUserId: viewerAppUser,
    directusUserId: viewerDirectus,
    isStaff: false,
  };

  beforeAll(async () => {
    const url = await freshDatabase(`conv_share_gate_${process.pid}`);
    database = createDb({ url, poolMax: 4 });
    sql = postgres(url, { max: 2, onnotice: () => {} });
    access = new Access(new DrizzleAccessStore(database.db));

    await sql`insert into directus_users (id, email) values
      (${hostDirectus}, 'host@example.org'),
      (${viewerDirectus}, 'viewer@example.org')`;
    await sql`insert into app_user (id, email, directus_user_id) values
      (${hostAppUser}, 'host@example.org', ${hostDirectus}),
      (${viewerAppUser}, 'viewer@example.org', ${viewerDirectus})`;
    await sql`insert into org (id, name, name_confirmed_at, created_at, updated_at)
      values (${orgId}, 'Alex''s Organisation', null, now(), now())`;
    await sql`insert into billing_account (id, org_id, tier) values (${billingId}, ${orgId}, 'pro')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id)
      values (${wsId}, 'Default', ${orgId}, ${billingId})`;
    await sql`insert into org_membership (id, org_id, user_id, role, created_at, updated_at)
      values (${newId()}, ${orgId}, ${hostAppUser}, 'owner', now(), now()),
             (${newId()}, ${orgId}, ${viewerAppUser}, 'member', now(), now())`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, created_at, updated_at)
      values (${newId()}, ${wsId}, ${hostAppUser}, 'admin', now(), now()),
             (${newId()}, ${wsId}, ${viewerAppUser}, 'observer', now(), now())`;
    await sql`insert into project (id, name, language, workspace_id, is_conversation_allowed, is_share_gate_pending)
      values (${projectId}, 'Locked room', 'en', ${wsId}, true, true)`;
    await sql`insert into conversation (id, project_id, participant_name, source, is_finished, created_at, updated_at)
      values (${existingConvId}, ${projectId}, 'Existing', 'PORTAL_AUDIO', false, now(), now())`;

    portalDeps = {
      db: database.db,
      access,
      jobs: { enqueue: async () => "job-1" },
      now: () => new Date("2026-11-30T12:00:00Z"),
      tokens: {
        issue: () => "tok",
        verify: () => ({ conversationId: existingConvId, projectId }),
      } as never,
      settings: { audioChunkBucket: "b" } as never,
      audio: {} as never,
      audioUrls: {} as never,
      logger: quiet,
    };
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
  });

  test("locked project refuses publicProject, ownConversation, anonymous initiate, signed-in host QR initiate, and spoofed uploads", async () => {
    // The portal's first call says the link is held, so participants see "not open yet".
    await expect(publicProject(portalDeps, projectId)).rejects.toMatchObject({
      code: "share_gate.awaiting_organiser",
    });

    await expect(
      participantConversation(portalDeps, projectId, existingConvId),
    ).rejects.toMatchObject({ code: "conversation.not_open" });

    await expect(participantChunks(portalDeps, projectId, existingConvId)).rejects.toMatchObject({
      code: "conversation.not_open",
    });

    // Anonymous portal visitor
    await expect(
      initiate(portalDeps, projectId, {
        name: "Anon",
        email: null,
        userAgent: null,
        tagIds: [],
        source: "PORTAL_AUDIO",
        principal: null,
      }),
    ).rejects.toMatchObject({ code: "conversation.not_open" });

    // Signed-in host testing their own QR code must STAY BLOCKED
    await expect(
      initiate(portalDeps, projectId, {
        name: "Host testing QR",
        email: null,
        userAgent: null,
        tagIds: [],
        source: "PORTAL_AUDIO",
        principal: hostPrincipal,
      }),
    ).rejects.toMatchObject({ code: "conversation.not_open" });

    // Client-spoofed DASHBOARD_UPLOAD without principal or without project:update stays blocked
    await expect(
      initiate(portalDeps, projectId, {
        name: "Spoof anon",
        email: null,
        userAgent: null,
        tagIds: [],
        source: UPLOAD_SOURCE,
        principal: null,
      }),
    ).rejects.toMatchObject({ code: "auth.session_expired", status: 401 });

    await expect(
      initiate(portalDeps, projectId, {
        name: "Spoof viewer",
        email: null,
        userAgent: null,
        tagIds: [],
        source: UPLOAD_SOURCE,
        principal: viewerPrincipal,
      }),
    ).rejects.toMatchObject({ code: "conversation.not_open" });
  });

  test("verified isHostUpload succeeds on a locked project", async () => {
    const out = await initiate(portalDeps, projectId, {
      name: "Host audio file",
      email: null,
      userAgent: null,
      tagIds: [],
      source: UPLOAD_SOURCE,
      principal: hostPrincipal,
    });
    expect(out.conversation.project_id).toBe(projectId);
    expect(out.conversation.source).toBe(UPLOAD_SOURCE);
  });

  test("unlocking via share-gate opens publicProject, portal initiate, and ownConversation with confirmed organiser_name", async () => {
    await completeShareGate(
      {
        db: database.db,
        store: projectsStorage(database.db),
        access,
        jobs: { enqueue: async () => "job-1" },
        now: () => new Date("2026-11-30T12:05:00Z"),
      },
      hostPrincipal as Signed,
      projectId,
      { host_name: "Utrecht Civic Lab", legal_basis: null, privacy_policy_url: null },
      new Set(["host_name"]),
    );

    const pub = await publicProject(portalDeps, projectId);
    expect(pub.organiser_name).toBe("Utrecht Civic Lab");

    const started = await initiate(portalDeps, projectId, {
      name: "Participant",
      email: null,
      userAgent: null,
      tagIds: [],
      source: "PORTAL_AUDIO",
      principal: null,
    });
    expect(started.conversation.project_id).toBe(projectId);

    const conv = await participantConversation(portalDeps, projectId, existingConvId);
    expect(conv.id).toBe(existingConvId);
  });

  test("a held project whose portal is also switched off reads as closed, not as held", async () => {
    const closed = newId();
    await sql`insert into project (id, name, language, workspace_id, is_conversation_allowed, is_share_gate_pending)
      values (${closed}, 'Closed and held', 'en', ${wsId}, false, true)`;
    await expect(publicProject(portalDeps, closed)).rejects.toMatchObject({
      code: "conversation.not_open",
    });
  });

  test("a held project's published report hides its take-part link until the gate opens", async () => {
    const reportProject = newId();
    await sql`insert into project (id, name, language, workspace_id, is_conversation_allowed, is_share_gate_pending)
      values (${reportProject}, 'Held report', 'en', ${wsId}, true, true)`;
    const [r] = await sql`insert into project_report
      (project_id, status, language, kind, content, show_portal_link, date_created)
      values (${reportProject}, 'published', 'en', 'report', '# Findings', true, now())
      returning id::int`;
    const app = publicReportRoutes({ db: database.db, now: () => new Date() } as never);
    const read = async () => {
      const latest = (await (
        await app.request(`/api/participant/${reportProject}/report/latest`)
      ).json()) as { show_portal_link: boolean };
      const detail = (await (
        await app.request(`/api/participant/${reportProject}/report/${r?.id}/detail`)
      ).json()) as { show_portal_link: boolean };
      return [latest.show_portal_link, detail.show_portal_link];
    };

    expect(await read()).toEqual([false, false]);
    await sql`update project set is_share_gate_pending = false where id = ${reportProject}`;
    expect(await read()).toEqual([true, true]);
  });
});
