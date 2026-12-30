#!/usr/bin/env bun
/**
 * Can this computer run the local models? Looks only; installs and downloads nothing.
 *   bun run local:check
 */
import { existsSync, statfsSync } from "node:fs";
import { release, totalmem } from "node:os";
import { join } from "node:path";
import models from "./models.json";

export interface Machine {
  readonly os: string;
  readonly arch: string;
  /** Darwin's major version on a Mac: 24 is macOS 15. */
  readonly darwin: number | null;
  readonly memoryGb: number;
  readonly freeDiskGb: number;
  /** 30 before the first install, 5 once the models are here. */
  readonly needDiskGb: number;
  readonly nvidiaGb: number | null;
  /** Commands echo needs that are not installed. */
  readonly missing: readonly string[];
  readonly dockerRuns: boolean;
}

export interface Verdict {
  readonly fit: "ready" | "maybe" | "no";
  readonly notes: readonly string[];
  /** What to fix before echo starts, on any computer. */
  readonly todo: readonly string[];
}

export const isMac = (m: Pick<Machine, "os">) => m.os === "darwin";
const elsewhere = "Use staging, or LOCAL_AI=scaleway with a key.";

// Only the 8 GB NVIDIA line was tried on a real computer; the pilot corrects the others.
export function judge(m: Machine): Verdict {
  const todo = [
    ...m.missing.map((c) => `Install ${c}.`),
    ...(m.dockerRuns ? [] : ["Start Docker."]),
  ];
  const say = (fit: Verdict["fit"], ...notes: string[]): Verdict => ({ fit, notes, todo });
  if (m.freeDiskGb < m.needDiskGb)
    return say(
      "no",
      `${m.freeDiskGb} GB of disk is free and ${m.needDiskGb} GB is needed. Free some space.`,
    );
  if (isMac(m)) {
    if (m.arch !== "arm64")
      return say("no", `This Mac has an Intel chip; the models need an Apple chip. ${elsewhere}`);
    if (m.darwin !== null && m.darwin < 24)
      return say("no", "This Mac needs macOS 15 or newer. Update it in System Settings.");
    if (m.memoryGb < 8) return say("no", `This Mac has too little memory. ${elsewhere}`);
    if (m.memoryGb < 16)
      return say("maybe", "This Mac has less than 16 GB of memory: expect it to be slow.");
    return say("ready", `Apple chip, ${m.memoryGb} GB of memory.`);
  }
  if (m.nvidiaGb === null)
    return say("no", `No NVIDIA card found; the models need one with 8 GB. ${elsewhere}`);
  if (m.nvidiaGb < 6) return say("no", `The NVIDIA card has too little memory. ${elsewhere}`);
  if (m.nvidiaGb < 8 || m.memoryGb < 15)
    return say("maybe", "This computer is below 8 GB of card memory or 16 GB of memory.");
  return say("ready", `NVIDIA card with ${m.nvidiaGb} GB, ${m.memoryGb} GB of memory.`);
}

const run = (cmd: string[]): string | null => {
  try {
    const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "ignore" });
    return r.exitCode === 0 ? r.stdout.toString() : null;
  } catch {
    return null;
  }
};

export function thisMachine(): Machine {
  const mac = process.platform === "darwin";
  const gb = 1024 ** 3;
  const disk = statfsSync(import.meta.dir);
  const card = mac
    ? null
    : run(["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"]);
  const tools = ["ffmpeg", "pnpm", "node", "docker", ...(mac ? ["whisper-server"] : [])];
  return {
    os: process.platform,
    // Bun built for Intel reports x64 on an Apple chip; the system knows better.
    arch:
      mac && run(["sysctl", "-n", "hw.optional.arm64"])?.trim() === "1" ? "arm64" : process.arch,
    darwin: mac ? Number.parseInt(release(), 10) : null,
    memoryGb: Math.round(totalmem() / gb),
    freeDiskGb: Math.floor((disk.bavail * disk.bsize) / gb),
    needDiskGb: models.every((x) => existsSync(join(import.meta.dir, "models", x.file))) ? 5 : 30,
    nvidiaGb: card ? Math.round(Number.parseInt(card, 10) / 1024) : null,
    missing: tools.filter((t) => !Bun.which(t)),
    dockerRuns: run(["docker", "info"]) !== null,
  };
}

if (import.meta.main) {
  const v = judge(thisMachine());
  const title = { ready: "Ready", maybe: "Maybe", no: "Not suitable" }[v.fit];
  process.stdout.write(`${[`${title}: ${v.notes.join(" ")}`, ...v.todo].join("\n")}\n`);
  process.exit(v.fit === "no" ? 1 : 0);
}
