// 文本任务的流式引擎（方案 A：路径 B 收口到 AI SDK）。
//
// 取代原 runtime.ts 直 POST /v1/chat/completions（一次性收口）。一个核心两种消费：
// ① 不传 onDelta → 跑完返回最终文本（runTask 文本分支用，对外契约不变）；
// ② 传 onDelta → 逐 token 回调（流式 IPC 用，渲染层增量写节点文档）。
//
// 复用 buildLanguageModelForVendor 与 AI SDK 的完整事件流，只将正文传给调用方。
import { streamText } from "ai";
import { isAstraModel } from './astraPolicy';
import { buildLanguageModelForVendor } from "./vendorLanguageModel";
import { sanitizeForBroadCompat } from "./promptSanitize";
import type { Model, Vendor } from "../catalog/types";

export type StreamTextTaskInput = {
  vendor: Vendor;
  model: Model;
  apiKey: string;
  prompt: string;
  /** image_to_prompt：把参考图作为多模态输入一并喂给模型。 */
  imageUrl?: string;
  temperature?: number;
  maxTokens?: number;
};

export type StreamTextTaskOptions = {
  onDelta?: (delta: string) => void;
  abortSignal?: AbortSignal;
  skillWriting?: boolean;
  /** A candidate can replace user text. A non-empty partial stream is unsafe for adoption. */
  strictCompletion?: boolean;
};

// 文本流式超时（根因修复 2026-06-13）：中转接了连接却不吐 token/不关流时，
// AI SDK 的 textStream for-await 会永久挂起，节点永远停在「正在把任务发给模型」——
// 既不报错也进不了重试。两道闸：
// ① 首字超时：发出请求后这么久还没收到第一个 token 就中断（判活，区别于"慢但在动"）;
// ② 整体超时：收到首字后总时长上限，防开了流又卡死在中途。
// 超时即 abort（真掐断 HTTP 连接，见 buildAiSdkModel 透传 init.signal），并抛错让节点落 error 可重试。
const FIRST_TOKEN_TIMEOUT_MS = 30_000;
const OVERALL_TIMEOUT_MS = 120_000;

/** http(s) URL 走 URL 引用（不内联）；data:/base64 等原样作字符串传给 SDK。 */
function toImagePart(imageUrl: string): { type: "image"; image: URL | string } {
  if (/^https?:\/\//i.test(imageUrl)) {
    try {
      return { type: "image", image: new URL(imageUrl) };
    } catch {
      /* 退回字符串 */
    }
  }
  return { type: "image", image: imageUrl };
}

/**
 * 流式跑一个文本任务。返回 { text, raw }——raw 合成成 OpenAI choices 形状，
 * 让渲染层既有的 extractTextFromChatRaw 零改动继续可用。
 */
export async function streamTextTask(
  input: StreamTextTaskInput,
  opts: StreamTextTaskOptions = {},
): Promise<{ text: string; raw: unknown }> {
  const model = buildLanguageModelForVendor(input.vendor, input.model, input.apiKey);
  const astra = isAstraModel(input.model.modelAlias || input.model.modelKey);
  const longRequest = astra || opts.skillWriting;
  const firstTokenTimeoutMs = longRequest ? 120_000 : FIRST_TOKEN_TIMEOUT_MS;
  const overallTimeoutMs = longRequest ? 300_000 : OVERALL_TIMEOUT_MS;
  // 收口 sanitize（P0-6）：与原文本分支同语义，prompt 统一 ASCII 可移植化。
  const promptText = sanitizeForBroadCompat(input.prompt);
  const content = input.imageUrl
    ? [{ type: "text" as const, text: promptText }, toImagePart(input.imageUrl)]
    : promptText;

  // 内部 controller 统一承载「超时」与「外部取消」两个中断源 → 只给 streamText 一个 signal。
  const controller = new AbortController();
  let timeoutReason: string | null = null;
  const external = opts.abortSignal;
  external?.throwIfAborted();
  const cancel = () => controller.abort();
  external?.addEventListener("abort", cancel, { once: true });
  let firstTokenTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    timeoutReason = `${firstTokenTimeoutMs / 1000} 秒内未收到模型输出`;
    controller.abort();
  }, firstTokenTimeoutMs);
  const overallTimer = setTimeout(() => {
    timeoutReason = `整体超过 ${overallTimeoutMs / 1000}s`;
    controller.abort();
  }, overallTimeoutMs);
  const timeoutError = () =>
    new Error(`文本生成超时（${timeoutReason}），已中断。请重试或更换模型。`);

  let text = "";
  try {
    const result = streamText({
      model,
      messages: [{ role: "user", content }],
      temperature: typeof input.temperature === "number" ? input.temperature : 0.7,
      ...(typeof input.maxTokens === "number" && input.maxTokens > 0 ? { maxTokens: input.maxTokens } : {}),
      abortSignal: controller.signal,
    });
    for await (const part of result.fullStream) {
      if (part.type === 'error') throw part.error;
      if ((part.type !== 'text-delta' && part.type !== 'reasoning') || !part.textDelta) continue;
      if (firstTokenTimer) {
        clearTimeout(firstTokenTimer);
        firstTokenTimer = null;
      }
      if (part.type === 'text-delta') {
        text += part.textDelta;
        opts.onDelta?.(part.textDelta);
      }
    }
    if (timeoutReason) throw timeoutError();
    external?.throwIfAborted();
    const finishReason = await result.finishReason;
    if (finishReason === 'length') throw new Error('输出达到长度上限，内容尚未完成。请增加输出预算或缩短本次任务后重试。');
    if (opts.strictCompletion && finishReason !== 'stop') {
      if (finishReason === 'content-filter') throw new Error('模型服务中止了输出，未收到完整建议。请调整选文或要求。');
      throw new Error('模型未确认输出完成，建议可能不完整。请检查连接后重试。');
    }
    if (finishReason === 'error' || !text.trim()) throw new Error('模型未返回完整的文字结果，请检查连接后重试。');
    return { text, raw: { choices: [{ message: { role: "assistant", content: text } }] } };
  } catch (err) {
    // AI SDK abort 时 textStream 多半静默结束，但个别 provider 会抛——抛了也归一成超时错。
    if (timeoutReason) throw timeoutError();
    throw err;
  } finally {
    if (firstTokenTimer) clearTimeout(firstTokenTimer);
    clearTimeout(overallTimer);
    external?.removeEventListener("abort", cancel);
  }
}
