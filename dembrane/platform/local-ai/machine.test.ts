import { expect, test } from "bun:test";
import { judge, type Machine } from "./machine";

const mac: Machine = {
  os: "darwin",
  arch: "arm64",
  darwin: 25,
  memoryGb: 16,
  freeDiskGb: 200,
  needDiskGb: 30,
  nvidiaGb: null,
  missing: [],
  dockerRuns: true,
};
const pc: Machine = { ...mac, os: "linux", arch: "x64", darwin: null, nvidiaGb: 8 };

test.each([
  ["an Apple chip with 16 GB", mac, "ready"],
  ["an Apple chip with 8 GB", { ...mac, memoryGb: 8 }, "maybe"],
  ["an Intel Mac", { ...mac, arch: "x64" }, "no"],
  ["macOS 14", { ...mac, darwin: 23 }, "no"],
  ["a full disk", { ...mac, freeDiskGb: 12 }, "no"],
  ["the same disk once installed", { ...mac, freeDiskGb: 12, needDiskGb: 5 }, "ready"],
  ["an 8 GB NVIDIA card", pc, "ready"],
  ["a 6 GB NVIDIA card", { ...pc, nvidiaGb: 6 }, "maybe"],
  ["no NVIDIA card", { ...pc, nvidiaGb: null }, "no"],
] as const)("%s", (_, machine, fit) => {
  expect(judge(machine).fit).toBe(fit);
});

test("a fit computer still says what to install and start", () => {
  const v = judge({ ...mac, missing: ["ffmpeg"], dockerRuns: false });
  expect(v).toMatchObject({ fit: "ready", todo: ["Install ffmpeg.", "Start Docker."] });
});
