/**
 * Hardened fetch for main process — SSRF/DoS 防护。
 *
 * 桌面端默认能访问用户本机网络（包括 NAS、路由器、私网服务），
 * 直接 fetch 任意用户/Agent 给的 URL 会带来：
 *  - SSRF：探测私网/localhost 服务
 *  - DoS：下载超大文件撑爆内存或磁盘
 *  - 阻塞：远端慢/挂导致主进程长时间不响应
 *  - 假内容：服务方返回 HTML/exe 但声称是 image/*
 *
 * 本模块只做 main 进程内的"主动出站"加固。renderer / preload 不应直接 fetch。
 */
import { URL } from "node:url";
import net from "node:net";
import http from "node:http";
import https from "node:https";

export type HardenedFetchOptions = {
  /** 超时（毫秒）。默认 20 秒。 */
  timeoutMs?: number;
  /** Optional time to wait for headers or the next nonempty chunk, within the total timeout. */
  idleTimeoutMs?: number;
  /** 最大字节数。超过即中断并抛错。默认 50MB。 */
  maxBytes?: number;
  /** 允许的 content-type 前缀。空则不限。例如 ['image/', 'video/', 'application/json']。 */
  allowContentTypes?: readonly string[];
  /** 允许 redirect。默认 true。 */
  allowRedirect?: boolean;
  /** HTTP method。默认 GET。 */
  method?: string;
  /** 请求头。Authorization / Content-Type 等。 */
  headers?: Record<string, string>;
  /** 请求体。string 直接发，object/array 自动 JSON.stringify。 */
  body?: unknown;
  /** 是否拒抛非 2xx —— 默认 true（保持旧行为）。设为 false 则返回任何 status 不抛错（让调用方读 body 自己判断）。 */
  throwOnNon2xx?: boolean;
  /**
   * 内部可信本地服务的精确 origin 白名单。只允许完全同源的私网/回环 URL，且启用后强制禁止重定向。
   * 不得从 renderer/Agent 原样透传；当前只由已配置的本地 ComfyUI 产物回收使用。
   */
  allowedPrivateOrigins?: readonly string[];
};

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;

export class FetchIdleTimeout extends Error {
  constructor(idleMs: number) {
    super(`Fetch stalled for ${idleMs}ms`);
  }
}

/**
 * 判定主机名是否落在私网/回环范围。
 *
 * 拦截：
 *  - localhost / *.localhost
 *  - 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
 *  - 169.254.0.0/16 (link-local，包括 AWS metadata 169.254.169.254)
 *  - 0.0.0.0
 *  - ::1, fc00::/7, fe80::/10
 *  - .local (mDNS)
 *
 * 不解析 DNS — 这里不做 DNS rebinding 防护（renderer 不直接出网，
 * 攻击面有限）。如果未来支持用户自定义 hook 出网，再加 DNS resolve + recheck。
 */
export function isPrivateHost(hostname: string): boolean {
  // Lab-only escape hatch: when LAB_ALLOW_LOCALHOST=1, permit localhost so that
  // attack fixtures served from a local test server can be fetched.
  // This env var must NEVER be set in production builds.
  if (process.env.LAB_ALLOW_LOCALHOST === "1") return false;
  const host = hostname.toLowerCase().trim();
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "0.0.0.0" || host === "[::]" || host === "::") return true;

  // IPv6 literal — strip brackets
  const ipv6 = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (net.isIPv6(ipv6)) {
    const lower = ipv6.toLowerCase();
    if (lower === "::1") return true;
    if (lower.startsWith("fe80") || lower.startsWith("fc") || lower.startsWith("fd")) return true;
    return false;
  }

  if (!net.isIPv4(host)) {
    // 非 IP 字面量 → 让 OS 解析。本模块不做 rebind 防御，但拦明显的 localhost。
    return false;
  }

  const parts = host.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 0) return true;
  return false;
}

function isExplicitlyAllowedPrivateOrigin(url: URL, allowedOrigins: readonly string[]): boolean {
  return allowedOrigins.some((rawOrigin) => {
    try {
      const allowed = new URL(rawOrigin);
      return (allowed.protocol === "http:" || allowed.protocol === "https:") && allowed.origin === url.origin;
    } catch {
      return false;
    }
  });
}

