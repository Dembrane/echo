import { describe, expect, test } from "bun:test";
import { loadSections } from "../src";

const prod = (extra: Record<string, string> = {}) =>
  loadSections(["destruction"], { APP_ENV: "prod", ...extra }).values.destruction;

describe("the backup retention a destruction is dated with", () => {
  test("has no default where destruction executes: the app does not start without it", () => {
    expect(() => prod({ DESTRUCTION_MODE: "execute" })).toThrow(
      /BACKUP_RETENTION_DAYS.*required when DESTRUCTION_MODE is execute/,
    );
    expect(() => prod({ DESTRUCTION_MODE: "execute", BACKUP_RETENTION_DAYS: "14" })).toThrow(
      /DESTRUCTION_SINCE.*required when DESTRUCTION_MODE is execute/,
    );
    const both = {
      DESTRUCTION_MODE: "execute",
      BACKUP_RETENTION_DAYS: "14",
      DESTRUCTION_SINCE: "2027-02-01",
    };
    expect(prod(both)).toMatchObject({
      mode: "execute",
      backupRetentionDays: 14,
    });
  });

  test("is not asked for in report mode, locally or in tests", () => {
    expect(prod().mode).toBe("report");
    for (const APP_ENV of ["local", "test"])
      expect(loadSections(["destruction"], { APP_ENV }).values.destruction).toMatchObject({
        mode: "execute",
        backupRetentionDays: 7,
      });
  });
});
