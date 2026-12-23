import { describe, expect, test } from "bun:test";
import { signInCallbackOrigin } from "../src/sign-in-origin";

describe("where Microsoft sends the browser back", () => {
  const at = (apiOrigin: string | undefined, cookieDomain: string | undefined) =>
    signInCallbackOrigin({
      web: { apiOrigin },
      auth: { cookieDomain },
      http: { dashboardUrl: "https://dashboard.example" },
    } as Parameters<typeof signInCallbackOrigin>[0]);

  test("the API's address unless the dashboard alone holds the cookies", () => {
    expect(at(undefined, undefined)).toBeUndefined();
    expect(at(undefined, "example")).toBeUndefined();
    expect(at("https://api.internal.example", "example")).toBeUndefined();
    expect(at("https://api.internal.example", undefined)).toBe("https://dashboard.example");
  });
});
