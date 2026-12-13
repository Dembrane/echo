#!/usr/bin/env bun
import { constants } from "node:fs";
import { lstat, open, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { loadSections } from "@dembrane/config";
import { createDb } from "@dembrane/db";
import { FilesystemStorage, requireBucket, S3Storage } from "@dembrane/storage";
import { z } from "zod";
import { approvalSchema, approve, authorise, checkApproval, trustSchema } from "./archive/approval";
import { destinationOptions } from "./archive/destination";
import { countDrive } from "./archive/drive";
import { dryRun, publish, stage, withdraw } from "./archive/filing";
import {
  checkPdf,
  collect,
  compareInventory,
  fetchSelected,
  selectedSources,
  selectionSchema,
} from "./archive/inventory";
import {
  ArchiveError,
  configSchema,
  digest,
  evidenceSchema,
  externalId,
  hash,
  inventorySchema,
  MAX_BATCH,
  MAX_PDF_BYTES,
  requireArchive,
  sha256,
  uuid,
} from "./archive/model";
import { reconcile } from "./archive/reconcile";
import { plan, reviewSchema, template } from "./archive/review";
import { Reader } from "./archive/transport";
import { worklist } from "./archive/worklist";

const usage = `bun run accounts:archive <command> [arguments]
  count-drive                  Count file types and PDF sizes without names
  inventory                    List metadata from the three configured sources
  reconcile                    Compare an inventory to all filings for its roots
  fetch check                  Print the digest of the proposed selection
  fetch <selection-digest>     Fetch selected PDF revisions into private storage
  match                        Check named echo organisations in lookup.json
  compare                      Compare with a fresh source inventory
  inspect                      Check the review and originals offline
  dry-run                      Check the current database without writing
  sign prepare|publish <digest> Sign the reviewed batch on an operator's device
  stage <digest>               Reserve destinations and verify hidden originals
  publish <digest>             Release only the reviewed batch
  withdraw <id> <digest> <reason-code>  Hide one filing immediately
See packages/accounts/archive.md for required inputs and permissions.`;

function env(name: string) {
  const value = process.env[name];
  requireArchive(value, `Missing ${name}`);
  return value;
}

// Reject any Git checkout, including linked worktrees and paths reached via
// a symlink. The location of this executable is irrelevant to the packet.
async function outsideCheckout(path: string) {
  let parent = path;
  for (;;) {
    try {
      await lstat(join(parent, ".git"));
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const next = dirname(parent);
    if (next === parent) return true;
    parent = next;
  }
}

async function privateFile(path: string, max = 32 * 1024 * 1024) {
  const h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await h.stat();
    requireArchive(
      stat.isFile() && stat.nlink === 1 && (stat.mode & 0o077) === 0 && stat.size <= max,
      "Expected a private regular file within the size limit",
    );
    return await h.readFile();
  } finally {
    await h.close();
  }
}

function storage() {
  const {
    values: { files },
  } = loadSections(["files"]);
  const store = files.s3Bucket
    ? new S3Storage({
        bucket: files.s3Bucket,
        endpoint: files.s3Endpoint ?? "",
        region: files.s3Region,
        accessKeyId: files.s3AccessKeyId ?? "",
        secretAccessKey: files.s3SecretAccessKey ?? "",
        prefix: files.s3Prefix,
      })
    : new FilesystemStorage(files.localRoot, "http://localhost");
  requireBucket(env("APP_ENV"), store, "Archive originals", "FILES_S3_BUCKET");
  return store;
}

const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
async function run() {
  process.umask(0o077);
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help") {
    process.stdout.write(`${usage}\n`);
    return;
  }
  const commands: Record<string, number> = {
    "count-drive": 0,
    inventory: 0,
    reconcile: 0,
    fetch: 1,
    match: 0,
    inspect: 0,
    compare: 0,
    "dry-run": 0,
    sign: 2,
    stage: 1,
    publish: 1,
    withdraw: 3,
  };
  requireArchive(commands[command] === args.length, "Invalid command or arguments. See --help.");
  if (command === "withdraw") {
    const database = createDb({ url: env("ARCHIVE_DATABASE_URL"), poolMax: 1 });
    try {
      const [id = "", batch = "", reason = ""] = args;
      print({ withdrawn: await withdraw(database.db, id, batch, env("ARCHIVE_ACTOR"), reason) });
    } finally {
      await database.close();
    }
    return;
  }
  const root = env("ARCHIVE_DIR");
  const dir = await realpath(root);
  const stat = await lstat(root);
  requireArchive(
    isAbsolute(root) &&
      stat.isDirectory() &&
      (stat.mode & 0o077) === 0 &&
      (await outsideCheckout(dir)),
    "Use a private directory outside the checkout (0700)",
  );
  const read = async (name: string) => {
    try {
      return JSON.parse((await privateFile(join(dir, name))).toString("utf8")) as unknown;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        throw new ArchiveError(`Missing ${name} in the private transfer directory`);
      throw error;
    }
  };
  const save = async (name: string, value: unknown) =>
    writeFile(join(dir, name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  const load = (sha: string) => privateFile(join(dir, `${hash.parse(sha)}.pdf`), MAX_PDF_BYTES);
  const target = () => externalId.parse(env("ARCHIVE_TARGET"));
  if (["match", "reconcile", "dry-run", "stage", "publish"].includes(command))
    requireArchive(target() === env("APP_ENV"), "The reviewed target does not match APP_ENV");

  if (command === "match") {
    const ids = z
      .array(uuid)
      .min(1)
      .max(MAX_BATCH)
      .parse(await read("lookup.json"));
    const database = createDb({ url: env("ARCHIVE_DATABASE_URL"), poolMax: 1 });
    try {
      const rows = await database.db.transaction(
        async (tx) => {
          const list = [];
          for (const id of new Set(ids)) list.push(await destinationOptions(tx, id));
          return list;
        },
        { accessMode: "read only", isolationLevel: "repeatable read" },
      );
      await save("destinations.json", rows);
      print({ checked: rows.length, eligible: rows.filter((r) => r.eligible).length });
    } finally {
      await database.close();
    }
    return;
  }
  if (command === "inventory" || command === "fetch" || command === "count-drive") {
    const config = configSchema.parse(await read("sources.json"));
    const reader = new Reader({
      notion: process.env.NOTION_TOKEN ?? "",
      drive: process.env.GOOGLE_DRIVE_ACCESS_TOKEN ?? "",
      attio: process.env.ATTIO_TOKEN ?? "",
    });
    if (command === "count-drive") {
      print(await countDrive(reader, config.drive));
      return;
    }
    if (command === "inventory") {
      const inventory = await collect(reader, config);
      await save("inventory.json", inventory);
      await save("gaps.json", inventory.gaps);
      const list = worklist(inventory);
      await save("worklist.json", list);
      await save("selection-template.json", { inventory: digest(inventory), sourceKeys: [] });
      print({
        inventory: list.inventory,
        groups: list.groups.length,
        candidates: inventory.candidates.length,
        counts: inventory.counts,
      });
      return;
    }
    const selection = selectionSchema.parse(await read("selection.json"));
    const metadata = inventorySchema.parse(await read("inventory.json"));
    if (args[0] === "check") {
      const proposed = selectedSources(config, metadata, selection);
      print({
        selection: digest(selection),
        selected: proposed.length,
        drive: proposed.filter((s) => s.system === "drive").length,
        notion: proposed.filter((s) => s.system !== "drive").length,
      });
      return;
    }
    requireArchive(args[0] === digest(selection), "Confirm the selection digest from fetch check");
    const environment = target();
    const evidence = await fetchSelected(
      reader,
      config,
      metadata,
      selection,
      async (sha, bytes) => {
        try {
          await writeFile(join(dir, `${sha}.pdf`), bytes, { mode: 0o600, flag: "wx" });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          requireArchive(sha256(await load(sha)) === sha, "Existing private copy differs");
        }
      },
    );
    await save("evidence.json", evidence);
    await save("review-template.json", template(evidence, environment));
    print({
      evidence: digest(evidence),
      originals: evidence.files.length,
      selected: selection.sourceKeys.length,
    });
    return;
  }

  const inventory = inventorySchema.parse(await read("inventory.json"));
  if (command === "reconcile") {
    const config = configSchema.parse(await read("sources.json"));
    const database = createDb({ url: env("ARCHIVE_DATABASE_URL"), poolMax: 1 });
    try {
      const report = await database.db.transaction((tx) => reconcile(tx, config, inventory), {
        accessMode: "read only",
      });
      await save("reconciliation.json", { ...report, target: target() });
      print(report.totals);
    } finally {
      await database.close();
    }
    return;
  }
  const evidence = evidenceSchema.parse(await read("evidence.json"));
  if (command === "compare") {
    const current = inventorySchema.parse(await read("fresh-inventory.json"));
    const checked = compareInventory(inventory, current, evidence);
    print({ checked, asOf: current.capturedAt, inventory: digest(current) });
    return;
  }
  const batch = plan(inventory, evidence, reviewSchema.parse(await read("review.json")), target());
  if (command === "inspect" || command === "sign") {
    for (const filing of batch.filings) {
      const bytes = await load(filing.decision.sha256);
      requireArchive(
        bytes.length === filing.size && sha256(bytes) === filing.decision.sha256,
        "Review copy differs",
      );
      await checkPdf(bytes);
    }
    if (command === "inspect") {
      print({
        batchDigest: batch.batchDigest,
        sourceRevisions: evidence.files.reduce((n, f) => n + f.sourceKeys.length, 0),
        originals: evidence.files.length,
        files: batch.filings.length,
        releaseBefore: batch.review.releaseBefore,
        held: batch.review.held.length,
      });
      return;
    }
  }
  if (command === "sign" || command === "stage" || command === "publish") {
    requireArchive(args.at(-1) === batch.batchDigest, "Confirm the reviewed batch digest");
  }
  const trust = async () => {
    const path = await realpath(env("ARCHIVE_TRUST_FILE"));
    requireArchive(
      relative(dir, path).startsWith("../") && (await outsideCheckout(dirname(path))),
      "Keep trusted keys outside the transfer directory",
    );
    const registry = trustSchema.parse(JSON.parse((await privateFile(path)).toString("utf8")));
    requireArchive(registry.target === target(), "Trust registry is for another target");
    return registry;
  };
  if (command === "sign") {
    const role = z.enum(["prepare", "publish"]).parse(args[0]);
    if (role === "publish") {
      const current = inventorySchema.parse(await read("fresh-inventory.json"));
      compareInventory(inventory, current, evidence);
    }
    const key = await realpath(env("ARCHIVE_SIGNING_KEY"));
    requireArchive(
      relative(dir, key).startsWith("../") && (await outsideCheckout(dirname(key))),
      "Keep signing keys outside the transfer directory",
    );
    const approval = approve(
      role,
      externalId.parse(env("ARCHIVE_ACTOR")),
      batch.batchDigest,
      (await privateFile(key, 16384)).toString("utf8"),
    );
    const registry = await trust();
    if (role === "publish")
      authorise(
        registry,
        batch.batchDigest,
        approvalSchema.parse(await read("prepare.json")),
        approval,
      );
    else checkApproval(registry, approval, batch.batchDigest, role);
    await save(`${role}.json`, approval);
    print({ approved: role, batchDigest: batch.batchDigest });
    return;
  }
  const db = createDb({ url: env("ARCHIVE_DATABASE_URL"), poolMax: 1 });
  try {
    if (command === "dry-run") {
      print(await dryRun(db.db, batch, load));
      return;
    }
    const op = { db: db.db, files: storage(), trust: await trust() };
    const prepared = approvalSchema.parse(await read("prepare.json"));
    if (command === "stage") print({ staged: await stage(op, batch, load, prepared) });
    else
      print({
        published: await publish(
          op,
          batch,
          prepared,
          approvalSchema.parse(await read("publish.json")),
        ),
      });
  } finally {
    await db.close();
  }
}

try {
  await run();
} catch (error) {
  // Do not surface signed URLs, SQL, tokens, file contents or untrusted provider errors.
  const reason =
    error instanceof ArchiveError
      ? error.message
      : error instanceof z.ZodError
        ? `Invalid input at ${error.issues
            .slice(0, 4)
            .map((i) => i.path.join("."))
            .join(", ")}`
        : error instanceof SyntaxError
          ? "Invalid JSON"
          : (error as NodeJS.ErrnoException)?.code === "EEXIST"
            ? "Output already exists. Use a fresh private directory."
            : "Archive operation failed. Check the private inputs, permissions and service availability.";
  process.stderr.write(`${reason}\n`);
  process.exitCode = 1;
}
