import { describe, expect, test } from "bun:test";
import { THEME_COLOR_TOKENS } from "./contract";
import { buildThemes, fallbackThemeTitle, themesFromGroups } from "./themes";

describe("themes", () => {
  test("fallbackThemeTitle picks distinctive words for a theme", () => {
    const title = fallbackThemeTitle(
      ["evening buses stop early", "buses lighting is poor", "riders miss evening buses"],
      [
        "school gate crossing needs zebra",
        "school teachers request quiet space",
        "library study hours end early",
      ],
    );
    expect(title).toContain("buses");
    expect(title).toContain("evening");
    expect(title.length).toBeLessThanOrEqual(80);
  });

  test("buildThemes partitions a tree into SpecThemes with template author and null title", () => {
    const sortedPopcornIds = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];
    const edges = [
      { a: 0, b: 1, distance: 0.1 },
      { a: 1, b: 2, distance: 0.1 },
      { a: 2, b: 3, distance: 0.1 },
      { a: 3, b: 4, distance: 0.9 }, // long bridge between clusters
      { a: 4, b: 5, distance: 0.1 },
      { a: 5, b: 6, distance: 0.1 },
      { a: 6, b: 7, distance: 0.1 },
    ];
    const popcorns = sortedPopcornIds.map((id, i) => ({
      id,
      code: `01.${i + 1}`,
      conversationId: i < 4 ? "c1" : "c2",
      phrase: i < 4 ? `evening bus stop ${i}` : `school gate safety ${i}`,
      vector: i < 4 ? [1, 0] : [0, 1],
    }));
    const conversations = [
      { id: "c1", code: "01", popcornIds: ["p1", "p2", "p3", "p4"], vector: [1, 0] },
      { id: "c2", code: "02", popcornIds: ["p5", "p6", "p7", "p8"], vector: [0, 1] },
    ];

    const result = buildThemes({ sortedPopcornIds, edges, popcorns, conversations });
    expect(result.themes.length).toBe(2);
    expect(result.themes[0]!.colorToken).toBe(THEME_COLOR_TOKENS[0]);
    expect(result.themes[1]!.colorToken).toBe(THEME_COLOR_TOKENS[1]);
    for (const t of result.themes) {
      expect(t.title).toBeNull();
      expect(t.lead).toBeNull();
      expect(t.synthesis).toBeNull();
      expect(t.author).toBe("template");
      expect(t.sourcePopcornIds).toEqual([]);
      expect(t.sourceConversationIds).toEqual([]);
    }
    expect(result.popcornTheme.get("p1")).not.toBe(result.popcornTheme.get("p5"));
  });

  test("buildThemes stays single theme when tree is too small to split", () => {
    const sortedPopcornIds = ["p1", "p2", "p3", "p4"];
    const edges = [
      { a: 0, b: 1, distance: 0.1 },
      { a: 1, b: 2, distance: 0.9 },
      { a: 2, b: 3, distance: 0.1 },
    ];
    const popcorns = sortedPopcornIds.map((id, i) => ({
      id,
      code: `01.${i + 1}`,
      conversationId: "c1",
      phrase: `phrase ${i}`,
      vector: [1, 0],
    }));
    const conversations = [{ id: "c1", code: "01", popcornIds: sortedPopcornIds, vector: [1, 0] }];
    const result = buildThemes({ sortedPopcornIds, edges, popcorns, conversations });
    expect(result.themes.length).toBe(1);
    expect(result.themes[0]!.popcornIds.length).toBe(4);
  });

  test("buildThemes prefers the even cut over the longest edge", () => {
    // A path of 12: the longest edge leaves 3 | 9, a shorter one splits 6 | 6.
    const sortedPopcornIds = Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, "0")}`);
    const edges = sortedPopcornIds.slice(1).map((_, i) => ({
      a: i,
      b: i + 1,
      distance: i === 2 ? 0.9 : i === 5 ? 0.5 : 0.1,
    }));
    const popcorns = sortedPopcornIds.map((id, i) => ({
      id,
      code: `01.${i + 1}`,
      conversationId: "c1",
      phrase: `phrase ${i}`,
      vector: [1, 0],
    }));
    const result = buildThemes({ sortedPopcornIds, edges, popcorns, conversations: [] });
    expect(result.themes.map((t) => t.popcornIds.length)).toEqual([6, 6]);
  });

  test("themesFromGroups leaves ungrouped Popcorns without a theme and keeps model labels", () => {
    const popcorns = ["p1", "p2", "p3", "p4", "p5"].map((id, i) => ({
      id,
      code: `0${i < 2 ? 1 : 2}.${i + 1}`,
      conversationId: i < 2 ? "c1" : "c2",
      phrase: `phrase ${i}`,
      vector: i < 2 ? [1, 0] : [0, 1],
    }));
    const conversations = [
      { id: "c1", code: "01", popcornIds: ["p1", "p2"], vector: [1, 0] },
      { id: "c2", code: "02", popcornIds: ["p3", "p4", "p5"], vector: [0, 1] },
    ];
    const result = themesFromGroups(
      [
        { ids: ["p3"], title: "Parks" },
        { ids: ["p4", "p5"], title: "Schools" },
      ],
      { popcorns, conversations },
    );
    expect(result.themes.map((t) => [t.id, t.title, t.author])).toEqual([
      ["t1", "Schools", "ai"],
      ["t2", "Parks", "ai"],
    ]);
    expect(result.themes[0]!.sourcePopcornIds).toEqual(["p4", "p5"]);
    // p1 and p2 are none of the above; their conversation still gets the nearest theme.
    expect(result.popcornTheme.has("p1")).toBe(false);
    expect(result.conversationThemes.get("c1")).toHaveLength(1);
    expect(result.conversationThemes.get("c2")).toEqual(["t1", "t2"]);
  });
});
