import { describe, expect, test } from "bun:test";
import {
  aboutOf,
  type Crumb,
  cameFrom,
  cameFromMany,
  namedThings,
  namesAll,
  type PlaceRef,
  type Places,
} from "../src/came-from";

const ORG = "0199a1bd-0000-7000-8000-0000000000c1";
const WS = "0199a1bd-0000-7000-8000-0000000000d1";
const P = "0199a1bd-0000-7000-8000-0000000000e1";
const CONV = "0199a1bd-0000-7000-8000-0000000000f1";
const CHAT = "0199a1bd-0000-7000-8000-0000000000a2";
const GONE = "0199a1bd-0000-7000-8000-0000000000b2";
const OLD_P = "0199a1bd-0000-7000-8000-0000000000b3";
const THEIR_WS = "0199a1bd-0000-7000-8000-0000000000b4";
const THEIR_P = "0199a1bd-0000-7000-8000-0000000000b5";
const THEIR_CONV = "0199a1bd-0000-7000-8000-0000000000b6";

const db: Places = {
  org: new Map([[ORG, { name: "Anna Co" }]]),
  workspace: new Map([[WS, { name: "Anna Research", org: { id: ORG, name: "Anna Co" } }]]),
  project: new Map([
    [P, { name: "Council survey", parentId: WS }],
    [OLD_P, { name: "Old survey", parentId: GONE }],
    [THEIR_P, { name: "Their project", parentId: THEIR_WS }],
  ]),
  conversation: new Map([
    [CONV, { name: "Group 3", parentId: P }],
    [THEIR_CONV, { name: "Their participant", parentId: THEIR_P }],
  ]),
  chat: new Map([[CHAT, { name: "Themes so far", parentId: P }]]),
  canvas: new Map([
    ["41", { name: "Live wall", parentId: P }],
    ["43", { name: "Their wall", parentId: THEIR_P }],
  ]),
  presentation: new Map([["42", { name: "Evening deck", parentId: P }]]),
};

function fakeDb() {
  const asked: PlaceRef[][] = [];
  const lookup = async (refs: readonly PlaceRef[]): Promise<Places> => {
    asked.push([...refs]);
    const out: Places = {};
    for (const r of refs) {
      const hit = db[r.kind]?.get(r.id);
      if (hit) out[r.kind] = new Map([...(out[r.kind] ?? []), [r.id, hit]]);
    }
    return out;
  };
  return { asked, lookup };
}

const trail = async (path: string | null) => {
  const { asked, lookup } = fakeDb();
  const url = path === null ? null : `https://dash.example${path}`;
  return { crumbs: await cameFrom(url, lookup, () => {}), asked };
};

const project = `/w/${WS}/projects/${P}`;
const head: Crumb[] = [
  { kind: "org", name: "Anna Co", path: `/o/${ORG}/overview` },
  { kind: "workspace", name: "Anna Research", path: `/w/${WS}/home` },
  { kind: "project", name: "Council survey", path: `${project}/home` },
];