function assertSafeUrl(targetUrl: string, allowedPrivateOrigins: readonly string[] = []): URL {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    throw new Error("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Only http/https URLs are allowed (got ${url.protocol})`);
  }
  if (isPrivateHost(url.hostname) && !isExplicitlyAllowedPrivateOrigin(url, allowedPrivateOrigins)) {
    throw new Error(`Refusing to fetch private/loopback host: ${url.hostname}`);
  }
  return url;
}

function isAllowedContentType(contentType: string, allow: readonly string[]): boolean {
  const lower = contentType.toLowerCase().split(";")[0]?.trim() || "";
  return allow.some((prefix) => lower.startsWith(prefix.toLowerCase()));
}

export type HardenedFetchResult = {
  bytes: Buffer;
  contentType: string;
  status: number;
  finalUrl: string;
  truncated: boolean;
};

function errorChainText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      parts.push(`${current.name}: ${current.message}`);
      current = (current as Error & { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return parts.join(" | ");
}

function shouldRetryFetchOverIpv4(error: unknown, method: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  return /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|socket|TLS|SSL|handshake|fetch failed/i.test(errorChainText(error));
}

/**
 * Chromium/undici 的双栈 TLS 在少数媒体 CDN 上会被对端复位；Node 的 IPv4 HTTPS 通道可正常读取。
 * 仅作为 GET/HEAD 网络失败后的回退，继续执行与主通道相同的 SSRF、重定向、大小和类型检查。
 */
async function fetchOverIpv4(
  startUrl: URL,
  options: HardenedFetchOptions,
  allowedPrivateOrigins: readonly string[],
  redirectCount = 0,
  progress?: { signal: AbortSignal; received(): void },
): Promise<HardenedFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const allowRedirect = allowedPrivateOrigins.length === 0 && options.allowRedirect !== false;
  const method = (options.method || "GET").toUpperCase();
  const client = startUrl.protocol === "https:" ? https : http;

  return new Promise<HardenedFetchResult>((resolve, reject) => {
    const fail = (error: Error) => reject(progress?.signal.aborted ? progress.signal.reason : error);
    const request = client.request(startUrl, {
      method,
      headers: options.headers,
      family: 4,
      signal: progress?.signal,
    }, (response) => {
      progress?.received();
      const status = response.statusCode || 0;
      const location = response.headers.location;
      if (status >= 300 && status < 400 && location) {
        response.resume();
        if (!allowRedirect) return reject(new Error(`Redirect not allowed (HTTP ${status})`));
        if (redirectCount >= 5) return reject(new Error("Too many redirects"));
        let redirected: URL;
        try {
          redirected = assertSafeUrl(new URL(location, startUrl).toString(), allowedPrivateOrigins);
        } catch (error) {
          return reject(error);
        }
        void fetchOverIpv4(redirected, options, allowedPrivateOrigins, redirectCount + 1, progress).then(resolve, reject);
        return;
      }
      if ((status < 200 || status >= 300) && options.throwOnNon2xx !== false) {
        response.resume();
        reject(new Error(`Fetch failed: HTTP ${status}`));
        return;
      }

      const contentType = String(response.headers["content-type"] || "");
      if (options.allowContentTypes && !isAllowedContentType(contentType, options.allowContentTypes)) {
        response.resume();
        reject(new Error(
          `Unsupported content type: ${contentType || "<empty>"} (expected one of ${options.allowContentTypes.join(", ")})`,
        ));
        return;
      }
      const declaredLength = Number(response.headers["content-length"] || "0");
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        response.destroy();
        reject(new Error(`Response too large: declared ${declaredLength} bytes (limit ${maxBytes})`));
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      response.on("data", (chunk: Buffer) => {
        if (chunk.length) progress?.received();
        total += chunk.length;
        if (total > maxBytes) {
          response.destroy(new Error(`Response exceeded ${maxBytes} bytes`));
          return;
        }
        chunks.push(Buffer.from(chunk));
      });
      response.on("end", () => resolve({
        bytes: Buffer.concat(chunks, total),
        contentType,
        status,
        finalUrl: startUrl.toString(),
        truncated: false,
      }));
      response.on("error", fail);
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`Fetch timed out after ${timeoutMs}ms`)));
    request.on("error", fail);
    request.end();
  });
}

