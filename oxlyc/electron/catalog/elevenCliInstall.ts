import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { x as extractTar } from "tar";
import { hardenedFetch } from "../hardenedFetch";
import { getSettingsRoot } from "../settings/settingsRoot";

// @elevenlabs/cli's native optional dependencies. Fetch the pinned native artifact
// directly, never the npm launcher, its lifecycle scripts, or a command on PATH.
export const ELEVEN_CLI_VERSION = "1.21.0";
type Release = { size: number; sha512: string; binarySha256: string };
const releases: Readonly<Record<string, Release | undefined>> = {
  "win32-x64": {
    size: 25283072,
    sha512: "8JY0ihzNJ9/cMWaJ3lYp27vCk5O0BWqUPB0r9p+xkkScmENDBp3XFaADi+B3sHRGgWY+WU45GENGhP+2p/nqMA==",
    binarySha256: "028d029af2caf60ab2ec269d280cff698118c9630ddcd8a5e296544df1a0a8d4",
  },
  "darwin-x64": {
    size: 26536040,
    sha512: "dH1NNdhZuxtNI3KVwiG/AgIeBc1JSzgtK2ICmZ/9VAHtxCNPGl4IXu4yR1kE/qe2+lSDlH4D/kRbQxRJ0kBr9Q==",
    binarySha256: "3153cf5b15cc236c8907fe61ef627b0e20a4644f1243448dca88638c22b691e2",
  },
  "darwin-arm64": {
    size: 25040304,
    sha512: "SA2j/wGdAwh88qVS7WHdlNDxqx5fYgN/kzO1UVjjg7MoWL9G2CZqQFeNIAoByIfc/gfmj6GMx4m73FA+9RoA3A==",
    binarySha256: "a43e33e567705a06d264195b1407e9c15bd7e4af04cf5f67738017d222e0607b",
  },
  "linux-x64": {
    size: 29589512,
    sha512: "JLS2qkNYqmUNXQ4zpg08EyR5S7juqo6uNAykUOLMabXGoVp0wU8c0rRdh5XHXszz0JF3GrTLoMtCj8o/Gyj5BA==",
    binarySha256: "601ed26616b36aafcdcf9cb09a2a97f97b663253522b5530b03888166dbee1aa",
  },
  "linux-arm64": {
    size: 27580832,
    sha512: "RdXPYK3xzl4d6eIei9p2eck6929QmBYe5blHoBG37RHodRUwVTFAzQaMqDAUvbCfdQ1CZ/8mlmWl//tnaee9PQ==",
    binarySha256: "c5a85a618d570eaec3b0c05914a3626b3d4204d86b486cb0b69f5eeb4a9d4236",
  },
};

export function elevenCliPackage(platform = process.platform, arch = process.arch) {
  const target = `${platform}-${arch}`;
  const release = releases[target];
  if (!release) return null;
  const root = path.join(getSettingsRoot(), "media-cli", "elevenlabs", ELEVEN_CLI_VERSION, target);
  const executable = platform === "win32" ? "elevenlabs.exe" : "elevenlabs";
  const url = `https://registry.npmjs.org/@elevenlabs/cli-${target}/-/cli-${target}-${ELEVEN_CLI_VERSION}.tgz`;
  return { ...release, root, url, executable, file: path.join(root, executable) };
}
type NativePackage = NonNullable<ReturnType<typeof elevenCliPackage>>;

function fingerprint(file: string, size: number) {
  const info = fs.lstatSync(file, { bigint: true });
  if (!info.isFile() || info.size !== BigInt(size)) return null;
  return [file, info.dev, info.ino, info.ctimeNs, info.mtimeNs].join(":");
}

// Status checks during settings rendering only stat the file. Verify the actual
// bytes before execution, including after replacement while Dopi is running.
let verified: string | undefined;
export function elevenCliInstalled(): boolean {
  const pkg = elevenCliPackage();
  try {
    return !!pkg && !!fingerprint(pkg.file, pkg.size);
  } catch {
    return false;
  }
}

async function verifyBinary(file: string, pkg: NativePackage): Promise<boolean> {
  try {
    const key = fingerprint(file, pkg.size);
    if (!key) return false;
    if (verified === key) return true;
    const digest = createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
    if (digest.digest("hex") !== pkg.binarySha256 || fingerprint(file, pkg.size) !== key) return false;
    if (file === pkg.file) verified = key;
    return true;
  } catch {
    return false;
  }
}

export async function verifiedElevenCliBinary(): Promise<string> {
  const pkg = elevenCliPackage();
  if (!pkg || !(await verifyBinary(pkg.file, pkg))) throw new Error("ElevenLabs 登录组件未就绪，请在设置中重新安装。");
  return pkg.file;
}

class IntegrityError extends Error {}

function installFailure(error: unknown): Error {
  // Never include filesystem paths or network diagnostics in IPC errors.
  return error instanceof IntegrityError
    ? error
    : new Error("无法安装 ElevenLabs 官方登录组件，请检查网络和磁盘权限后重试。");
}

async function unpack(pkg: NativePackage, staging: string) {
  const { bytes } = await hardenedFetch(pkg.url, {
    maxBytes: 32 * 1024 * 1024,
    timeoutMs: 120000,
    allowRedirect: false,
  });
  if (createHash("sha512").update(bytes).digest("base64") !== pkg.sha512)
    throw new IntegrityError("ElevenLabs 官方组件下载校验失败，请重试。");
  const file = path.join(staging, "package.tgz");
  await fs.promises.writeFile(file, bytes, { flag: "wx" });
  await extractTar({
    file,
    cwd: staging,
    strip: 1,
    strict: true,
    filter: (name, item) =>
      (name === "package/" + pkg.executable || name === "package/LICENSE") && "type" in item && item.type === "File",
  });
  const candidate = path.join(staging, pkg.executable);
  await fs.promises.chmod(candidate, 0o755);
  if (!(await verifyBinary(candidate, pkg))) throw new IntegrityError("ElevenLabs 登录组件文件校验失败。");
  await fs.promises.rename(path.join(staging, "LICENSE"), path.join(pkg.root, "LICENSE"));
  // No unverified or partially extracted executable can become active.
  await fs.promises.rename(candidate, pkg.file);
}

async function install() {
  const pkg = elevenCliPackage();
  if (!pkg) throw new Error("此系统暂无适用的 ElevenLabs 官方登录组件，可使用 API Key 接入。");
  if (await verifyBinary(pkg.file, pkg)) return;
  try {
    await fs.promises.mkdir(pkg.root, { recursive: true, mode: 0o700 });
    const staging = await fs.promises.mkdtemp(path.join(pkg.root, ".install-"));
    try {
      await unpack(pkg, staging);
    } finally {
      await fs.promises.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    }
  } catch (error) {
    throw installFailure(error);
  }
}

let pending: Promise<void> | undefined;
export function ensureElevenCli(): Promise<void> {
  return (pending ??= install().finally(() => {
    pending = undefined;
  }));
}
