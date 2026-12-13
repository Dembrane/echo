import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFeature } from "./feature";
import {
  type AdminEvidence,
  compareAdmin,
  current,
  type Directory,
  file,
  type History,
  type Input,
  manifestEntry,
  preview,
  previewBatch,
  type Row,
  withdraw,
} from "./legacy-evidence";

const origin = { system: "archive", tenant: "north" };
const organisation = { ...origin, ref: "legacy-72", id: "org-5", legalId: "NL:KVK:01234567" };
const first = { ...origin, ref: "room-1", id: "ws-2", owner: organisation.id };
const second = { ...origin, ref: "room-2", id: "ws-1", owner: organisation.id };
const person = { ...origin, person: "person-3", user: "app-user-2" };
const scope = { organisation: organisation.id, workspace: first.id };
const original: Row = {
  ...origin,
  document: "offer-52",
  revision: "1",
  kind: "offer",
  organisation: organisation.ref,
  legalId: organisation.legalId,
  scope: [first.ref, second.ref],
  signer: "former-signer",
  bytes: "synthetic signed original",
};

function proposal(input: Input, history: History) {
  const review = preview(input, history);
  if (typeof review === "string") throw new Error(`Unexpected hold: ${review}`);
  return review;
}

function rehearsal() {
  const directory: Directory = {
    organisations: [organisation],
    workspaces: [first, second],
    checks: "verified",
  };
  const input: Input = { row: { ...original }, directory, manifest: manifestEntry(original) };
  const admin: AdminEvidence = {
    source: person,
    scope,
    verifiedPeople: [person],
    activeAdmins: [{ ...scope, user: person.user }],
  };
  let history: History = [];
  let decision: ReturnType<typeof preview> | undefined;
  let authority: ReturnType<typeof compareAdmin> | undefined;
  const receive = (changes: Partial<Row>) => {
    input.row = { ...original, ...changes };
    input.manifest = manifestEntry(input.row);
  };
  const confirm = (beforeCommit?: () => void) => {
    const reviewed = proposal(input, history);
    beforeCommit?.();
    history = file([input], history, reviewed, "reviewer", "Checked against the original");
  };
  const undoFirst = () => {
    history = withdraw(history, history[0]!, "second reviewer", "Incorrect target");
  };
  const remap = () => {
    directory.workspaces = [{ ...first, id: "ws-3" }, second];
  };
  let competing: Input[] = [];
  const receiveBeforeFiling = (...incoming: Input[]) => {
    const approval = proposal(input, history);
    const batch = [input, ...incoming];
    competing = batch;
    history = file(batch, history, approval, "reviewer", "Reviewed the first source");
  };
  const anotherRegister = (id: string, legalId: string, claimsWorkspace = false): Input => {
    const other = { ...organisation, tenant: "south", id, legalId };
    const target = { ...first, tenant: other.tenant, ref: "room-south", owner: id };
    const row: Row = {
      ...original,
      tenant: other.tenant,
      legalId,
      scope: claimsWorkspace ? [target.ref] : "organisation",
      bytes: "independent original",
    };
    return {
      row,
      manifest: manifestEntry(row),
      directory: {
        ...directory,
        organisations: [other],
        workspaces: claimsWorkspace ? [target] : [],
      },
    };
  };
  const steps: Record<string, () => void> = {
    "When a second tenant reuses the source references for another customer": () => {
      const other = anotherRegister("org-6", "NL:KVK:09999999");
      const row = { ...other.row, scope: [first.ref] };
      other.row = row;
      other.manifest = manifestEntry(row);
      other.directory.workspaces = [{ ...first, tenant: row.tenant, id: "ws-4", owner: "org-6" }];
      competing = [input, other];
    },
    "Then each proposed link names only its own organisation and workspaces": () => {
      expect(previewBatch(competing, [])).toMatchObject([
        { link: { organisation: "org-5", workspaces: ["ws-1", "ws-2"] } },
        { link: { organisation: "org-6", workspaces: ["ws-4"] } },
      ]);
    },
    "Given the original names no signer": () => receive({ signer: " " }),
    "Given the person and the mapping both lack a source tenant": () => {
      admin.source = { ...person, tenant: "" };
      admin.verifiedPeople = [{ ...person, tenant: "" }];
    },
    "When another register gives this organisation a different legal identifier": () =>
      receiveBeforeFiling(anotherRegister(organisation.id, "NL:KVK:09999999")),
    "When another register maps the same legal identifier to a second organisation": () =>
      receiveBeforeFiling(anotherRegister("org-6", organisation.legalId)),
    "When another register places this workspace under a different owner": () =>
      receiveBeforeFiling(anotherRegister("org-6", "NL:KVK:09999999", true)),
    "When a conflicting revision and a copy arrive before filing": () => {
      const replacement = { ...original, bytes: "different bytes" };
      const copy = { ...original, document: "other-ref" };
      receiveBeforeFiling(
        { ...input, row: replacement, manifest: manifestEntry(replacement) },
        { ...input, row: copy, manifest: manifestEntry(copy) },
      );
    },
    "Given a signed agreement covering two verified workspaces": () =>
      expect(input.row.scope).toHaveLength(2),
    "Given an organisation-wide agreement for a team with no workspaces": () => {
      directory.workspaces = [];
      receive({ scope: "organisation" });
    },
    "Given a signed agreement with no confirmed scope": () => receive({ scope: null }),
    "Given only an organisation from a different source tenant with the same reference": () => {
      directory.organisations = [{ ...organisation, tenant: "south" }];
    },
    "Given two organisations with the same registry number": () => {
      directory.organisations = [organisation, { ...organisation, ref: "another", id: "org-6" }];
    },
    "Given a registry number that differs by a leading zero": () =>
      receive({ legalId: "NL:KVK:1234567" }),
    "Given one workspace now belongs to another organisation": () => {
      directory.workspaces = [{ ...first, owner: "org-6" }, second];
    },
    "Given a neighbouring row has supplied the signer since the manifest was sealed": () => {
      input.row = { ...original, signer: "other-signer" };
    },
    "Given an agreement already filed": confirm,
    "Given the source issues a new manifest with changed bytes for the same revision": () =>
      receive({ bytes: "new" }),
    "Given the same bytes appear under a second source ID": () => receive({ document: "copy" }),
    "Given the same bytes appear under a second source ID with different scope": () =>
      receive({ document: "copy", scope: [first.ref] }),
    "Given a signed amendment arrives as a new revision": () =>
      receive({ revision: "2", kind: "amendment", bytes: "synthetic amendment" }),
    "Given a verified person with an active admin membership in this workspace": () =>
      expect(admin.activeAdmins).toHaveLength(1),
    "Given a verified person who administers only a different workspace": () => {
      admin.activeAdmins = [{ ...scope, workspace: second.id, user: person.user }];
    },
    "Given two accounts for the same source person": () => {
      admin.verifiedPeople = [person, { ...person, user: "app-user-8" }];
    },
    "When the original admin list is checked": () => {
      authority = compareAdmin(admin);
    },
    "When the transfer is previewed": () => {
      decision = preview(input, history);
    },
    "When a reviewer files the proposed link": confirm,
    "When a reviewer confirms after a workspace has been remapped": () => confirm(remap),
    "When a reviewer confirms after a privacy hold": () =>
      confirm(() => {
        directory.checks = "privacy hold";
      }),
    "When a reviewer withdraws that link twice": () => {
      undoFirst();
      undoFirst();
    },
    "When a reviewer withdraws that link and approves a correction": () => {
      undoFirst();
      remap();
      confirm();
    },
    "When the old withdrawal arrives again": undoFirst,
    "Then the only change is a historical link to both workspaces": () => {
      expect(history).toEqual([
        {
          kind: "file",
          revision: 0,
          actor: "reviewer",
          reason: "Checked against the original",
          link: {
            key: '["archive","north","offer-52","1"]',
            binding: input.manifest,
            digest: expect.stringMatching(/^[a-f0-9]{64}$/),
            organisation: "org-5",
            workspaces: ["ws-1", "ws-2"],
          },
        },
      ]);
    },
    "Then the evidence belongs to the organisation alone": () => {
      expect(history[0]?.link).toMatchObject({ organisation: "org-5", workspaces: [] });
    },
    "Then the existing filing is recognised without a second change": () => {
      expect(decision).toBe("already filed");
      expect(history).toHaveLength(1);
    },
    "Then two sources identify one original": () => {
      const links = [...current(history).values()];
      expect(links).toHaveLength(2);
      expect(links[0]!.digest).toBe(links[1]!.digest);
    },
    "Then both revisions are preserved separately": () => {
      expect(new Set([...current(history).values()].map((l) => l.digest)).size).toBe(2);
    },
    "Then nothing changes": () => expect(history).toEqual([]),
    "Then one withdrawal follows the original filing and no link is active": () => {
      expect(history.map((h) => h.kind)).toEqual(["file", "withdraw"]);
      expect(history[1]?.link).toEqual(history[0]?.link);
      expect(current(history).size).toBe(0);
    },
    "Then the corrected link remains active": () => {
      expect(history).toHaveLength(3);
      expect([...current(history).values()].map((l) => l.workspaces)).toEqual([["ws-1", "ws-3"]]);
    },
    "Then the person is a current admin for this workspace": () =>
      expect(authority).toBe("current admin"),
    "Then the role goes to authority review": () => expect(authority).toBe("authority review"),
    "Then the person goes to identity review": () => expect(authority).toBe("identity review"),
  };
  for (const check of ["privacy hold", "partner decision", "signature pending"] as const) {
    steps[`Given an agreement subject to "${check}"`] = () => {
      directory.checks = check;
    };
  }
  return (key: string) => {
    const hold = /^Then the row waits for "([^"]+)"$/.exec(key);
    if (hold) return expect(decision).toBe(hold[1]!);
    const group = /^Then every row waits for "([^"]+)" in either order$/.exec(key);
    if (group) {
      if (competing.length < 2) throw new Error("Missing competing claims");
      const expected = competing.map(() => group[1]!);
      expect(previewBatch(competing, [])).toEqual(expected);
      expect(previewBatch([...competing].reverse(), [])).toEqual(expected);
      return;
    }
    const step = steps[key];
    if (!step) throw new Error(`Unknown transfer step: ${key}`);
    step();
  };
}

