import { describe, expect, test } from "bun:test";
import { lexicalVectors, normaliseVector, tokenize } from "./lexical";

describe("lexical", () => {
  test("tokenize lowercases, strips diacritics, splits on non-letters, and drops short tokens", () => {
    expect(tokenize("Café naïve \u2014 123, an a to Bus-routes!")).toEqual([
      "cafe",
      "naive",
      "bus",
      "routes",
    ]);
  });

  test("normaliseVector produces unit L2 norm and keeps zero vector safe", () => {
    const u = normaliseVector([3, 4]);
    expect(u[0]).toBeCloseTo(0.6, 6);
    expect(u[1]).toBeCloseTo(0.8, 6);
    expect(normaliseVector([0, 0, 0])).toEqual([0, 0, 0]);
  });

  test("lexicalVectors drops tokens appearing in more than half the documents and applies weights", () => {
    const docs = [
      { parts: [{ text: "shared night bus route", weight: 1 }] },
      { parts: [{ text: "shared night bus schedule", weight: 1 }] },
      { parts: [{ text: "shared hospital ward nurse", weight: 1 }] },
      { parts: [{ text: "shared hospital ward shift", weight: 1 }] },
    ];
    const vecs = lexicalVectors(docs);
    expect(vecs.length).toBe(4);
    // Docs 0 and 1 share bus/night; docs 2 and 3 share hospital/ward; "shared" is dropped (>50%).
    const dot = (a: number[], b: number[]) => a.reduce((acc, v, i) => acc + v * (b[i] ?? 0), 0);
    expect(dot(vecs[0]!, vecs[1]!)).toBeGreaterThan(0.4);
    expect(dot(vecs[0]!, vecs[2]!)).toBeCloseTo(0, 6);
    expect(dot(vecs[2]!, vecs[3]!)).toBeGreaterThan(0.4);
  });

  test("context weight 0.3 gently pulls same-conversation phrases closer without dominating", () => {
    const docs = [
      {
        parts: [
          { text: "early morning riders", weight: 1 },
          { text: "municipal transit planning", weight: 0.3 },
        ],
      },
      {
        parts: [
          { text: "late evening timetables", weight: 1 },
          { text: "municipal transit planning", weight: 0.3 },
        ],
      },
      {
        parts: [
          { text: "early morning riders", weight: 1 },
          { text: "school classroom policy", weight: 0.3 },
        ],
      },
      {
        parts: [
          { text: "warehouse break room", weight: 1 },
          { text: "union wage negotiation", weight: 0.3 },
        ],
      },
    ];
    const vecs = lexicalVectors(docs);
    const dot = (a: number[], b: number[]) => a.reduce((acc, v, i) => acc + v * (b[i] ?? 0), 0);
    // Exact phrase match (0 vs 2) should be stronger than context-only match (0 vs 1).
    expect(dot(vecs[0]!, vecs[2]!)).toBeGreaterThan(dot(vecs[0]!, vecs[1]!));
    // Context-only match (0 vs 1) should still be positive, unlike unrelated (0 vs 3).
    expect(dot(vecs[0]!, vecs[1]!)).toBeGreaterThan(0);
    expect(dot(vecs[0]!, vecs[3]!)).toBeCloseTo(0, 6);
  });
});
