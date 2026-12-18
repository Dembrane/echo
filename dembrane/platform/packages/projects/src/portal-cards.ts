import { ValidationError } from "@dembrane/core";
import { z } from "zod";

// The description and positions stay readable by older clients. Card settings
// follow the host/Explore order separately, including adjacent Explore cards.
const image = z.strictObject({
  id: z.uuid(),
  alt: z.string().max(500),
  // Only on a write with new pixels. Never in the project row or a prompt.
  data: z.string().max(450_000).optional(),
});

const behavior = z.strictObject({
  mode: z.enum(["summarize", "brainstorm", "custom"]),
  prompt: z.string().max(20_000),
  crossPollination: z.boolean(),
});

const explore = behavior.extend({
  id: z.uuid(),
  overrides: z.record(z.string().regex(/^[1-5]$/), behavior.partial()).optional(),
  rounds: z.int().min(1).max(5),
  endsAt: z.iso.datetime().nullable(),
  duration: z
    .strictObject({
      minutes: z.int().min(1).max(1440),
      from: z.enum(["recording", "open"]),
    })
    .optional(),
  image: image.optional(),
});

const fields = z
  .array(
    z.strictObject({
      key: z.string().regex(/^[a-z0-9_]{1,40}$/),
      label: z.string().trim().min(1).max(60),
    }),
  )
  .min(1)
  .max(8)
  .refine((rows) => new Set(rows.map((r) => r.key)).size === rows.length);

const host = z.discriminatedUnion("kind", [
  z.strictObject({
    id: z.uuid(),
    index: z.int().min(0).max(10_000),
    kind: z.literal("question"),
    verify: z.enum(["answer", "points"]).nullable(),
  }),
  z.strictObject({
    id: z.uuid(),
    index: z.int().min(0).max(10_000),
    kind: z.literal("demographics"),
    verify: z.literal("fields").nullable(),
    fields,
  }),
]);

// The map and project invitation have independent permission checks. A step
// here controls navigation only and can never grant access to another group.
const journey = z.strictObject({
  // Older playlists persisted an optional display choice. Approved cards now always appear.
  receipt: z
    .boolean()
    .default(true)
    .transform(() => true),
  map: z.boolean(),
  thankYouTitle: z.string().max(180).optional(),
  thankYouSubtitle: z.string().max(1000).optional(),
  recordAnother: z.boolean().optional(),
  sessionQr: z.boolean().optional(),
  order: z
    .array(z.union([z.enum(["title", "summary", "popcorns", "demographics"]), z.uuid()]))
    .max(16)
    .refine((ids) => new Set(ids).size === ids.length),
});

const settings = z
  .strictObject({
    hosts: z.array(host).max(12).optional(),
    journey: journey.optional(),
    explore: z.array(explore).max(5),
    hostImages: z
      .array(
        z.strictObject({
          index: z.int().min(0).max(10_000),
          imageOnly: z.boolean(),
          image,
        }),
      )
      .max(12),
  })
  .refine(
    ({ explore, hostImages, hosts = [] }) =>
      new Set(hosts.map((h) => h.id)).size === hosts.length &&
      hosts.every((h, i) => h.index > (hosts[i - 1]?.index ?? -1)) &&
      new Set(explore.map((c) => c.id)).size === explore.length &&
      explore.every((c) => !(c.endsAt && c.duration)) &&
      hostImages.every((h, i) => h.index > (hostImages[i - 1]?.index ?? -1)),
  );

export type PortalCardSettings = z.infer<typeof settings>;
export type ExploreCard = z.infer<typeof explore>;

const invalid = () => new ValidationError("request.invalid");

export function readPortalCards(input: unknown): PortalCardSettings | null {
  if (input == null) return null;
  const parsed = settings.safeParse(input);
  if (!parsed.success) throw invalid();
  return parsed.data;
}

/** Never send custom instructions or peer-access settings to a group. */
export function publicPortalCards(input: unknown) {
  const cards = readPortalCards(input);
  if (!cards) return null;
  const ref = ({ id, alt }: z.infer<typeof image>) => ({ id, alt });
  return {
    ...(cards.hosts && { hosts: cards.hosts }),
    ...(cards.journey && { journey: cards.journey }),
    explore: cards.explore.map(({ id, rounds, endsAt, duration, image }) => ({
      id,
      rounds,
      endsAt,
      ...(duration && { duration }),
      ...(image && { image: ref(image) }),
    })),
    hostImages: cards.hostImages.map(({ index, imageOnly, image }) => ({
      index,
      imageOnly,
      image: ref(image),
    })),
  };
}

export function imagesOf(cards: PortalCardSettings | null) {
  if (!cards) return [];
  return [
    ...cards.explore.flatMap((c) => (c.image ? [c.image] : [])),
    ...cards.hostImages.map((h) => h.image),
  ];
}

/** Browser exports are small raster images. Reject other containers, cap
 * decoded dimensions and re-encode so no original metadata or payload is served. */
async function raster(data: string): Promise<string> {
  const prefix = /^data:image\/(jpeg|webp);base64,/.exec(data);
  if (!prefix) throw invalid();
  try {
    const source = Buffer.from(data.slice(prefix[0].length), "base64");
    const image = new Bun.Image(source, { maxPixels: 1600 * 1600 });
    const { format, width, height } = await image.metadata();
    if (format !== prefix[1] || width > 1600 || height > 1600) throw invalid();
    const bytes = await image.webp({ quality: 84 }).buffer();
    if (!bytes.length || bytes.length > 512_000) throw invalid();
    return bytes.toString("base64");
  } catch {
    throw invalid();
  }
}

export async function preparePortalCards(input: unknown) {
  const cards = readPortalCards(input);
  const images = imagesOf(cards);
  const ids = images.map(({ id }) => id);
  if (new Set(ids).size !== ids.length) throw invalid();
  const uploads: { id: string; content: string }[] = [];
  for (const entry of images) {
    if (entry.data === undefined) continue;
    uploads.push({ id: entry.id, content: await raster(entry.data) });
    delete entry.data;
  }
  return { cards, ids, uploads };
}
