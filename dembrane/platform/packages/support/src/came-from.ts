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
export type Crumb = { kind: PlaceKind; name: string; path: string; open?: boolean };

type Fixed = "report" | "page";
type Looked = Exclude<PlaceKind, Fixed>;
export type PlaceRef = { kind: Looked; id: string };
export type Place = {
  name: string;
  parentId?: string | null;
  org?: { id: string; name: string } | null;
  /** A private chat: only its creator opens it ("" when nobody does). */
  onlyFor?: string;
};
export type Places = { [K in Looked]?: ReadonlyMap<string, Place> };
export type PlaceLookup = (refs: readonly PlaceRef[]) => Promise<Places>;

type Leaf = { kind: Fixed; name: string };
type Looking = PlaceRef & { path: string; under: string | null; last: boolean };
type Step = Looking | (Leaf & { path: string });

const page = (name: string): Leaf => ({ kind: "page", name });
const P = "w/:workspace/projects/:project";

/** Dashboard paths from frontend/src/DashboardRouter.tsx (snapshot: dashboard-paths.json); first match wins, `*` takes the rest. */
const SCREENS: readonly (readonly [string, Leaf?])[] = [
  ["o", page("Organisations")],
  ["o/:org/settings/*", page("Settings")],
  ["o/:org/members", page("Members")],
  ["o/:org/people", page("Members")],
  ["o/:org/usage", page("Usage")],
  ["o/:org/training", page("Training")],
  ["o/:org/agents", page("Agents")],
  ["o/:org/account", page("Account")],
  ["o/:org/room", page("Shared room")],
  ["o/:org/tasks", page("Tasks")],
  ["o/:org/documents", page("Documents")],
  ["o/:org/*"],
  ["w/new", page("New workspace")],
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
  ["staff/accounts/*", page("Accounts")],
  ["staff/objects/*", page("Staff tables")],
  ["staff/*", page("Staff")],
  ["admin/accounts/*", page("Accounts")],
  ["admin/*", page("Admin")],
  ["release-notes", page("Release notes")],
  ["account", page("Account tasks")],
  ["connect-agent", page("Connect an agent")],
  ["invites", page("Invites")],
  ["onboarding", page("Onboarding")],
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

/** These dashboard paths carry a credential or a personal code in the path itself. */
export function canRecordSupportPath(path: string): boolean {
  try {
    const clean = decodeURIComponent(path).replace(/\/+/g, "/");
    return !/^\/(?:[^/]+\/)?(?:r|unsubscribe|verify|present\/public)\//i.test(clean);
  } catch {
    return false;
  }
}

export function safeSupportPage(page: string | null) {
  if (!page) return null;
  try {
    return canRecordSupportPath(new URL(page, "http://dashboard").pathname) ? page : null;
  } catch {
    return null;
  }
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
    const lastParam = pattern.findLastIndex((p) => p.startsWith(":"));
    pattern.forEach((p, i) => {
      if (!p.startsWith(":")) return;
      const kind = p.slice(1) as Looked;
      const id = (segs[i] ?? "").toLowerCase();
      const path = `/${segs.slice(0, i + 1).join("/")}${LANDING[kind] ?? ""}`;
      if (validId(kind, id)) out.push({ kind, id, path, under, last: i === lastParam });
      under = id;
    });
    return leaf ? [...out, { ...leaf, path: `/${segs.join("/")}` }] : out;
  }
  return [];
}

type Found = { crumbs: Crumb[]; complete: boolean };

function named(plan: Step[], found: Places, openable?: Places): Found {
  const crumbs: Crumb[] = [];
  let foreign = false;
  let complete = true;
  // A page opens for the viewer only if every place above it does.
  let reach = true;
  const mark = (c: Crumb, open: boolean): Crumb => (openable ? { ...c, open } : c);
  for (const s of plan) {
    if (!isLooked(s)) {
      crumbs.push(mark(s, reach));
      continue;
    }
    const place = found[s.kind]?.get(s.id);
    // A hand-made path can pair ids from elsewhere; past the first mismatch nothing is named.
    foreign ||= !!place && s.under !== null && place.parentId !== s.under;
    if (!place || foreign) {
      complete = false;
      reach = false;
      continue;
    }
    reach &&= !!openable?.[s.kind]?.has(s.id);
    if (place.org)
      crumbs.push(
        mark(
          { kind: "org", name: place.org.name, path: `/o/${place.org.id}/overview` },
          !!openable?.org?.has(place.org.id),
        ),
      );
    crumbs.push(mark({ kind: s.kind, name: place.name, path: s.path }, reach));
  }
  return { crumbs, complete };
}

