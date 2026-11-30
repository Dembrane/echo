import { describe, expect, test } from "bun:test";
import { ForbiddenError } from "@dembrane/core";
import { isVerifiedHostUpload } from "../src/portal/service";
import { UPLOAD_SOURCE } from "../src/storage";

const host = { appUserId: "u-host", directusUserId: "d-host" };
const viewer = { appUserId: "u-viewer", directusUserId: "d-viewer" };

const access = {
  project: async (principal: { appUserId: string | null }, _projectId: string, policy: string) => {
    if (principal.appUserId === "u-host" && policy === "project:update") {
      return { role: "admin" };
    }
    throw new ForbiddenError("access.forbidden");
  },
} as never;

describe("isVerifiedHostUpload", () => {
  test("returns true only when source is DASHBOARD_UPLOAD and principal has project:update", async () => {
    expect(await isVerifiedHostUpload({ access }, "p1", UPLOAD_SOURCE, host)).toBe(true);
  });

  test("returns false for a signed-in host recording through the portal QR", async () => {
    expect(await isVerifiedHostUpload({ access }, "p1", "PORTAL_AUDIO", host)).toBe(false);
    expect(await isVerifiedHostUpload({ access }, "p1", "PORTAL_TEXT", host)).toBe(false);
    expect(await isVerifiedHostUpload({ access }, "p1", null, host)).toBe(false);
  });

  test("returns false for spoofed DASHBOARD_UPLOAD without principal or without project:update", async () => {
    expect(await isVerifiedHostUpload({ access }, "p1", UPLOAD_SOURCE, null)).toBe(false);
    expect(await isVerifiedHostUpload({ access }, "p1", UPLOAD_SOURCE, undefined)).toBe(false);
    expect(await isVerifiedHostUpload({ access }, "p1", UPLOAD_SOURCE, viewer)).toBe(false);
  });
});
