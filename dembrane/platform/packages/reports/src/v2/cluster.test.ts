import { describe, expect, test } from "bun:test";
import type { Completer, CompletionRequest } from "@dembrane/llm";
import {
  bestRound,
  CLUSTER_SAMPLE_MAX,
  type ClusterItem,
  type ClusterRound,
  clusterPopcorns,
  clusterProblems,
  clusterSample,
  joinsTwoSubjects,
  type RunStep,
} from "./cluster";
import type { ExploreContext } from "./explore";

const quietLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => quietLogger,
} as unknown as import("@dembrane/observability").Logger;

const round = (labels: string[], assignment: number[]): ClusterRound => ({
  clusters: labels.map((label) => ({ label, definition: `${label}. Not: other.` })),
  assignment,
});

describe("cluster rules", () => {
  test("joinsTwoSubjects catches joined labels only", () => {
    for (const l of ["Buses and trains", "Parks / libraries", "Rent, repairs", "Bus vs train"]) {
      expect(joinsTwoSubjects(l)).toBe(true);
    }
    for (const l of ["Park benches", "Sandwich stalls", "Evening buses"]) {
      expect(joinsTwoSubjects(l)).toBe(false);
    }
  });

  test("clusterProblems names each revise trigger", () => {
    // 20 items: "Big" holds 6 (> 25%), "Tiny" 2 (< 3), "A and B" is joined, 3 in none (> 12%).
    const r = round(
      ["Big", "Tiny", "A and B", "Fine"],
      [0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, -1, -1, -1],
    );
    const problems = clusterProblems(r).join("\n");
    expect(problems).toContain('"Big" holds 6 of 20');
    expect(problems).toContain('"Tiny" holds only 2');
    expect(problems).toContain('"A and B" joins two things');
    expect(problems).toContain("3 of 20 fit no cluster");
    expect(
      clusterProblems(round(["A", "B", "C", "D"], [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3])),
    ).toEqual([]);
  });

  test("bestRound keeps the lowest penalty, earlier on a tie", () => {
    const clean = round(["A", "B", "C", "D"], [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, -1]);
    const joined = round(["A and B", "C", "D"], [0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2]);
    expect(bestRound([joined, clean, joined])).toBe(1);
    expect(bestRound([clean, clean])).toBe(0);
  });
});