describe("legacy-evidence.feature (synthetic rehearsal only)", () => {
  const content = readFileSync(
    join(import.meta.dir, "..", "specs", "legacy-evidence.feature"),
    "utf8",
  );
  for (const scenario of parseFeature(content)) {
    test(scenario.name, () => {
      const run = rehearsal();
      for (const { phase, text } of scenario.steps) run(`${phase} ${text}`);
    });
  }
});

test("Reconcile every source row before filing, regardless of spreadsheet order", () => {
  function row(
    document: string,
    bytes: string,
    changes: Partial<Row> = {},
    checks: Directory["checks"] = "verified",
  ): Input {
    const source = { ...original, document, bytes, ...changes };
    return {
      row: source,
      directory: { organisations: [organisation], workspaces: [first, second], checks },
      manifest: manifestEntry(source),
    };
  }
  const clean = row("A", "A");
  const batch = [
    clean,
    clean,
    row("B", "A"),
    row("C", "C", { scope: "organisation" }),
    row("D", "D"),
    row("D", "D-changed"),
    row("E", "E"),
    row("F", "E", { scope: [first.ref] }),
    row("G", "G", {}, "privacy hold"),
    row("H", "G"),
    row("I", "I", { organisation: "missing" }),
    row("J", "J", { scope: null }),
  ];
  for (const order of [batch, [...batch].reverse(), [...batch.slice(5), ...batch.slice(0, 5)]]) {
    const outcomes = previewBatch(order, []);
    const proposals = outcomes.filter((v) => typeof v !== "string");
    expect(proposals.map((v) => v.link.key).sort()).toEqual(
      ["A", "B", "C"].map((id) => JSON.stringify(["archive", "north", id, "1"])),
    );
    expect(outcomes.filter((v) => typeof v === "string").sort()).toEqual([
      "privacy hold",
      "repeat",
      "source conflict",
      "source conflict",
      "target conflict",
      "target conflict",
      "target conflict",
      "unknown scope",
      "unmatched organisation",
    ]);
    // Someone viewed E in isolation before its conflicting copy arrived.
    expect(file(order, [], proposal(batch[6]!, []), "reviewer", "Confirmed evidence")).toEqual([]);
    let history: History = [];
    for (const selected of proposals) {
      const refreshed = previewBatch(order, history).find(
        (v) => typeof v !== "string" && v.link.key === selected.link.key,
      );
      if (!refreshed || typeof refreshed === "string") throw new Error("Missing proposal");
      history = file(order, history, refreshed, "reviewer", "Confirmed evidence");
    }
    expect(history).toHaveLength(3);
    expect(new Set(history.map((h) => h.link.digest)).size).toBe(2);
    expect(previewBatch(order, history).filter((v) => typeof v !== "string")).toEqual([]);
  }
});

test("An approval needs a reviewer, reason and the current version", () => {
  const input: Input = {
    row: original,
    manifest: manifestEntry(original),
    directory: { organisations: [organisation], workspaces: [first, second], checks: "verified" },
  };
  const reviewed = proposal(input, []);
  expect(file([input], [], reviewed, "", "Verified")).toEqual([]);
  expect(file([input], [], reviewed, "reviewer", " ")).toEqual([]);
  const history = file([input], [], reviewed, "reviewer", "Verified");
  const after = withdraw(history, history[0]!, "reviewer", "Incorrect link");
  expect(file([input], after, reviewed, "reviewer", "Verified")).toBe(after);
});
