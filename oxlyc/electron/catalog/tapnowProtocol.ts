import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";

export const tapnowRecord = (value: unknown): JsonRecord => (isJsonRecord(value) ? value : {});
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_.:~-]{1,200}$/.test(value);

/** Keep URLs, signatures, prompts and account data out of task and IPC errors. */
export function tapnowProblem(value: unknown): string {
  const data = tapnowRecord(value);
  const text = String(
    data.message || tapnowRecord(data.error).message || data.error || data.reason || data.code || value,
  );
  if (/insufficient|not enough|balance|余额|积分不足/i.test(text)) return "TapNow 可用积分不足，请检查余额或团队额度。";
  if (/subscription|upgrade|paid plan|members? only|free account|not available.*plan|会员/i.test(text))
    return "当前 TapNow 套餐不支持这个模型或设置，请更换模型或参数。";
  if (/moderation|content policy|safety|审核/i.test(text)) return "TapNow 未通过内容审核，请检查提示词与参考素材。";
  if (/rate.limit|too many|频繁/i.test(text)) return "TapNow 请求过于频繁，请稍后再试。";
  if (/unauthori[sz]ed|invalid.token|forbidden|denied/i.test(text))
    return "TapNow 拒绝访问，请重新授权或检查团队权限。";
  if (/invalid|parameter|unsupported|argument|not supported|must be/i.test(text))
    return "TapNow 不接受当前生成参数，请刷新模型并核对模式、参考图和尺寸。";
  return "TapNow 未完成请求，请查看 TapNow 画布中的任务状态。";
}

export function tapnowPayload(result: CallToolResult): JsonRecord {
  let value: unknown = result.structuredContent;
  if (!isJsonRecord(value)) {
    const text = result.content.find((block) => block.type === "text")?.text;
    if (typeof text === "string") {
      try {
        value = JSON.parse(text);
      } catch {
        value = text;
      }
    }
  }
  const data = tapnowRecord(value);
  if (data.status === "rate_limited") throw new Error(tapnowProblem(data.status));
  if (result.isError || data.error || ["error", "blocked", "rejected"].includes(String(data.status))) {
    throw new Error(tapnowProblem(value));
  }
  if (!isJsonRecord(value)) throw new Error("TapNow 返回格式异常，请检查官方画布。");
  return data;
}

export function readTapnowQuote(data: JsonRecord) {
  if (data.balance_covers === false) throw new Error("TapNow 可用积分不足，请检查余额或团队额度。");
  if (data.would_submit === false) throw new Error(tapnowProblem(data));
  if (
    typeof data.estimated_tapies !== "number" ||
    !Number.isFinite(data.estimated_tapies) ||
    data.estimated_tapies < 0 ||
    data.balance_covers !== true ||
    data.would_submit !== true
  )
    throw new Error("无法确认 TapNow 费用和可用额度，未提交生成。请稍后重试。");
  return data.estimated_tapies;
}

export type TapnowTicket = { project_id: string; node_ids: string[] };
export function readTapnowTicket(data: JsonRecord): TapnowTicket {
  if (
    !validId(data.project_id) ||
    !Array.isArray(data.node_ids) ||
    !data.node_ids.length ||
    data.node_ids.length > 20 ||
    !data.node_ids.every(validId) ||
    new Set(data.node_ids).size !== data.node_ids.length
  )
    throw new Error("TapNow 未返回完整任务编号，可能已经提交。请在官方画布核对，避免重复扣费。");
  return { project_id: data.project_id, node_ids: data.node_ids };
}

export function readTapnowProgress(data: JsonRecord, ticket: TapnowTicket, kind: string) {
  if (data.project_id && data.project_id !== ticket.project_id)
    throw new Error("TapNow 返回了其他画布的结果，已停止导入。");
  const entries = data.items ?? data.results ?? data.nodes;
  const items = Array.isArray(entries) ? entries.map(tapnowRecord) : data.node_id ? [data] : [];
  if (
    !items.length ||
    new Set(items.map((item) => item.node_id)).size !== items.length ||
    items.some(
      (row) =>
        !validId(row.node_id) ||
        !ticket.node_ids.includes(row.node_id) ||
        (row.project_id && row.project_id !== ticket.project_id),
    )
  )
    throw new Error("TapNow 任务编号不匹配，未导入结果。");
  const outputs: string[] = [];
  const errors: string[] = [];
  let pending = false;
  for (const id of ticket.node_ids) {
    const item = items.find((row) => row.node_id === id);
    if (
      !item ||
      ["queued", "running", "pending", "processing", "generating", "submitted"].includes(String(item.status))
    ) {
      pending = true;
      continue;
    }
    if (item.status === "failed" || item.status === "cancelled") {
      errors.push(tapnowProblem(item));
      continue;
    }
    const links = Array.isArray(item.media_urls) && item.media_urls.length ? item.media_urls : [item.media_url];
    if (
      item.status !== "done" ||
      item.media_type !== kind ||
      links.length > 20 ||
      !links.every((link): link is string => {
        if (typeof link !== "string" || !URL.canParse(link)) return false;
        const url = new URL(link);
        return url.protocol === "https:" && !url.username && !url.password;
      })
    )
      throw new Error("TapNow 结果状态、类型或下载地址异常，请查询原任务。");
    outputs.push(...links);
  }
  return { pending, outputs: [...new Set(outputs)], errors };
}