describe("clusterPopcorns", () => {
  const topics = ["bus", "train", "park", "school", "housing"];
  // Popcorn ids repeat across conversations, so items are keyed by node id, not Popcorn id.
  const items: ClusterItem[] = topics.flatMap((topic, t) =>
    Array.from({ length: 8 }, (_, i) => ({
      id: `node-${t}-${i}`,
      code: `0${t + 1}.${i + 1}`,
      kind: "need" as const,
      phrase: `${topic} point ${i}`,
    })),
  );
  const fits: Record<string, string[]> = {
    bus: ["bus", "transport"],
    train: ["train", "transport"],
    park: ["park"],
    school: ["school"],
    housing: ["housing"],
  };

  function fake(designs: string[][], failAssign?: (req: CompletionRequest) => boolean) {
    const requests: CompletionRequest[] = [];
    let design = 0;
    const completer: Completer = {
      async complete(req) {
        requests.push(req);
        let text: string;
        if (req.group === "multi_modal_pro") {
          const labels = designs[Math.min(design++, designs.length - 1)] ?? [];
          text = JSON.stringify({
            clusters: labels.map((label) => ({ label, definition: `${label}. Not: other.` })),
          });
        } else {
          if (failAssign?.(req)) throw new Error("boom");
          const clusters = [...String(req.user).matchAll(/^(c\d+): ([^:]+):/gm)].map((m) => ({
            id: m[1] as string,
            label: (m[2] as string).toLowerCase(),
          }));
          const lines = [...String(req.user).matchAll(/^(\d+\.\d+) \[need\] (\w+) point/gm)];
          text = JSON.stringify({
            items: lines.map((m) => {
              const words = fits[m[2] as string] ?? [];
              const hit = clusters.find((c) => words.some((w) => c.label.includes(w)));
              return { code: m[1], cluster: hit?.id ?? "none" };
            }),
          });
        }
        return {
          text,
          finishReason: "stop",
          usage: { prompt: 5, completion: 5, total: 10 },
          sources: [],
        };
      },
      modelIdentity: (group) => `fake/${group}`,
    };
    const ctx: ExploreContext = {
      completer,
      logger: quietLogger,
      language: "en",
      userInstructions: "",
      reportId: 1,
    } as ExploreContext;
    const steps: string[] = [];
    const runStep: RunStep = (name, fn) => {
      steps.push(name);
      return fn();
    };
    return { ctx, runStep, steps, requests };
  }

  test("revises, keeps the best round rather than the last, and leaves the rest in none", async () => {
    const { ctx, runStep, steps, requests } = fake([
      ["Buses and trains", "Parks", "Schools", "Housing"], // joined and 16 of 40
      ["Buses", "Trains", "Parks", "Schools"], // clean, housing left over (8 of 40)
      ["Transport and housing", "Parks", "Schools"], // worse again
    ]);
    const { result, usage } = await clusterPopcorns("themes", items, ctx, runStep);

    expect(result?.round).toBe(2);
    expect(result?.clusters.map((c) => c.label)).toEqual(["Buses", "Trains", "Parks", "Schools"]);
    expect(result?.clusters[0]?.ids).toEqual(items.slice(0, 8).map((x) => x.id));
    expect(result?.none).toEqual(items.slice(32).map((x) => x.id));
    expect(steps.slice(0, 4)).toEqual([
      "themes:discover",
      "themes:assign:1:0",
      "themes:assign:1:1",
      "themes:revise:2",
    ]);
    expect(steps).toContain("themes:assign:4:1");
    // Every call counts, also those of discarded rounds: 4 designs and 2 assign batches a round.
    expect(usage.calls).toBe(12);
    expect(requests.find((r) => r.group === "text_fast")?.thinkingBudget).toBe(0);
  });

  test("a failed assign batch voids its round instead of filling none of the above", async () => {
    const { ctx, runStep } = fake(
      [
        ["Buses and trains", "Parks", "Schools", "Housing"],
        ["Buses", "Trains", "Parks", "Schools", "Housing"],
      ],
      (req) => String(req.user).includes("c5: Housing") && String(req.user).includes("01.1 [need]"),
    );
    const { result } = await clusterPopcorns("themes", items, ctx, runStep);
    expect(result?.round).toBe(1);
    expect(result?.none).toEqual([]);
  });

  test("no clusters when the best round leaves more than a third grey", async () => {
    const { ctx, runStep } = fake([["Parks", "Schools"]]);
    const { result } = await clusterPopcorns("themes", items, ctx, runStep);
    expect(result).toBeNull();
  });

  test("no clusters when discovery fails", async () => {
    const { ctx, runStep } = fake([[]]);
    const { result, usage } = await clusterPopcorns("narratives", items, ctx, runStep);
    expect(result).toBeNull();
    expect(usage.calls).toBe(1);
  });

  test("a big map designs on a spread sample, then sorts every Popcorn once", async () => {
    const big: ClusterItem[] = topics.flatMap((topic, t) =>
      Array.from({ length: 140 }, (_, i) => ({
        id: `big-${t}-${i}`,
        code: `${t + 1}.${i + 1}`,
        kind: "need" as const,
        phrase: `${topic} point ${i}`,
        conversationId: `conv-${i % 20}`,
      })),
    );
    const { ctx, runStep, steps, requests } = fake([
      ["Buses", "Trains", "Parks", "Schools", "Housing"],
    ]);
    const { result } = await clusterPopcorns("themes", big, ctx, runStep);

    const discover = String(requests[0]?.user);
    expect(discover.match(/\[need\]/g)).toHaveLength(CLUSTER_SAMPLE_MAX);
    expect(steps.filter((s) => s.startsWith("themes:assign:1:"))).toHaveLength(18);
    expect(steps.filter((s) => s.startsWith("themes:assign:all:"))).toHaveLength(20);
    expect(result?.clusters.map((c) => c.ids.length)).toEqual([140, 140, 140, 140, 140]);
    expect(result?.none).toEqual([]);
  });

  test("the sample takes projects, then their conversations, in turn", () => {
    const item = (projectId: string, conv: number, i: number): ClusterItem => ({
      id: `${projectId}-${conv}-${i}`,
      code: `${conv}.${i}`,
      kind: "need",
      phrase: "x",
      conversationId: `${projectId}-${conv}`,
      projectId,
    });
    const large = Array.from({ length: 900 }, (_, i) => item("a", i % 30, i));
    const small = Array.from({ length: 60 }, (_, i) => item("b", i % 3, i));
    const sample = clusterSample([...large, ...small]);

    expect(sample).toHaveLength(CLUSTER_SAMPLE_MAX);
    expect(sample.filter((x) => x.projectId === "b")).toHaveLength(60);
    const perConv = new Map<string, number>();
    for (const x of sample)
      perConv.set(x.conversationId ?? "", (perConv.get(x.conversationId ?? "") ?? 0) + 1);
    expect(new Set([...perConv].filter(([c]) => c.startsWith("a-")).map(([, n]) => n))).toEqual(
      new Set([18]),
    );
    // Input order, so the model reads codes in order.
    expect(sample).toEqual([...large, ...small].filter((x) => sample.includes(x)));
    expect(clusterSample(small)).toEqual(small);
  });
});