const refsOf = (plans: Step[][]) =>
  plans.flatMap((p) => p.filter(isLooked).map(({ kind, id }) => ({ kind, id })));

/** Each page as named places, in one lookup; a failed lookup names none. With `opens`, each crumb says whether that viewer can open it. */
export async function cameFromMany(
  pages: readonly (string | null)[],
  lookup: PlaceLookup,
  onError: (err: unknown) => void,
  opens?: PlaceLookup,
): Promise<Crumb[][]> {
  const plans = pages.map((p) => (p ? steps(p) : []));
  const refs = refsOf(plans);
  let found: Places = {};
  let openable: Places | undefined = opens && {};
  try {
    if (refs.length) found = await lookup(refs);
    if (opens && refs.length) {
      const orgs = Object.values(found).flatMap((m) =>
        [...(m?.values() ?? [])].flatMap((x) =>
          x.org ? [{ kind: "org" as const, id: x.org.id }] : [],
        ),
      );
      openable = await opens([...refs, ...orgs]);
    }
  } catch (err) {
    onError(err);
    return plans.map(() => []);
  }
  return plans.map((p) => named(p, found, openable).crumbs);
}

export async function cameFrom(
  page: string | null,
  lookup: PlaceLookup,
  onError: (err: unknown) => void,
): Promise<Crumb[]> {
  return (await cameFromMany([page], lookup, onError))[0] ?? [];
}

/** Per page: whether the lookup names every place in it; a screen with none to name passes. */
export async function namesAll(pages: readonly string[], lookup: PlaceLookup): Promise<boolean[]> {
  const plans = pages.map(steps);
  const refs = refsOf(plans);
  const found = refs.length ? await lookup(refs) : {};
  return plans.map((p) => named(p, found).complete);
}

/** Pages that are one thing someone can be asking about; lists and settings are not. */
export const THING_KINDS = [
  "project",
  "conversation",
  "chat",
  "report",
  "canvas",
  "presentation",
] as const;
export type ThingKind = (typeof THING_KINDS)[number];
export type About = { kind: ThingKind; id: string; path: string };

const isThing = (k: string): k is ThingKind => (THING_KINDS as readonly string[]).includes(k);

function thingIn(plan: Step[]): Omit<About, "path"> | null {
  const end = plan.at(-1);
  if (end?.kind === "report") {
    const project = plan.find((s) => s.kind === "project");
    return project && isLooked(project) ? { kind: "report", id: project.id } : null;
  }
  return end && isLooked(end) && end.last && isThing(end.kind)
    ? { kind: end.kind, id: end.id }
    : null;
}

/** The thing a dashboard path shows, by kind and id, with the path cleaned. */
export function aboutOf(page: string): About | null {
  const thing = thingIn(steps(page));
  return thing && { ...thing, path: cleanPath(page) };
}

function cleanPath(page: string): string {
  const segs = new URL(page, "http://dashboard").pathname.split("/").filter(Boolean);
  return `/${(LANGUAGE.test(segs[0] ?? "") ? segs.slice(1) : segs).join("/")}`;
}

/** A thing page as asked for, named. */
export type NamedThing = About & { name: string; crumbs: Crumb[] };

/** Thing pages whose every place the lookup names; any other path is left out. */
export async function namedThings(
  pages: readonly string[],
  lookup: PlaceLookup,
): Promise<NamedThing[]> {
  const wanted = pages.flatMap((page) => {
    const plan = steps(page);
    const thing = thingIn(plan);
    return thing ? [{ page, plan, thing }] : [];
  });
  const refs = refsOf(wanted.map((w) => w.plan));
  if (!refs.length) return [];
  const found = await lookup(refs);
  return wanted.flatMap(({ page, plan, thing }) => {
    const { crumbs, complete } = named(plan, found);
    const name = found[thing.kind === "report" ? "project" : thing.kind]?.get(thing.id)?.name;
    return complete && name ? [{ ...thing, path: page, name, crumbs }] : [];
  });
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
