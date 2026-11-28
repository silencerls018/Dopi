import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hardenedFetch } from "../hardenedFetch";
import { desktopT } from "../i18n";
import { writeJsonFileAtomic, writeTextFileAtomic } from "../jsonFile";
import { dreaminaWindowsInstallDir, runDreaminaCli } from "./dreaminaCli";

// These are the Windows payloads published by https://jimeng.jianying.com/cli.
const releaseRoot = "https://lf3-static.bytednsdoc.com/obj/eden-cn/psj_hupthlyk/ljhwZthlaukjlkulzlp";
const binaryRoot = releaseRoot + "/dreamina_cli_beta";

async function download(url: string, maxBytes: number) {
  const result = await hardenedFetch(url, { maxBytes, timeoutMs: 120_000, allowRedirect: false });
  return result.bytes;
}

export async function installWindowsDreamina(): Promise<void> {
  if (process.arch !== "x64") throw new Error(desktopT("dreamina.windowsArch", { arch: process.arch }));
  const [binary, manifest, skill] = await Promise.all([
    download(binaryRoot + "/dreamina_cli_windows_amd64.exe", 96 * 1024 * 1024),
    download(releaseRoot + "/version.json", 128 * 1024),
    download(binaryRoot + "/SKILL.md", 2 * 1024 * 1024),
  ]);
  const release = JSON.parse(manifest.toString("utf8"));
  const pe = binary.length >= 64 && binary.toString("ascii", 0, 2) === "MZ" ? binary.readUInt32LE(60) : -1;
  if (pe < 0 || pe + 6 > binary.length || binary.readUInt32LE(pe) !== 0x4550 || binary.readUInt16LE(pe + 4) !== 0x8664 ||
    typeof release?.version !== "string" || !release.version.trim() || !skill.length) {
    throw new Error(desktopT("dreamina.invalidDownload"));
  }
  const dir = dreaminaWindowsInstallDir();
  await fs.mkdir(dir, { recursive: true });
  const candidate = path.join(dir, ".dreamina-" + randomUUID() + ".exe");
  try {
    await fs.writeFile(candidate, binary, { flag: "wx" });
    const result = await runDreaminaCli(["version"], { bin: candidate, retries: 0, timeoutMs: 20_000 });
    // The CLI can also print an update notice when this is a fresh installation.
    const reported = /^\s*"version"\s*:\s*"([^"]+)"/m.exec(result.stdout)?.[1];
    if (result.code !== 0 || reported !== release.version) throw new Error(desktopT("dreamina.invalidDownload"));

    const settings = path.join(os.homedir(), ".dreamina_cli");
    writeTextFileAtomic(path.join(settings, "dreamina", "SKILL.md"), skill.toString("utf8"));
    writeJsonFileAtomic(path.join(settings, "version.json"), release);
    await fs.rename(candidate, path.join(dir, "dreamina.exe"));
  } finally {
    await fs.rm(candidate, { force: true });
  }
}
