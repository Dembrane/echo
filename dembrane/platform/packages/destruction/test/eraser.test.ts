import { describe, expect, test } from "bun:test";
import { type Bucket, eraser } from "../src/objects";

/** A bucket that keeps versions: a delete hides the object, only a version delete removes it. */
function versioned(o: { refuses?: boolean } = {}) {
  const versions = new Map<string, Set<string>>([
    ["conversation/a/1.mp3", new Set(["v1", "v2"])],
    ["conversation/a/old.mp3", new Set(["v1"])],
  ]);
  const live = new Set(["conversation/a/1.mp3"]);
  const row = (key: string, versionId: string) => ({
    key,
    versionId,
    isLatest: false,
    isDeleteMarker: false,
    size: 1,
    lastModified: null,
  });
  const bucket = {
    versioning: async () => "enabled" as const,
    delete: async (key: string) => {
      live.delete(key);
    },
    async *list(prefix: string) {
      for (const key of [...live])
        if (key.startsWith(prefix)) yield { key, size: 1, lastModified: null };
    },
    async *versions(prefix: string) {
      for (const [key, ids] of [...versions])
        if (key.startsWith(prefix)) for (const id of [...ids]) yield row(key, id);
    },
    deleteVersion: async (key: string, id: string) => {
      if (o.refuses) return;
      versions.get(key)?.delete(id);
    },
  } as unknown as Bucket;
  const left = () => [...versions.values()].reduce((n, v) => n + v.size, 0);
  return { bucket, left };
}

describe("removing objects for good", () => {
  test("takes every version under a prefix, also of keys already hidden", async () => {
    const v = versioned();
    await eraser(v.bucket).prefix("conversation/a/");
    expect(v.left()).toBe(0);
  });

  test("takes every version of one key and no other", async () => {
    const v = versioned();
    await eraser(v.bucket).key("conversation/a/1.mp3");
    expect(v.left()).toBe(1);
  });

  test("fails when a version survives, so no row goes before its audio", async () => {
    const v = versioned({ refuses: true });
    await expect(eraser(v.bucket).prefix("conversation/a/")).rejects.toThrow("still holds");
  });
});
