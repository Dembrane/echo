import { expect, test } from "bun:test";
import { Writable } from "node:stream";
import { createLogger } from "@dembrane/observability";
import type { ObjectStorage } from "@dembrane/storage";
import { checkImages, safeFilename, withImages } from "../src/attachments";

const png = (name: string) => new File(["png"], name, { type: "image/png" });
const storage = (o: { deleted?: string[]; failDelete?: (key: string) => boolean } = {}) =>
  ({
    put: async () => {},
    delete: async (key: string) => {
      if (o.failDelete?.(key)) throw new Error("bucket away");
      o.deleted?.push(key);
    },
  }) as unknown as ObjectStorage;

test("a long name is cut to 120 characters and keeps its extension", () => {
  expect(safeFilename(`${"a".repeat(300)}.jpeg`)).toBe(`${"a".repeat(115)}.jpeg`);
  expect(safeFilename(`${"a".repeat(115)}.${"b".repeat(200)}.png`)).toBe(`${"a".repeat(115)}.png`);
  expect(safeFilename("Screen Shot 1.png")).toBe("Screen_Shot_1.png");
});

test("the stored key takes its extension from the image type, never from the name", async () => {
  const jpeg = new File(["jpg"], "photo", { type: "image/jpeg" });
  const stored = await withImages(
    { storage: storage(), images: checkImages([png("evil.html"), jpeg]) },
    "t",
    "m",
    async (s) => s,
  );
  expect(stored).toEqual([
    { key: "support/t/m/0-evil.png", filename: "evil.html", content_type: "image/png", size: 3 },
    { key: "support/t/m/1-photo.jpg", filename: "photo", content_type: "image/jpeg", size: 3 },
  ]);
});

test("a failed write deletes the stored images and warns about one that stays", async () => {
  const deleted: string[] = [];
  const lines: Record<string, unknown>[] = [];
  const logger = createLogger(
    { service: "t", release: "r", env: "test", level: "warn" },
    new Writable({
      write: (chunk, _e, cb) => {
        lines.push(JSON.parse(String(chunk)));
        cb();
      },
    }),
  );
  const attach = {
    storage: storage({ deleted, failDelete: (k) => k.includes("/1-") }),
    images: checkImages([png("a.png"), png("b.png")]),
    logger,
  };
  const write = async () => {
    throw new Error("db down");
  };
  await expect(withImages(attach, "t", "m", write)).rejects.toThrow("db down");
  expect(deleted).toEqual(["support/t/m/0-a.png"]);
  expect(lines).toEqual([
    expect.objectContaining({ key: "support/t/m/1-b.png", signal: "support.attachment_orphaned" }),
  ]);
});
