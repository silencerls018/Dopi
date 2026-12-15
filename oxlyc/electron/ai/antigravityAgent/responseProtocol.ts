import type { NativeDecision } from '../nativeDecisionSessions';
import type { ToolSelection } from '../qoderAgent/toolBridge';
import { parseAntigravityToolOutput } from './toolProtocol';

type FailureCode = 'permission_denied' | 'content_blocked' | 'native_tool_attempt'
  | 'invalid_output' | 'empty_output' | 'authentication_error' | 'rate_limit' | 'upstream_error';

export class AntigravityResponseError extends Error {
  constructor(message: string, readonly code: FailureCode, readonly status: number) {
    super(`Antigravity：${redact(message)}`);
    this.name = 'AntigravityResponseError';
  }
}

function redact(message: string): string {
  return message.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(["']?(?:access_token|refresh_token|accessToken|refreshToken|token|apiKey)["']?\s*[:=]\s*)["']?[^\s,"'}]+["']?/gi, '$1[redacted]')
    .slice(0, 1000);
}

export function antigravityNeedsLogin(message: string): boolean {
  return /not authenticated|authentication required|login required|not logged|not signed in|please (?:sign in|log in)\b|unauthorized|\b401\b/i.test(message);
}

export function safeAntigravityError(value: unknown): AntigravityResponseError {
  if (value instanceof AntigravityResponseError) return value;
  const raw = String(value instanceof Error ? value.message
    : value && typeof value === 'object' && 'message' in value ? value.message : value || '原生调用未完成');
  if (/content.*(?:safety|filter|block)|safety.*(?:reject|block)|PROHIBITED_CONTENT|SAFETY_BLOCKED/i.test(raw)) {
    return new AntigravityResponseError('上游内容安全检查拒绝了本轮请求；本轮已停止，已执行操作以 Hermes 回执为准。', 'content_blocked', 422);
  }
  if (/permission.*(?:denied|check failed)|user denied|not allowed/i.test(raw)) {
    return new AntigravityResponseError('原生操作未获授权；本轮已停止，已执行操作以 Hermes 回执为准。', 'permission_denied', 422);
  }
  if (antigravityNeedsLogin(raw)) {
    return new AntigravityResponseError(raw, 'authentication_error', 401);
  }
  if (/quota exceeded|rate.?limit|resource.exhausted|\b429\b/i.test(raw)) {
    return new AntigravityResponseError(raw, 'rate_limit', 429);
  }
  return new AntigravityResponseError(raw, 'upstream_error', 502);
}

/** A contract/policy failure requires correction, not identical retries.
 * 422 avoids Hermes treating 400 as overflow or 403 as a rejected API key. */
export function antigravityHttpError(error: Error) {
  const failure = safeAntigravityError(error);
  return { status: failure.status, code: failure.code, message: failure.message };
}

export type AntigravityStreamFrame = {
  event?: string;
  conversation_id?: string;
  step_update?: { step_type?: string; tool_name?: string; text_delta?: string;
    tool_info?: { parameters?: unknown; error?: { message?: string } } };
  result?: { conversation_id?: string; status?: string; response?: unknown;
    structured_output?: unknown; error?: unknown; denied_actions?: unknown[] };
};

/** Metadata only: never put prompts, proposed arguments or account data in errors. */
function diagnostic(result: NonNullable<AntigravityStreamFrame['result']>): string {
  const id = typeof result.conversation_id === 'string' && /^[\w-]{1,80}$/.test(result.conversation_id)
    ? `，会话 ${result.conversation_id}` : '';
  const structured = result.structured_output;
  const shape = structured == null ? 'absent' : Array.isArray(structured) ? 'array' : typeof structured;
  return `（structured_output=${shape}，response=${typeof result.response === 'string' ? result.response.length : 0} 字符${id}）`;
}

function present(value: unknown): boolean {
  return value != null && (typeof value !== 'string' || value.trim().length > 0);
}

/** Only a validated terminal result leaves this decoder. In particular, CLI
 * SUCCESS can still carry denied_actions; an exit code alone is not success.
 * https://www.antigravity.google/docs/cli/headless/ */
export function antigravityResponseDecoder(selection: ToolSelection, onText: (text: string) => void) {
  let text = '';
  return (raw: Record<string, unknown>): NativeDecision | undefined => {
    const frame = raw as AntigravityStreamFrame;
    const step = frame.step_update;
    if (frame.event === 'step_update' && step) {
      if (step.step_type === 'tool' && step.tool_name !== 'finish') {
        throw new AntigravityResponseError('检测到原生工具调用，已中止本轮；请检查 CLI 自定义 agent 的工具限制。'
          + '本轮未向 Hermes 提交工具调用。', 'native_tool_attempt', 422);
      }
      // finish is a response-control step (step_type=finish in agy 1.4.2).
      // Buffer even plain text so a subsequent denial cannot look successful.
      if (step.step_type === 'agent_response' && typeof step.text_delta === 'string') text += step.text_delta;
      return;
    }
    if (frame.event !== 'result' || !frame.result) return;
    const result = frame.result;
    if (Array.isArray(result.denied_actions) && result.denied_actions.length) {
      throw new AntigravityResponseError('原生操作未获授权；本轮未完成'
        + (result.status === 'SUCCESS' ? '，不能仅凭 CLI 的 SUCCESS 判定成功。' : '。')
        + diagnostic(result), 'permission_denied', 422);
    }
    if (result.status !== 'SUCCESS') {
      const detail = typeof result.error === 'string' ? result.error
        : result.error && typeof result.error === 'object' && 'message' in result.error ? String(result.error.message) : '原生调用未完成';
      throw safeAntigravityError(detail);
    }
    if (selection.tools.length) {
      // Prefer the official object. Fall back only when absent/empty, never
      // replace a malformed authoritative object with a plausible text reply.
      const value = present(result.structured_output) ? result.structured_output
        : present(result.response) ? result.response : text;
      if (!present(value)) throw new AntigravityResponseError('CLI 返回空结果；没有交给 BOT 执行。'
        + diagnostic(result), 'empty_output', 422);
      let output: ReturnType<typeof parseAntigravityToolOutput>;
      try { output = parseAntigravityToolOutput(value, selection); }
      catch (error) {
        throw new AntigravityResponseError((error instanceof Error ? error.message : '工具响应格式错误')
          + diagnostic(result), 'invalid_output', 422);
      }
      if (output.content) onText(output.content);
      return { ...output, reusable: true };
    }
    const content = typeof result.response === 'string' && result.response ? result.response : text;
    if (!content.trim()) throw new AntigravityResponseError('CLI 返回空回答。' + diagnostic(result), 'empty_output', 422);
    onText(content);
    return { content, calls: [], reusable: true };
  };
}