describe("cameFrom", () => {
  test("a conversation page names its org, workspace, project and conversation in one lookup", async () => {
    const { crumbs, asked } = await trail(`/nl-NL${project}/conversations/${CONV}`);
    expect(crumbs).toEqual([
      ...head,
      { kind: "conversation", name: "Group 3", path: `${project}/conversations/${CONV}` },
    ]);
    expect(asked).toHaveLength(1);
  });

  test("chats, canvases and presentations are named and link to their own page", async () => {
    expect((await trail(`/en-US${project}/chats/${CHAT}`)).crumbs.at(-1)).toEqual({
      kind: "chat",
      name: "Themes so far",
      path: `${project}/chats/${CHAT}`,
    });
    expect((await trail(`${project}/canvases/41`)).crumbs.at(-1)).toEqual({
      kind: "canvas",
      name: "Live wall",
      path: `${project}/canvases/41`,
    });
    expect((await trail(`${project}/present/42/edit`)).crumbs.at(-1)).toEqual({
      kind: "presentation",
      name: "Evening deck",
      path: `${project}/present/42/edit`,
    });
  });

  test("a named screen ends the trail and links to the page itself", async () => {
    const cases: [string, Crumb[]][] = [
      [
        `/de-DE${project}/portal/welcome`,
        [...head, { kind: "page", name: "Portal settings", path: `${project}/portal/welcome` }],
      ],
      [
        `${project}/analysis/recipes/7`,
        [...head, { kind: "page", name: "Analysis", path: `${project}/analysis/recipes/7` }],
      ],
      [
        `${project}/report`,
        [...head, { kind: "report", name: "Report", path: `${project}/report` }],
      ],
      [
        `/w/${WS}/settings/members`,
        [
          ...head.slice(0, 2),
          { kind: "page", name: "Settings", path: `/w/${WS}/settings/members` },
        ],
      ],
      [
        `/o/${ORG}/settings/billing`,
        [head[0] as Crumb, { kind: "page", name: "Settings", path: `/o/${ORG}/settings/billing` }],
      ],
      [
        `/o/${ORG}/room`,
        [head[0] as Crumb, { kind: "page", name: "Shared room", path: `/o/${ORG}/room` }],
      ],
      [
        "/staff/objects/policy-grants",
        [{ kind: "page", name: "Staff tables", path: "/staff/objects/policy-grants" }],
      ],
      [`/o/${ORG}/overview`, [head[0] as Crumb]],
      [`/o/${ORG}`, [head[0] as Crumb]],
      [`/o/${ORG}/a-tab-added-later/x`, [head[0] as Crumb]],
      [
        `/o/${ORG}/agents`,
        [head[0] as Crumb, { kind: "page", name: "Agents", path: `/o/${ORG}/agents` }],
      ],
      [
        `/w/${WS.toUpperCase()}/home`,
        [head[0] as Crumb, { ...head[1], path: `/w/${WS.toUpperCase()}/home` } as Crumb],
      ],
      [`/en-US/support/${GONE}`, [{ kind: "page", name: "Support", path: `/support/${GONE}` }]],
      ["/en-US/o", [{ kind: "page", name: "Organisations", path: "/o" }]],
      [
        `/admin/accounts/${ORG}`,
        [{ kind: "page", name: "Accounts", path: `/admin/accounts/${ORG}` }],
      ],
    ];
    for (const [path, want] of cases) expect((await trail(path)).crumbs).toEqual(want);
  });

  test("a place that no longer exists is left out and the rest stays", async () => {
    expect((await trail(`${project}/conversations/${GONE}`)).crumbs).toEqual(head);
    expect((await trail(`${project}/canvases/not-a-number`)).crumbs).toEqual(head);
    const orphan = `/w/${GONE}/projects/${OLD_P}`;
    expect((await trail(`${orphan}/report`)).crumbs).toEqual([
      { kind: "project", name: "Old survey", path: `${orphan}/home` },
      { kind: "report", name: "Report", path: `${orphan}/report` },
    ]);
  });

  test("a place filed under another parent than the path names is left out, with all under it", async () => {
    const crafted = `/w/${WS}/projects/${THEIR_P}`;
    expect((await trail(`${crafted}/conversations/${THEIR_CONV}`)).crumbs).toEqual(
      head.slice(0, 2),
    );
    expect((await trail(`${project}/conversations/${THEIR_CONV}`)).crumbs).toEqual(head);
    expect((await trail(`${project}/canvases/43`)).crumbs).toEqual(head);
  });

  test("unknown paths, malformed ids and no page give no trail and ask nothing", async () => {
    for (const path of [
      null,
      "/",
      `${project}/nonsense`,
      "/w/not-an-id/home",
      "/fr-FR/release-notes/extra",
    ]) {
      const { crumbs, asked } = await trail(path);
      expect([path, crumbs]).toEqual([path, []]);
      expect(asked.flat()).toEqual([]);
    }
  });

  test("a failed lookup gives no trail and is reported, never thrown", async () => {
    const seen: unknown[] = [];
    const failing = async () => {
      throw new Error("db down");
    };
    const url = `https://dash.example${project}/conversations/${CONV}`;
    expect(await cameFrom(url, failing, (err) => seen.push(err))).toEqual([]);
    expect(seen).toHaveLength(1);
    expect(await cameFrom("not a url", failing, (err) => seen.push(err))).toEqual([]);
  });
});

describe("cameFromMany", () => {
  test("names every page of a trail in one lookup, each on its own", async () => {
    const { asked, lookup } = fakeDb();
    const pages = [`${project}/conversations/${CONV}`, `/w/${WS}/settings/members`, null, "/x"];
    expect(await cameFromMany(pages, lookup, () => {})).toEqual([
      [
        ...head,
        { kind: "conversation", name: "Group 3", path: `${project}/conversations/${CONV}` },
      ],
      [...head.slice(0, 2), { kind: "page", name: "Settings", path: `/w/${WS}/settings/members` }],
      [],
      [],
    ]);
    expect(asked).toHaveLength(1);
  });

  test("a failed lookup leaves every page unnamed and is reported", async () => {
    const seen: unknown[] = [];
    const failing = async () => {
      throw new Error("db down");
    };
    expect(await cameFromMany([project, project], failing, (e) => seen.push(e))).toEqual([[], []]);
    expect(seen).toHaveLength(1);
  });
});