/**
 * 安全 fetch — 主流程：
 *  1. assert URL 合法 + 非私网
 *  2. 带超时 + redirect 控制发请求
 *  3. 校验 content-type（若指定）
 *  4. 流式累计 bytes，超过 maxBytes 即中断
 */
export async function hardenedFetch(
  rawUrl: string,
  options: HardenedFetchOptions = {},
): Promise<HardenedFetchResult> {
  const allowedPrivateOrigins = options.allowedPrivateOrigins || [];
  const url = assertSafeUrl(rawUrl, allowedPrivateOrigins);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  // 可信本地服务只允许精确同源的一跳请求。禁止重定向，避免先访问重定向目标、事后才校验。
  const allowRedirect = allowedPrivateOrigins.length === 0 && options.allowRedirect !== false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Fetch timed out after ${timeoutMs}ms`)), timeoutMs);
  const idleMs = options.idleTimeoutMs;
  const idleTimer = idleMs === undefined ? undefined : setTimeout(() =>
    controller.abort(new FetchIdleTimeout(idleMs)), idleMs);

  const method = (options.method || "GET").toUpperCase();
  try {
    const hasBody = method !== "GET" && method !== "HEAD" && options.body != null;
    const requestHeaders = { ...(options.headers || {}) };
    let bodyInit: string | undefined;
    if (hasBody) {
      bodyInit = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
      if (!Object.keys(requestHeaders).some((k) => k.toLowerCase() === "content-type")) {
        requestHeaders["Content-Type"] = "application/json";
      }
    }
    const response = await fetch(url, {
      method,
      signal: controller.signal,
      redirect: allowRedirect ? "follow" : "error",
      headers: requestHeaders,
      ...(bodyInit !== undefined ? { body: bodyInit } : {}),
    });
    idleTimer?.refresh();
    if (!response.ok && options.throwOnNon2xx !== false) {
      throw new Error(`Fetch failed: HTTP ${response.status}`);
    }

    // 重定向终点必须也通过私网检查
    if (response.url && response.url !== url.toString()) {
      assertSafeUrl(response.url, allowedPrivateOrigins);
    }

    const contentType = response.headers.get("content-type") || "";
    if (options.allowContentTypes && !isAllowedContentType(contentType, options.allowContentTypes)) {
      throw new Error(
        `Unsupported content type: ${contentType || "<empty>"} (expected one of ${options.allowContentTypes.join(", ")})`,
      );
    }

    // Content-Length 提前拦
    const declaredLength = Number(response.headers.get("content-length") || "0");
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new Error(`Response too large: declared ${declaredLength} bytes (limit ${maxBytes})`);
    }

    // 流式累计 — 超 maxBytes 立刻断
    if (!response.body) {
      throw new Error("Response has no body");
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body.getReader();
    let truncated = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      idleTimer?.refresh();
      total += value.byteLength;
      if (total > maxBytes) {
        truncated = true;
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new Error(`Response exceeded ${maxBytes} bytes`);
      }
      chunks.push(value);
    }

    return {
      bytes: Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)), total),
      contentType,
      status: response.status,
      finalUrl: response.url || url.toString(),
      truncated,
    };
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Fetch timed out after ${timeoutMs}ms`, { cause: error });
    }
    if (shouldRetryFetchOverIpv4(error, method)) {
      if (idleTimer) {
        idleTimer.refresh();
        return await fetchOverIpv4(url, options, allowedPrivateOrigins, 0, {
          signal: controller.signal, received: () => idleTimer.refresh(),
        });
      }
      return fetchOverIpv4(url, options, allowedPrivateOrigins);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    clearTimeout(idleTimer);
  }
}

/** 仅做 text 解析（小一些的 limit，避免 SSRF 探测）。 */
export async function hardenedFetchText(
  rawUrl: string,
  options: HardenedFetchOptions = {},
): Promise<{ text: string; contentType: string; status: number; finalUrl: string; truncated: boolean }> {
  const TEXT_DEFAULT_MAX = 5 * 1024 * 1024;
  const result = await hardenedFetch(rawUrl, { maxBytes: TEXT_DEFAULT_MAX, ...options });
  return {
    text: result.bytes.toString("utf8"),
    contentType: result.contentType,
    status: result.status,
    finalUrl: result.finalUrl,
    truncated: result.truncated,
  };
}
