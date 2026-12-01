import { describe, expect, test } from "bun:test";
import { domainOfEmail, normalizeDomain } from "../src/sso/domains";
import { entraError } from "../src/sso/entra";

describe("sign-in domains", () => {
  test("a domain is stored lower case and in its ASCII form", () => {
    expect(normalizeDomain("  @Example.ORG. ")).toBe("example.org");
    expect(normalizeDomain("bücher.example")).toBe("xn--bcher-kva.example");
    expect(domainOfEmail("Ada.Lovelace@Sub.Example.org")).toBe("sub.example.org");
  });

  test("what is not a domain name is refused", () => {
    for (const input of [
      "",
      "localhost",
      "127.0.0.1",
      "example.org/path",
      "https://example.org",
      "user@example.org",
      "exa mple.org",
      "-bad.example",
      "a..example",
      "example.org:443",
      "[::1]",
    ])
      expect(normalizeDomain(input)).toBeNull();
    expect(domainOfEmail("no-at-sign")).toBeNull();
    expect(domainOfEmail("@example.org")).toBeNull();
  });
});

describe("Microsoft's errors", () => {
  test("the AADSTS code decides before the OAuth error", () => {
    expect(entraError("access_denied", "AADSTS50105: not assigned")).toBe("not_assigned");
    expect(entraError("invalid_client", "AADSTS7000222: expired")).toBe("secret_expired");
    expect(entraError("access_denied", "AADSTS99999: unknown")).toBe("cancelled");
    expect(entraError("invalid_grant", undefined)).toBe("link_expired");
    expect(entraError("anything", undefined)).toBe("misconfigured");
  });
});
