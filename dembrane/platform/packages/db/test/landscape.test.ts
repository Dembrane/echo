import { describe, expect, test } from "bun:test";
import {
  inLandscapeRoom,
  inRoomSql,
  LANDSCAPE_REVIEWS,
  LANDSCAPE_STATUSES,
  usesAcceptedText,
} from "../src/landscape";

/**
 * Evaluates a simple SQL predicate of the form
 * `(<alias>.<col> IS NULL OR <alias>.<col> IS NOT NULL)` against a row so the pure unit
 * test proves `inLandscapeRoom` and `inRoomSql` match without requiring Postgres.
 */
function evalSqlPredicate(
  sqlExpr: string,
  alias: string,
  row: Record<string, string | Date | null>,
): boolean {
  const outer = sqlExpr.trim();
  expect(outer.startsWith("(") && outer.endsWith(")")).toBe(true);
  const inner = outer.slice(1, -1);
  const clauses = inner.split(/\s+OR\s+/i);
  return clauses.some((clause) => {
    const match = clause
      .trim()
      .match(/^([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s+IS\s+(NOT\s+)?NULL$/i);
    if (!match) throw new Error(`Unexpected SQL clause: ${clause}`);
    const [, tbl, col, notNull] = match;
    expect(tbl).toBe(alias);
    const val = row[col as string];
    return notNull ? val !== null : val === null;
  });
}

describe("landscape gate helpers", () => {
  const statuses: (string | null)[] = [null, ...LANDSCAPE_STATUSES];
  const reviews: (string | null)[] = [null, ...LANDSCAPE_REVIEWS];
  const enteredValues: (string | Date | null)[] = [
    null,
    "2026-11-30T12:00:00.000Z",
    new Date("2026-11-30T12:00:00.000Z"),
  ];

  test("inLandscapeRoom and inRoomSql agree across the full cross-product of states", () => {
    const alias = "c";
    const expr = inRoomSql(alias);
    expect(expr).toBe("(c.landscape_status IS NULL OR c.landscape_entered_at IS NOT NULL)");

    let combinations = 0;
    for (const landscape_status of statuses) {
      for (const landscape_review of reviews) {
        for (const landscape_entered_at of enteredValues) {
          combinations++;
          const row = { landscape_status, landscape_review, landscape_entered_at };
          const jsResult = inLandscapeRoom(row);
          const sqlResult = evalSqlPredicate(expr, alias, row);
          expect(sqlResult).toBe(jsResult);

          const expected = landscape_status === null || landscape_entered_at !== null;
          expect(jsResult).toBe(expected);
        }
      }
    }
    expect(combinations).toBe(statuses.length * reviews.length * enteredValues.length);
  });

  test("usesAcceptedText is false only for ungated (null status) rows", () => {
    expect(usesAcceptedText({ landscape_status: null })).toBe(false);
    for (const status of LANDSCAPE_STATUSES) {
      expect(usesAcceptedText({ landscape_status: status })).toBe(true);
    }
  });

  test("inRoomSql formats table names and rejects unsafe aliases", () => {
    expect(inRoomSql("conversation")).toBe(
      "(conversation.landscape_status IS NULL OR conversation.landscape_entered_at IS NOT NULL)",
    );
    for (const bad of ["", "c; drop table conversation", "c.id", "1abc", "c "]) {
      expect(() => inRoomSql(bad)).toThrow();
    }
  });
});
