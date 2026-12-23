import { describe, expect, test } from "bun:test";
import { assertOrgOpen, isOrgHeld, withHeldOrgs, withoutHold } from "../src/held";

const ORG = "a1b2c3d4-0000-4000-8000-0000000000ab";
const OTHER = "a1b2c3d4-0000-4000-8000-0000000000cd";
/** Every spelling the database reads as the same organisation. */
const SPELLINGS = [ORG, ORG.replaceAll("-", ""), ORG.toUpperCase(), `{${ORG}}`];

describe("an organisation held back from a request", () => {
  test.each(SPELLINGS)("is refused however its id is written: %s", (id) => {
    withHeldOrgs(new Set([ORG]), () => {
      expect(isOrgHeld(id)).toBe(true);
      expect(() => assertOrgOpen(id)).toThrow(
        expect.objectContaining({ code: "two_step.required", params: { org_id: ORG } }),
      );
    });
  });

  test("leaves other organisations, help and requests with nothing held alone", () => {
    withHeldOrgs(new Set([ORG]), () => {
      expect(() => assertOrgOpen(OTHER)).not.toThrow();
      withoutHold(() => expect(() => assertOrgOpen(ORG)).not.toThrow());
    });
    expect(() => assertOrgOpen(ORG)).not.toThrow();
  });
});
