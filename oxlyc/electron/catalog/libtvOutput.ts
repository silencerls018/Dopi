/** 递归收集显式结果字段里的媒体 URL。不要扫整个节点，否则 imageList 的输入素材会冒充生成结果。 */
function collectUrls(value: unknown, out: Set<string>): void {
  if (typeof value === "string") {
    const withExt = /https?:\/\/[^\s"'`)}]+(?:\.(?:png|jpe?g|webp|gif|mp4|webm|mov|avif))(?:\?[^)\s"'`]*)?/gi;
    let m: RegExpExecArray | null;
    while ((m = withExt.exec(value)) !== null) out.add(m[0]);
    const anyHttp = /https?:\/\/[^\s"'`)}]+/gi;
    while ((m = anyHttp.exec(value)) !== null) {
      const u = m[0];
      if (/liblib|libtv|aliyuncs|qiniucdn|volces|byteimg|cdn|oss/i.test(u)) out.add(u);
    }
    return;
  }
  if (Array.isArray(value)) { value.forEach((v) => collectUrls(v, out)); return; }
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectUrls(v, out);
  }
}

/** LibTV 节点详情同时含参考素材和成品；按本次节点类型只保留真正的结果媒体。 */
export function selectLibtvResultUrls(urls: readonly string[], nodeType: "image" | "video"): string[] {
  // upload-images 是生成前上传的输入节点，不是成品。即使厂商把它混在响应里、且扩展名是无法判断
  // 媒体类型的 .bin，也绝不能回退收进结果，否则 renderer 会把参考图当视频下载、写历史、污染素材库。
  const candidates = urls.filter((url) => !/\/upload-images\//i.test(url));
  const matches = candidates.filter((url) => nodeType === "video"
    ? /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url)
    : /\.(?:png|jpe?g|webp|gif|avif)(?:[?#]|$)/i.test(url));
  // 有些成品链接没有扩展名，保留非 upload 输入的宽容回退；已知输入永不回退。
  return matches.length > 0 ? matches : candidates;
}

/**
 * CLI 的 create-and-connect 会连续打印“建节点结果”和“终态节点详情”两段 JSON，中间还可能夹日志。
 * 不能用 first "{" → last "}" 当成一个 JSON；那必然解析失败并退回全文扫 URL，把第一段里的
 * imageList 输入素材一并捞走。按字符串/转义感知的括号深度逐段切出完整 JSON，逐段只读显式结果字段。
 */
function splitCliOutput(text: string) {
  const logs: string[] = [];
  let lastEnd = 0;
  const values: unknown[] = [];
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (start < 0) {
      if (char === "{") { start = index; depth = 1; }
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    if (depth !== 0) continue;
    try {
      values.push(JSON.parse(text.slice(start, index + 1), (key, value, context?: { source: string }) =>
        /^(?:taskId|task_id|submit_id)$/.test(key) && typeof value === "number" && !Number.isSafeInteger(value) && context?.source ? context.source : value));
      logs.push(text.slice(lastEnd, start));
      lastEnd = index + 1;
    } catch {
      logs.push(text.slice(lastEnd, start));
      lastEnd = index + 1;
    }
    start = -1;
  }
  logs.push(text.slice(lastEnd, start < 0 ? text.length : start));
  return { values, log: logs.join("\n").trim() };
}
export function parseJsonObjects(text: string): unknown[] {
  return splitCliOutput(text).values;
}

export type LibtvNormalized = {
  submitId: string;
  nodeKey: string;
  genStatus: 'success' | 'failed' | 'running' | 'unknown';
  failReason: string;
  remoteUrls: string[];
};

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function first(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  }
  return '';
}

/** A create receipt, provider task state and CLI diagnostics are different records.
 * Only the node's output fields carry generated media; request parameters also contain URLs and prompts. */
export function normalizeLibtvOutput(stdout: string, stderr: string): LibtvNormalized {
  const out = splitCliOutput(stdout);
  const err = splitCliOutput(stderr);
  const result: LibtvNormalized = { submitId: '', nodeKey: '', genStatus: 'unknown', failReason: '', remoteUrls: [] };
  const urls = new Set<string>();
  let statusReason = '';
  for (const entry of [...out.values, ...err.values]) {
    const record = object(entry);
    const node = object(record.reactFlowNode);
    const data = object(record.data ?? node.data ?? record);
    const info = object(data.taskInfo ?? record.taskInfo);
    result.nodeKey = first(record.nodeKey, record.newNodeKey, node.id, data.nodeKey) || result.nodeKey;
    result.submitId = first(info.taskId, data.taskId, record.taskId, record.submit_id) || result.submitId;
    const status = first(info.status, data.status, record.status).toLowerCase();
    const reason = first(info.failedReason, data.failedReason, record.failedReason, info.fail_reason, data.fail_reason, record.fail_reason);
    const error = first(object(record.error).message, record.error, object(data.error).message, data.error);
    if (reason || error || record.ok === false || ['3', '4', 'failed', 'fail', 'error', 'cancelled', 'canceled'].includes(status)) {
      result.genStatus = 'failed';
      statusReason = reason || error || first(info.message, data.message, record.message) || statusReason;
      continue;
    }
    if (['0', '1', 'running', 'queued', 'processing', 'pending'].includes(status) || (info.loading === true && status !== '2')) {
      if (result.genStatus === 'unknown') result.genStatus = 'running';
      continue;
    }
    collectUrls(data.url, urls);
    collectUrls(data.results, urls);
    collectUrls(data.result, urls);
  }

  const lastError = [err.log, out.log].flatMap(log => log.split(/[\r\n]+/))
    .map(line => line.trim()).find(line => /(?:failed|error|timeout|unauthori[sz]ed|quota|timed out|失败|错误|未登录|超时|积分不足)/iu.test(line)
      && !/^[{\["]/.test(line));
  if (!out.values.length && !err.values.length && !stdout.includes('{')) collectUrls(stdout, urls);
  if (result.genStatus === 'failed') result.failReason = (statusReason || lastError || '').slice(0, 900);
  else if (urls.size) { result.genStatus = 'success'; result.remoteUrls = [...urls]; }
  else if (lastError || (!result.nodeKey && err.log)) result.failReason = (lastError || err.log).slice(0, 900);
  return result;
}
