import { isUuid } from "@dembrane/core";

export const PLACE_KINDS = [
  "org",
  "workspace",
  "project",
  "conversation",
  "chat",
  "report",
  "canvas",
  "presentation",
  "page",
] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];
export type Crumb = { kind: PlaceKind; name: string; path: string };

type Fixed = "report" | "page";
type Looked = Exclude<PlaceKind, Fixed>;
export type PlaceRef = { kind: Looked; id: string };
export type Place = {
  name: string;
  parentId?: string | null;
  org?: { id: string; name: string } | null;
};
export type Places = { [K in Looked]?: ReadonlyMap<string, Place> };
export type PlaceLookup = (refs: readonly PlaceRef[]) => Promise<Places>;

type Leaf = { kind: Fixed; name: string };
type Looking = PlaceRef & { path: string; under: string | null };
type Step = Looking | (Leaf & { path: string });

const page = (name: string): Leaf => ({ kind: "page", name });
const P = "w/:workspace/projects/:project";

/** Dashboard paths from frontend/src/DashboardRouter.tsx; first match wins, `*` takes the rest. */
const SCREENS: readonly (readonly [string, Leaf?])[] = [
  ["o/:org/settings/*", page("Settings")],
  ["o/:org/members", page("Members")],
  ["o/:org/people", page("Members")],
  ["o/:org/usage", page("Usage")],
  ["o/:org/training", page("Training")],
  ["o/:org/agents", page("Agents")],
  ["o/:org/account", page("Account")],
  ["o/:org/tasks", page("Tasks")],
  ["o/:org/documents", page("Documents")],
  ["o/:org/*"],
  ["w/:workspace"],
  ["w/:workspace/home"],
  ["w/:workspace/settings/*", page("Settings")],
  ["w/:workspace/members/*", page("Members")],
  ["w/:workspace/projects/new", page("New project")],
  [P],
  [`${P}/home`],
  [`${P}/host-guide`, page("Host guide")],
  [`${P}/conversations`, page("Conversations")],
  [`${P}/conversations/:conversation/*`],
  [`${P}/chats/new`, page("Ask")],
  [`${P}/chats/:chat/*`],
  [`${P}/canvases/:canvas`],
  [`${P}/present`, page("Present")],
  [`${P}/present/:presentation/edit`],
  [`${P}/analysis/*`, page("Analysis")],
  [`${P}/report`, { kind: "report", name: "Report" }],
  [`${P}/portal/*`, page("Portal settings")],
  [`${P}/brief`, page("Project brief")],
  [`${P}/access`, page("Access")],
  [`${P}/usage`, page("Usage")],
  [`${P}/export`, page("Export")],
  [`${P}/advanced`, page("Advanced settings")],
  [`${P}/monitor`, page("Monitor")],
  [`${P}/library/*`, page("Library")],
  [`${P}/map`, page("Map")],
  [`${P}/upload`, page("Upload")],
  ["settings/*", page("User settings")],
  ["support/*", page("Support")],
  ["admin/accounts/*", page("Accounts")],
  ["admin/*", page("Admin")],
  ["release-notes", page("Release notes")],
];

const LANGUAGE = /^[a-z]{2}-[A-Z]{2}$/;
const REPORT_ID = /^\d{1,18}$/;
const LANDING: Partial<Record<Looked, string>> = {
  org: "/overview",
  workspace: "/home",
  project: "/home",
  presentation: "/edit",
};

const isLooked = (s: Step): s is Looking => s.kind !== "page" && s.kind !== "report";
const validId = (kind: Looked, id: string) =>
  kind === "canvas" || kind === "presentation" ? REPORT_ID.test(id) : isUuid(id);

function fits(pattern: string[], segs: string[]): boolean {
  const rest = pattern.at(-1) === "*";
  const fixed = rest ? pattern.slice(0, -1) : pattern;
  if (rest ? segs.length < fixed.length : segs.length !== fixed.length) return false;
  return fixed.every((p, i) => p.startsWith(":") || p === segs[i]);
}

function steps(page: string): Step[] {
  let segs: string[];
  try {
    segs = new URL(page, "http://dashboard").pathname.split("/").filter(Boolean);
  } catch {
    return [];
  }
  if (LANGUAGE.test(segs[0] ?? "")) segs = segs.slice(1);
  for (const [at, leaf] of SCREENS) {
    const pattern = at.split("/");
    if (!fits(pattern, segs)) continue;
    const out: Step[] = [];
    let under: string | null = null;
    pattern.forEach((p, i) => {
      if (!p.startsWith(":")) return;
      const kind = p.slice(1) as Looked;
      const id = (segs[i] ?? "").toLowerCase();
      const path = `/${segs.slice(0, i + 1).join("/")}${LANDING[kind] ?? ""}`;
      if (validId(kind, id)) out.push({ kind, id, path, under });
      under = id;
    });
    return leaf ? [...out, { ...leaf, path: `/${segs.join("/")}` }] : out;
  }
  return [];
}

export async function cameFrom(
  page: string | null,
  lookup: PlaceLookup,
  onError: (err: unknown) => void,
): Promise<Crumb[]> {
  const plan = page ? steps(page) : [];
  const refs = plan.filter(isLooked).map(({ kind, id }) => ({ kind, id }));
  let found: Places = {};
  try {
    if (refs.length) found = await lookup(refs);
  } catch (err) {
    onError(err);
    return [];
  }
  const crumbs: Crumb[] = [];
  let foreign = false;
  for (const s of plan) {
    if (!isLooked(s)) {
      crumbs.push(s);
      continue;
    }
    const place = found[s.kind]?.get(s.id);
    // A hand-made path can pair ids from elsewhere; past the first mismatch nothing is named.
    foreign ||= !!place && s.under !== null && place.parentId !== s.under;
    if (!place || foreign) continue;
    if (place.org)
      crumbs.push({ kind: "org", name: place.org.name, path: `/o/${place.org.id}/overview` });
    crumbs.push({ kind: s.kind, name: place.name, path: s.path });
  }
  return crumbs;
}

export function contextPath(workspaceId: string | null, context: Record<string, unknown>) {
  const id = (key: string) => {
    const v = context[key];
    return typeof v === "string" && isUuid(v) ? v : null;
  };
  const [project, chat, conversation] = [id("project_id"), id("chat_id"), id("conversation_id")];
  if (!workspaceId || !project) return null;
  const base = `/w/${workspaceId}/projects/${project}`;
  if (chat) return `${base}/chats/${chat}`;
  return conversation ? `${base}/conversations/${conversation}` : base;
}