describe("aboutOf", () => {
  test("a conversation, chat, project, report, canvas or presentation page is a thing", () => {
    const cases: [string, ReturnType<typeof aboutOf>][] = [
      [project, { kind: "project", id: P, path: project }],
      [`/nl-NL${project}/home`, { kind: "project", id: P, path: `${project}/home` }],
      [
        `${project}/conversations/${CONV}/transcript`,
        { kind: "conversation", id: CONV, path: `${project}/conversations/${CONV}/transcript` },
      ],
      [`${project}/chats/${CHAT}`, { kind: "chat", id: CHAT, path: `${project}/chats/${CHAT}` }],
      [`${project}/canvases/41`, { kind: "canvas", id: "41", path: `${project}/canvases/41` }],
      [
        `${project}/present/42/edit`,
        { kind: "presentation", id: "42", path: `${project}/present/42/edit` },
      ],
      [`${project}/report`, { kind: "report", id: P, path: `${project}/report` }],
    ];
    for (const [path, want] of cases) expect([path, aboutOf(path)]).toEqual([path, want]);
  });

  test("lists, settings, workspaces, orgs and unknown pages are not", () => {
    for (const path of [
      `${project}/conversations`,
      `${project}/portal/welcome`,
      `${project}/chats/new`,
      `/w/${WS}/home`,
      `/o/${ORG}/overview`,
      "/settings/account",
      `${project}/canvases/not-a-number`,
      "/support",
      "",
    ])
      expect([path, aboutOf(path)]).toEqual([path, null]);
  });
});

describe("namedThings", () => {
  test("names each thing page with its crumbs, as asked", async () => {
    const { asked, lookup } = fakeDb();
    const conv = `/en-US${project}/conversations/${CONV}`;
    const report = `${project}/report`;
    expect(await namedThings([conv, report, `/w/${WS}/home`], lookup)).toEqual([
      {
        path: conv,
        kind: "conversation",
        id: CONV,
        name: "Group 3",
        crumbs: [
          ...head,
          { kind: "conversation", name: "Group 3", path: `${project}/conversations/${CONV}` },
        ],
      },
      {
        path: report,
        kind: "report",
        id: P,
        name: "Council survey",
        crumbs: [...head, { kind: "report", name: "Report", path: report }],
      },
    ]);
    expect(asked).toHaveLength(1);
  });

  test("a path with any place missing or filed elsewhere is left out entirely", async () => {
    const { lookup } = fakeDb();
    expect(
      await namedThings(
        [
          `${project}/conversations/${GONE}`,
          `${project}/conversations/${THEIR_CONV}`,
          `/w/${WS}/projects/${THEIR_P}/conversations/${THEIR_CONV}`,
          `/w/${GONE}/projects/${OLD_P}`,
        ],
        lookup,
      ),
    ).toEqual([]);
  });

  test("nothing to name asks nothing", async () => {
    const { asked, lookup } = fakeDb();
    expect(await namedThings(["/settings", `/w/${WS}/home`], lookup)).toEqual([]);
    expect(asked).toEqual([]);
  });
});

describe("namesAll", () => {
  test("a page passes only when every place in it is named; screens with none to name pass", async () => {
    const { asked, lookup } = fakeDb();
    expect(
      await namesAll(
        [
          `${project}/conversations/${CONV}`,
          `${project}/conversations/${GONE}`,
          `/w/${WS}/projects/${THEIR_P}`,
          "/settings/account",
          "/release-notes",
        ],
        lookup,
      ),
    ).toEqual([true, false, false, true, true]);
    expect(asked).toHaveLength(1);
  });
});

describe("every dashboard path is named for staff", () => {
  // Kept in step with the router by frontend/src/DashboardRouter.paths.test.ts.
  const PATHS: string[] = require("../src/dashboard-paths.json");
  // Pages nobody signed in stays on: redirects, signed-out screens, debug, the room's screens.
  const UNNAMED = [
    "/",
    "/*",
    "/check-your-email",
    "/invite/accept",
    "/login",
    "/password-reset",
    "/present/public/:token",
    "/present/screen/:presentationId",
    "/projects",
    "/projects/:projectId/*",
    "/projects/new",
    "/r/:shareToken",
    "/register",
    "/request-password-reset",
    "/unsubscribe/:token",
    "/verify-email",
    "/verify/:code",
    "/w/:workspaceId/projects",
    "/w/:workspaceId/projects/:projectId/",
    "/w/:workspaceId/projects/:projectId/debug",
    "/w/:workspaceId/projects/:projectId/integrations",
    "/w/:workspaceId/projects/:projectId/overview",
    "/w/:workspaceId/projects/:projectId/portal-editor",
    "/w/:workspaceId/projects/:projectId/sharing",
  ];
  const SAMPLE: Record<string, string> = {
    organisationId: ORG,
    workspaceId: WS,
    projectId: P,
    conversationId: CONV,
    chatId: CHAT,
    canvasId: "41",
    presentationId: "42",
  };
  const visit = (path: string) =>
    path
      .split("/")
      .filter((s) => s && s !== "*")
      .map((s) => (s.startsWith(":") ? (SAMPLE[s.slice(1).replace("?", "")] ?? "x") : s))
      .join("/");

  test("the unnamed list only holds real paths", () => {
    expect(UNNAMED.filter((p) => !PATHS.includes(p))).toEqual([]);
  });

  test("every other path names at least one place or page", async () => {
    const { lookup } = fakeDb();
    const unnamed: string[] = [];
    for (const path of PATHS.filter((p) => !UNNAMED.includes(p)))
      if (!(await cameFrom(`/${visit(path)}`, lookup, () => {})).length) unnamed.push(path);
    expect(unnamed).toEqual([]);
  });
});
