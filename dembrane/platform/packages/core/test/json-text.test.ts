import { describe, expect, test } from "bun:test";
import { jsonText, withoutNul } from "../src";

class Wrapped {
  constructor(readonly value: number) {}
  toJSON() {
    return this.value;
  }
}

describe("JSON bound for Postgres", () => {
  test("U+0000 is dropped from strings and keys, at any depth", () => {
    const value = { "k\u0000ey": ["priv\u0000acy", { deep: "a\u0000\u0000b" }], n: 1 };
    expect(jsonText(value)).toBe('{"key":["privacy",{"deep":"ab"}],"n":1}');
    expect(withoutNul<unknown>(value)).toEqual({ key: ["privacy", { deep: "ab" }], n: 1 });
  });

  test("a backslash followed by u0000 is text, not the character, and stays", () => {
    expect(jsonText({ t: "C:\\u0000" })).toBe(JSON.stringify({ t: "C:\\u0000" }));
  });

  test("null stays null, other objects keep their own JSON", () => {
    expect(jsonText(null)).toBeNull();
    expect(jsonText(undefined)).toBeNull();
    const w = new Wrapped(1.5);
    expect(withoutNul({ w }).w).toBe(w);
    expect(jsonText({ w, s: "x\u0000" })).toBe('{"w":1.5,"s":"x"}');
  });
});
