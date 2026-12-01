import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { ConflictError } from "@dembrane/core";
import { createLogger } from "@dembrane/observability";
import { FilesystemStorage, type ObjectStorage } from "@dembrane/storage";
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
  const key = (name: string) =>
    expect.stringMatching(new RegExp(`^support/t/m/[0-9a-f-]{36}/${name}$`));
  expect(stored).toEqual([
    { key: key("0-evil\\.png"), filename: "evil.html", content_type: "image/png", size: 3 },
    { key: key("1-photo\\.jpg"), filename: "photo", content_type: "image/jpeg", size: 3 },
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
  expect(deleted).toEqual([expect.stringMatching(/^support\/t\/m\/[0-9a-f-]{36}\/0-a\.png$/)]);
  expect(lines).toEqual([
    expect.objectContaining({
      key: expect.stringMatching(/\/1-b\.png$/),
      signal: "support.attachment_orphaned",
    }),
  ]);
});

test("a second send of one message never overwrites or deletes the first one's images", async () => {
  const files = new FilesystemStorage(mkdtempSync(join(tmpdir(), "attach-")), "http://files.test");
  const image = (text: string) => ({
    storage: files,
    images: checkImages([new File([text], "a.png", { type: "image/png" })]),
  });
  const [first] = await withImages(image("first"), "t", "m", async (s) => s);
  const refused = withImages(image("second"), "t", "m", async () => {
    throw new ConflictError("support.duplicate_id");
  });
  await expect(refused).rejects.toThrow();
  expect(await (await files.get(first?.key as string))?.text()).toBe("first");
});
