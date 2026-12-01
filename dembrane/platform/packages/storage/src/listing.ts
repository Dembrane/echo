import type { ListedObject, ObjectVersion, Versioning } from "./storage";

/**
 * The few S3 XML answers a retention job reads: object listings, version listings and the
 * versioning state. Every provider we use (Spaces, Scaleway, GCS interoperability) answers
 * in this shape, and the answers are flat, so a small reader is enough.
 */
const xmlText = (v: string) =>
  v
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/**
 * The `<name>` elements of a flat answer, and the answer without them. Found by position,
 * not by a pattern: a bucket's answer is outside input, and this stays linear on any of it.
 */
function split(xml: string, name: string): { blocks: string[]; rest: string } {
  const open = `<${name}>`;
  const close = `</${name}>`;
  const blocks: string[] = [];
  let rest = "";
  let from = 0;
  for (let at = xml.indexOf(open); at >= 0; at = xml.indexOf(open, from)) {
    const end = xml.indexOf(close, at + open.length);
    if (end < 0) break;
    blocks.push(xml.slice(at + open.length, end));
    rest += xml.slice(from, at);
    from = end + close.length;
  }
  return { blocks, rest: rest + xml.slice(from) };
}

const field = (xml: string, name: string) => {
  const [first] = split(xml, name).blocks;
  return first === undefined ? null : xmlText(first);
};

const date = (v: string | null) => (v ? new Date(v) : null);

export interface Page<T> {
  readonly items: T[];
  readonly truncated: boolean;
  /** Where the next page starts; null on the last page. */
  readonly next: Readonly<Record<string, string>> | null;
}

/** ListObjectsV2: keys with sizes, and the token for the next page. */
export function parseListing(xml: string): Page<ListedObject> {
  const contents = split(xml, "Contents");
  const items = contents.blocks.map((b) => ({
    key: field(b, "Key") as string,
    size: Number(field(b, "Size") ?? 0),
    lastModified: date(field(b, "LastModified")),
  }));
  const token = field(contents.rest, "NextContinuationToken");
  const truncated = field(xml, "IsTruncated") === "true";
  return {
    items,
    truncated,
    next: truncated && token ? { "continuation-token": token } : null,
  };
}

/** ListObjectVersions: versions and delete markers, in the order the bucket lists them. */
export function parseVersions(xml: string): Page<ObjectVersion> {
  const read = (b: string, isDeleteMarker: boolean): ObjectVersion => ({
    key: field(b, "Key") as string,
    // Google Cloud Storage names a version by its generation.
    versionId: field(b, "VersionId") ?? field(b, "Generation") ?? "null",
    isLatest: field(b, "IsLatest") === "true",
    isDeleteMarker,
    size: Number(field(b, "Size") ?? 0),
    lastModified: date(field(b, "LastModified")),
  });
  const versions = split(xml, "Version");
  const markers = split(versions.rest, "DeleteMarker");
  const items = [
    ...versions.blocks.map((b) => read(b, false)),
    ...markers.blocks.map((b) => read(b, true)),
  ];
  const rest = markers.rest;
  const truncated = field(rest, "IsTruncated") === "true";
  const keyMarker = field(rest, "NextKeyMarker");
  const versionMarker = field(rest, "NextVersionIdMarker");
  const marker = field(rest, "NextMarker");
  const generationMarker = field(rest, "NextGenerationMarker");
  const next: Record<string, string> = {};
  if (keyMarker) {
    next["key-marker"] = keyMarker;
    if (versionMarker) next["version-id-marker"] = versionMarker;
  } else if (marker) {
    next.marker = marker;
    if (generationMarker) next["generation-marker"] = generationMarker;
  }
  return { items, truncated, next: truncated && (keyMarker || marker) ? next : null };
}

/** GetBucketVersioning: no Status element means it was never turned on. */
export function parseVersioning(xml: string): Versioning {
  const status = field(xml, "Status");
  return status === "Enabled" ? "enabled" : status === "Suspended" ? "suspended" : "off";
}
