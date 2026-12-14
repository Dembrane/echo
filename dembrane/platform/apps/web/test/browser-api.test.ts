import { expect, test } from "bun:test";
import { browserApiBase } from "../src/server";

test("both clients use the cookie-bearing public API when staff is isolated", () => {
  const http = { staffAccess: "external", publicUrl: "https://api.example.test" } as const;
  for (const env of ["prod", "staging"]) {
    expect(browserApiBase(env, http, "https://internal.example.test")).toBe(
      "https://api.example.test/api",
    );
    expect(
      browserApiBase(env, { ...http, staffAccess: "local" }, "https://internal.example.test"),
    ).toBe("/api");
    expect(browserApiBase(env, http)).toBe("https://api.example.test/api");
  }
  expect(browserApiBase("preview", http, "https://internal.example.test")).toBe("/api");
});
