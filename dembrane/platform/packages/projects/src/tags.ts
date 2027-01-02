import { BadRequestError, NotFoundError, newId } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { projectFor } from "@dembrane/http";
import { directusRow } from "@dembrane/legacy-shape";
import type { ProjectDeps } from "./projects";

// ── BFF /api/v2/bff/tags ────────────────────────────────────────────────

export async function listTags(d: ProjectDeps, who: Signed, projectId: string) {
  await projectFor(d.access, who, projectId, "project:read");
  return d.store.tags(projectId);
}

export async function createTag(
  d: ProjectDeps,
  who: Signed,
  body: { project_id: string; text: string; sort: number | null; category_id?: string | null },
) {
  await projectFor(d.access, who, body.project_id, "project:update");
  if (body.category_id) await categoryIn(d, body.project_id, body.category_id);
  const id = newId();
  await d.store.insertTags([
    {
      id,
      project_id: body.project_id,
      text: body.text,
      ...(body.sort !== null && { sort: body.sort }),
      ...(body.category_id && { category_id: body.category_id }),
      created_at: d.now().toISOString(),
    },
  ]);
  const tag = await d.store.tag(id);
  return tag ? { ...directusRow(tag), conversations: [] } : {};
}

/** A tag and the access its project grants; a tag is never reachable past its project. */
async function tagFor(d: ProjectDeps, who: Signed, tagId: string) {
  const tag = await d.store.tag(tagId);
  if (!tag) throw new NotFoundError("tag.not_found");
  await projectFor(d.access, who, tag.project_id, "project:update");
  return tag;
}

export async function updateTag(
  d: ProjectDeps,
  who: Signed,
  tagId: string,
  /** `category_id` is left alone when absent; null takes the tag out of its category. */
  body: { text: string | null; sort: number | null; category_id?: string | null | undefined },
) {
  const current = await tagFor(d, who, tagId);
  if (body.category_id) await categoryIn(d, current.project_id, body.category_id);
  const payload = {
    ...(body.text !== null && { text: body.text }),
    ...(body.sort !== null && { sort: body.sort }),
    ...(body.category_id !== undefined && { category_id: body.category_id }),
  };
  if (!Object.keys(payload).length) throw new BadRequestError("request.nothing_to_update");
  await d.store.updateTag(tagId, { ...payload, updated_at: d.now().toISOString() });
  const tag = await d.store.tag(tagId);
  return tag ? { ...directusRow(tag), conversations: await tagLinks(d, tagId) } : {};
}

/**
 * Saves a project's whole tag order at once: either every tag moves or none does. Ids that
 * are not this project's tags are skipped; tags left out keep their order after the listed ones.
 */
export async function reorderTags(
  d: ProjectDeps,
  who: Signed,
  body: { project_id: string; tag_ids: string[] },
) {
  await projectFor(d.access, who, body.project_id, "project:update");
  return d.store.transaction(async ({ store }) => {
    const current = await store.lockTags(body.project_id);
    const known = new Set(current.map((t) => t.id));
    const listed = [...new Set(body.tag_ids)].filter((id) => known.has(id));
    const rest = current.filter((t) => !listed.includes(t.id)).map((t) => t.id);
    const sortOf = new Map(current.map((t) => [t.id, t.sort]));
    const at = d.now().toISOString();
    for (const [index, id] of [...listed, ...rest].entries()) {
      if (sortOf.get(id) !== index + 1)
        await store.updateTag(id, { sort: index + 1, updated_at: at });
    }
    return store.tags(body.project_id);
  });
}

async function tagLinks(d: ProjectDeps, tagId: string) {
  return d.store.tagLinkIds(tagId);
}

// ── BFF /api/v2/bff/tag-categories ─────────────────────────────────────
// Categories only group tags, so each action needs what the same action on a tag needs.

/** A category of this project; another project's id reads as missing. */
async function categoryIn(d: ProjectDeps, projectId: string, categoryId: string) {
  const category = await d.store.tagCategory(categoryId);
  if (!category || category.project_id !== projectId)
    throw new NotFoundError("tag.category_not_found");
  return category;
}

async function categoryFor(d: ProjectDeps, who: Signed, categoryId: string) {
  const category = await d.store.tagCategory(categoryId);
  if (!category) throw new NotFoundError("tag.category_not_found");
  await projectFor(d.access, who, category.project_id, "project:update");
  return category;
}

export async function listTagCategories(d: ProjectDeps, who: Signed, projectId: string) {
  await projectFor(d.access, who, projectId, "project:read");
  return d.store.tagCategories(projectId);
}

/** Without a sort the category goes last. */
export async function createTagCategory(
  d: ProjectDeps,
  who: Signed,
  body: { project_id: string; name: string },
) {
  await projectFor(d.access, who, body.project_id, "project:update");
  const name = categoryName(body.name);
  const id = newId();
  const current = await d.store.tagCategories(body.project_id);
  const sort = Math.max(0, ...current.map((c) => c.sort ?? 0)) + 1;
  await d.store.insertTagCategories([
    { id, project_id: body.project_id, name, sort, created_at: d.now().toISOString() },
  ]);
  return { id, name, sort };
}

export async function renameTagCategory(
  d: ProjectDeps,
  who: Signed,
  categoryId: string,
  body: { name: string },
) {
  const category = await categoryFor(d, who, categoryId);
  const name = categoryName(body.name);
  await d.store.updateTagCategory(categoryId, { name, updated_at: d.now().toISOString() });
  return { id: categoryId, name, sort: category.sort };
}

/** Like reorderTags, for categories. */
export async function reorderTagCategories(
  d: ProjectDeps,
  who: Signed,
  body: { project_id: string; category_ids: string[] },
) {
  await projectFor(d.access, who, body.project_id, "project:update");
  return d.store.transaction(async ({ store }) => {
    const current = await store.lockTagCategories(body.project_id);
    const known = new Set(current.map((c) => c.id));
    const listed = [...new Set(body.category_ids)].filter((id) => known.has(id));
    const rest = current.filter((c) => !listed.includes(c.id)).map((c) => c.id);
    const at = d.now().toISOString();
    for (const [index, id] of [...listed, ...rest].entries())
      await store.updateTagCategory(id, { sort: index + 1, updated_at: at });
    return store.tagCategories(body.project_id);
  });
}

export async function deleteTagCategory(d: ProjectDeps, who: Signed, categoryId: string) {
  await categoryFor(d, who, categoryId);
  await d.store.deleteTagCategory(categoryId);
  return { status: "success" };
}

/** The name as stored: trimmed, not empty, within the column. */
function categoryName(raw: string) {
  const name = raw.trim();
  if (!name) throw new BadRequestError("request.field_empty", { params: { field: "name" } });
  return name.slice(0, 255);
}

// ── v1 /api/projects/{id}/tags ─────────────────────────────────────────

/** Deletes a tag of this project (spec H-3: any tag of any tenant, by id, for any role). */
export async function deleteProjectTag(
  d: ProjectDeps,
  who: Signed,
  projectId: string,
  tagId: string,
) {
  await projectFor(d.access, who, projectId, "project:update", "v1");
  const tag = await d.store.tag(tagId);
  if (!tag || tag.project_id !== projectId) throw new NotFoundError("tag.not_found");
  await d.store.transaction(async ({ store }) => {
    await store.deleteTagLinks(tagId);
    await store.deleteTag(tagId);
  });
  return { status: "success" };
}
