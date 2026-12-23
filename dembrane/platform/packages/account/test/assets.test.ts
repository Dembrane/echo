import { expect, test } from "bun:test";
import type { Signed } from "@dembrane/http";
import { mayRead } from "../src/assets";
import { csv, csvCell } from "../src/audit";

const me = "d0000000-0000-4000-8000-000000000002";
const user: Signed = { appUserId: "x", directusUserId: me, isStaff: false };
const staff: Signed = { ...user, isStaff: true };

test("csv filters drop blanks", () => {
  expect(csv("create, update,,")).toEqual(["create", "update"]);
  expect(csv(null)).toEqual([]);
});

test("an exported cell is quoted and never starts a spreadsheet formula", () => {
  expect(csvCell('say "hi", then')).toBe('"say ""hi"", then"');
  expect(csvCell("=1+1")).toBe('"\'=1+1"');
  expect(csvCell("@cmd")).toBe('"\'@cmd"');
  expect(csvCell(null)).toBe('""');
});

test("file reads follow Directus's rules: logos and Public for anyone, avatars signed in", () => {
  expect(mayRead(null, ["custom_logos"])).toBe(true);
  expect(mayRead(null, ["2026", "Public"])).toBe(true);
  expect(mayRead(null, ["avatars"])).toBe(false);
  expect(mayRead(user, ["avatars"])).toBe(true);
  expect(mayRead(user, ["reports"])).toBe(false);
  expect(mayRead(user, [])).toBe(false);
  // H-14: staff get no blanket read of every file.
  expect(mayRead(staff, ["reports"])).toBe(false);
});
