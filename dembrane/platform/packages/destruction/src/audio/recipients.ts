import { batches, type Sql } from "../sql";
import { amsterdamDay } from "./days";
import { type Candidate, pastThirtyDays, recipients } from "./run";

export interface OrganisationList {
  readonly org_id: string;
  readonly organisation: string;
  readonly emails: { email: string; name: string | null; language: string | null }[];
  readonly projects: {
    project_id: string;
    name: string | null;
    last_active: string;
    recordings: number;
  }[];
}

/**
 * Per organisation, its projects with audio past 30 days, and the owners and admins to
 * email. Metadata only, and it reads only: it can be run before the notices exist, on a
 * database without their tables.
 */
export async function recipientList(sql: Sql, now: Date): Promise<OrganisationList[]> {
  const [has] = await sql<{ ours: boolean }[]>`
    select to_regclass('public.audio_keep') is not null as ours`;
  const candidates = await sql<Candidate[]>`
    select p.id, w.org_id, p.workspace_id from project p
    join workspace w on w.id = p.workspace_id and w.deleted_at is null
    join org o on o.id = w.org_id and o.deleted_at is null
    where p.deleted_at is null and p.is_sample is not true
      ${
        has?.ours
          ? sql`and not exists (select 1 from audio_keep k where k.project_id = p.id)
              and not exists (select 1 from audio_exemption e where e.org_id = w.org_id)`
          : sql``
      }
      and exists (select 1 from conversation c where c.project_id = p.id
        and c.deleted_at is null and (c.merged_audio_path is not null or exists (
          select 1 from conversation_chunk k
          where k.conversation_id = c.id and k.path is not null and k.path <> '')))
    order by w.org_id, p.id`;
  const past = await pastThirtyDays(sql, candidates, now);
  if (!past.length) return [];
  const facts = new Map<string, { name: string | null; recordings: number }>();
  for (const slice of batches(past, 500)) {
    const rows = await sql<{ id: string; name: string | null; recordings: number }[]>`
      select p.id, p.name, (select count(*)::int from conversation c
        where c.project_id = p.id and c.deleted_at is null
          and (c.merged_audio_path is not null or exists (select 1 from conversation_chunk k
            where k.conversation_id = c.id and k.path is not null and k.path <> ''))) as recordings
      from project p where p.id = any(${slice.map((x) => x.id)}::uuid[])`;
    for (const r of rows) facts.set(r.id, r);
  }
  const out: OrganisationList[] = [];
  for (const orgId of [...new Set(past.map((p) => p.org_id))]) {
    const [org] = await sql<{ name: string }[]>`select name from org where id = ${orgId}`;
    const people = await recipients(sql, orgId);
    const languages = await sql<{ id: string; language: string | null }[]>`
      select u.id, d.language from app_user u
      join directus_users d on d.id = u.directus_user_id
      where u.id = any(${people.map((p) => p.id)}::uuid[])`;
    const language = new Map(languages.map((l) => [l.id, l.language]));
    out.push({
      org_id: orgId,
      organisation: org?.name ?? "",
      emails: people.map((p) => ({
        email: p.email,
        name: p.display_name,
        language: language.get(p.id) ?? null,
      })),
      projects: past
        .filter((p) => p.org_id === orgId)
        .map((p) => ({
          project_id: p.id,
          name: facts.get(p.id)?.name ?? null,
          last_active: amsterdamDay(p.lastActivity),
          recordings: facts.get(p.id)?.recordings ?? 0,
        })),
    });
  }
  return out;
}
