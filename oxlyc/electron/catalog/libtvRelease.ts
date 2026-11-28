import { hardenedFetch } from "../hardenedFetch";

/** Minimum supported protocol; the current release comes from the official channel. */
export const LIBTV_MIN_VERSION = "1.1.3";
export const LIBTV_RELEASE_URL = "https://api2.liblib.art/api/www/landing-activities/getById?id=240";
export type LibtvRelease = { version: string; skillUrl: string };

export function compareVersions(left: string, right: string): number {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0) ? -1 : 1;
  }
  return 0;
}

export function parseLibtvVersion(text: string): string {
  return text.match(/\b(\d+\.\d+\.\d+)\b/)?.[1] ?? "";
}

/** The channel's skill URL is authoritative; never construct it from the version. */
export function parseLibtvRelease(value: unknown): LibtvRelease {
  const response = value as { code?: unknown; data?: { linkUrl?: unknown } } | null;
  if (response?.code !== 0 || typeof response.data?.linkUrl !== "string") {
    throw new Error("LibTV 官方发布信息无效，请稍后重试。");
  }
  const release = JSON.parse(response.data.linkUrl) as { version?: unknown; skill?: unknown } | null;
  const version = typeof release?.version === "string" ? release.version.trim() : "";
  if (!/^\d+\.\d+\.\d+$/.test(version) || compareVersions(version, LIBTV_MIN_VERSION) < 0) {
    throw new Error("LibTV 官方发布版本无效或低于当前支持版本。");
  }
  const skillUrl = typeof release?.skill === "string" ? release.skill.trim() : "";
  const url = new URL(skillUrl);
  if (url.origin !== "https://liblibai-web-static.liblib.cloud" || url.username || url.password
    || !url.pathname.startsWith("/cli/") || !url.pathname.endsWith(".zip") || url.hash) {
    throw new Error("LibTV 安装包地址不是受支持的官方 HTTPS 地址。");
  }
  return { version, skillUrl };
}

let pending: Promise<LibtvRelease> | undefined;
let cached: { release: LibtvRelease; expires: number } | undefined;
let lastFailure: { error: Error; expires: number } | undefined;

/** Cache status checks, but installation always requests fresh release metadata. */
export function getLibtvRelease(force = false): Promise<LibtvRelease> {
  if (pending) return pending;
  if (!force && cached && Date.now() < cached.expires) return Promise.resolve(cached.release);
  if (!force && lastFailure && Date.now() < lastFailure.expires) return Promise.reject(lastFailure.error);
  pending = hardenedFetch(LIBTV_RELEASE_URL, {
    timeoutMs: 8_000, maxBytes: 128 * 1024, allowContentTypes: ["application/json"], allowRedirect: false,
  }).then(result => {
    const release = parseLibtvRelease(JSON.parse(result.bytes.toString("utf8")));
    cached = { release, expires: Date.now() + 60 * 60 * 1000 };
    lastFailure = undefined;
    return release;
  }).catch(error => {
    lastFailure = { error: error instanceof Error ? error : new Error(String(error)), expires: Date.now() + 60_000 };
    throw lastFailure.error;
  }).finally(() => { pending = undefined; });
  return pending;
}
