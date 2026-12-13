import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { grantedStaffPolicies, STAFF_POLICIES, type StaffPolicy } from "@dembrane/access";
import {
  decideGrant,
  GRANT_TRANSITIONS,
  type GrantEvent,
  type GrantRecord,
  type GrantState,
  grantState,
  grantsForGood,
} from "../src/policy-grant-machine";

const PLATFORM = join(import.meta.dir, "..", "..", "..");
const FEATURE = join(import.meta.dir, "..", "specs", "staff-policy-grant.feature");

interface Scenario {
  readonly name: string;
  readonly steps: readonly { readonly phase: "Given" | "When" | "Then"; readonly text: string }[];
}

function parseFeature(content: string): Scenario[] {
  const scenarios: { name: string; steps: Scenario["steps"][number][] }[] = [];
  let phase: "Given" | "When" | "Then" = "Given";
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("Scenario:")) {
      scenarios.push({ name: line.slice("Scenario:".length).trim(), steps: [] });
      phase = "Given";
      continue;
    }
    const m = /^(Given|When|Then|And)\s+(.+)$/.exec(line);
    if (!m || !scenarios.length) continue;
    if (m[1] !== "And") phase = m[1] as typeof phase;
    scenarios.at(-1)!.steps.push({ phase, text: m[2]! });
  }
  return scenarios;
}

/** One scenario's people, their grant rows, the clock and the last outcome. */
function world() {
  const rows = new Map<string, GrantRecord[]>();
  let now = new Date("2026-12-11T10:00:00Z");
  let seq = 0;
  let last: { refused: string | null; writes: number } = { refused: null, writes: 0 };
  const of = (who: string) => {
    if (!rows.has(who)) rows.set(who, []);
    return rows.get(who)!;
  };
  const held = (who: string) => grantedStaffPolicies(of(who), now);
  const add = (who: string, policy: StaffPolicy, access: "read" | "write") =>
    of(who).push({ id: `g${++seq}`, policy, access, expiresAt: null, revokedAt: null });
  const apply = (actor: string, target: string, event: GrantEvent) => {
    const d = decideGrant(event, {
      now,
      rows: of(target),
      actorMayGrant: held(actor).staffPolicies.includes("staff:grant"),
      targetIsOnlyGranter: ![...rows.entries()].some(
        ([who, r]) => who !== target && grantsForGood(r, now),
      ),
    });
    if (typeof d === "string") {
      last = { refused: d, writes: 0 };
      return;
    }
    for (const w of d.writes) {
      if (w.kind === "close") {
        const i = of(target).findIndex((r) => r.id === w.rowId);
        of(target)[i] = { ...of(target)[i]!, revokedAt: now };
      } else
        of(target).push({
          id: `g${++seq}`,
          policy: w.policy,
          access: w.access,
          expiresAt: w.expiresAt,
          revokedAt: null,
        });
    }
    last = { refused: null, writes: d.writes.length };
  };
  const day = (d: string) =>
    new Date(`${d.replace(" ", "T")}${d.includes(":") ? "" : "T10:00"}:00Z`);
  const policy = (p: string) => {
    expect(STAFF_POLICIES).toContain(p as StaffPolicy);
    return p as StaffPolicy;
  };

  const steps: [RegExp, Scenario["steps"][number]["phase"][], (...m: string[]) => void][] = [
    [/^(\w+) holds nothing$/, ["Given"], (who) => void of(who!)],
    [
      /^(\w+) holds "([^"]+)" (to change|read only)$/,
      ["Given"],
      (who, p, level) => add(who!, policy(p!), level === "read only" ? "read" : "write"),
    ],
    [
      /^the time is (.+)$/,
      ["Given", "When"],
      (t) => {
        now = day(t!);
      },
    ],
    [
      /^(\w+) grants (\w+) "([^"]+)" (to change|read only)(?: until (\S+))? because "([^"]*)"$/,
      ["When"],
      (actor, target, p, level, until, reason) =>
        apply(actor!, target!, {
          type: "GRANT",
          policy: policy(p!),
          access: level === "read only" ? "read" : "write",
          expiresAt: until ? day(until) : null,
          reason: reason!,
        }),
    ],
    [
      /^(\w+) revokes (\w+)'s "([^"]+)" because "([^"]*)"$/,
      ["When"],
      (actor, target, p, reason) =>
        apply(actor!, target!, { type: "REVOKE", policy: policy(p!), reason: reason! }),
    ],
    [
      /^(\w+)'s "([^"]+)" is "(\w+)"$/,
      ["Then"],
      (who, p, state) => expect(grantState(of(who!), policy(p!), now)).toBe(state as GrantState),
    ],
    [
      /^(\w+) holds "([^"]+)" (to change|read only)$/,
      ["Then"],
      (who, p, level) => {
        const h = held(who!);
        expect(level === "read only" ? h.staffReadOnly : h.staffPolicies).toContain(policy(p!));
      },
    ],
    [
      /^(\w+) does not hold "([^"]+)" to change$/,
      ["Then"],
      (who, p) => expect(held(who!).staffPolicies).not.toContain(policy(p!)),
    ],
    [/^it is refused as "(\w+)"$/, ["Then"], (why) => expect(last.refused).toBe(why!)],
    [/^nothing is written$/, ["Then"], () => expect(last).toEqual({ refused: null, writes: 0 })],
    [
      /^(\w+) has (\d+) "([^"]+)" grants on the trail, (\d+) of them revoked$/,
      ["Then"],
      (who, total, p, revoked) => {
        const mine = of(who!).filter((r) => r.policy === policy(p!));
        expect([mine.length, mine.filter((r) => r.revokedAt).length]).toEqual([
          Number(total),
          Number(revoked),
        ]);
      },
    ],
  ];

  return (step: Scenario["steps"][number]) => {
    for (const [re, phases, run] of steps) {
      const m = re.exec(step.text);
      if (m && phases.includes(step.phase)) return run(...m.slice(1));
    }
    throw new Error(`No step matches: ${step.phase} ${step.text}`);
  };
}

