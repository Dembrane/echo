import { expect, test } from "bun:test";
import { loadConfig } from "../src";

const base = {
  APP_ENV: "test",
  DATABASE_URL: "postgres://u@h/d",
  AUTH_SECRET: "s".repeat(48),
  INVITE_HASH_SECRET: "i".repeat(32),
};

test("a standalone installation never links to another operator's staff site", () => {
  expect(loadConfig(base).values.web.staffOrigin).toBeUndefined();
  const origin = "https://staff.example.org";
  expect(loadConfig({ ...base, WEB_STAFF_ORIGIN: origin }).values.web.staffOrigin).toBe(origin);
  for (const bad of [
    "http://staff.example.org",
    "https://user@staff.example.org",
    `${origin}/login`,
    `${origin}?token=test`,
    "not a url",
  ]) {
    expect(() => loadConfig({ ...base, WEB_STAFF_ORIGIN: bad })).toThrow("WEB_STAFF_ORIGIN");
  }
});