describe("staff-policy-grant.feature", () => {
  for (const s of parseFeature(readFileSync(FEATURE, "utf8")))
    test(s.name, () => {
      const run = world();
      for (const step of s.steps) run(step);
    });
});

describe("policy grant machine", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  const rowsIn: Record<GrantState, GrantRecord[]> = {
    none: [],
    active: [{ id: "a", policy: "staff:audit", access: "write", expiresAt: null, revokedAt: null }],
    expired: [
      {
        id: "a",
        policy: "staff:audit",
        access: "write",
        expiresAt: new Date("2026-12-01T00:00:00Z"),
        revokedAt: null,
      },
    ],
    revoked: [
      {
        id: "a",
        policy: "staff:audit",
        access: "write",
        expiresAt: null,
        revokedAt: new Date("2026-12-01T00:00:00Z"),
      },
    ],
  };
  const events: Record<GrantEvent["type"], GrantEvent> = {
    GRANT: {
      type: "GRANT",
      policy: "staff:audit",
      access: "write",
      expiresAt: null,
      reason: "A reason long enough",
    },
    REVOKE: { type: "REVOKE", policy: "staff:audit", reason: "A reason long enough" },
  };
  const writesOf = (kinds: string[]) =>
    kinds.length === 0
      ? "none"
      : kinds.length === 2
        ? "close and open"
        : (kinds[0] as "open" | "close");

  test("every state and event is a listed transition, and does what the list says", () => {
    const seen = new Set<string>();
    for (const from of Object.keys(rowsIn) as GrantState[])
      for (const type of Object.keys(events) as GrantEvent["type"][]) {
        const listed = GRANT_TRANSITIONS.filter((t) => t.from === from && t.event === type);
        expect(listed).toHaveLength(1);
        const d = decideGrant(events[type], {
          now,
          rows: rowsIn[from],
          actorMayGrant: true,
          targetIsOnlyGranter: false,
        });
        if (typeof d === "string") throw new Error(`${from} ${type} refused: ${d}`);
        expect({ from: d.from, to: d.to, writes: writesOf(d.writes.map((w) => w.kind)) }).toEqual({
          from,
          to: listed[0]!.to,
          writes: listed[0]!.writes,
        });
        seen.add(`${from} ${type}`);
      }
    expect(seen.size).toBe(GRANT_TRANSITIONS.length);
  });

  test("only the access matrix storage writes staff_policy_grant", () => {
    // Every write goes through the machine there. scripts/seed-access-matrix-demo.ts seeds a
    // local database only and is outside apps/ and packages/.
    const writers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === "test") continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith(".ts") && !path.endsWith(".test.ts")) {
          const src = readFileSync(path, "utf8");
          if (/\.(insert|update|delete)\(\s*(schema\.)?staff_policy_grant\b/.test(src))
            writers.push(path.slice(PLATFORM.length + 1));
        }
      }
    };
    walk(join(PLATFORM, "apps"));
    walk(join(PLATFORM, "packages"));
    expect(writers).toEqual(["packages/staff/src/access-matrix-storage.ts"]);
  });

  test("migration 0084 grants only the original policies, excluding signal access and domain review", () => {
    const sql = readFileSync(
      join(PLATFORM, "packages", "db", "migrations", "0084_expand_staff_security.sql"),
      "utf8",
    );
    const listed = /unnest\(ARRAY\[([^\]]+)\]\)/.exec(sql)?.[1]?.match(/'staff:[a-z_]+'/g) ?? [];
    expect(listed.map((p) => p.slice(1, -1))).toEqual(
      STAFF_POLICIES.filter((p) => p !== "staff:gtm_signals" && p !== "staff:gtm_match"),
    );
  });
});
