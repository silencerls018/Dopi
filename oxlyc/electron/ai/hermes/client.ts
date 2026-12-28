import { consumeHermesSse } from "./sse";
import { astraEffort, isAstraModel } from '../astraPolicy';
import { hermesModelProvider } from './modelRuntimeConfig';
import { persistProjectBoardBinding } from "./projectBoardBinding";
import { randomUUID } from 'node:crypto';
import { CanvasProfileAdmissionRefused, isCanvasProfileUrl, refusedCanvasRun, submitHermesRun } from './canvasRunAdmission';
import {
  HermesClientError,
  type HermesCapabilities,
  type HermesFeatureSupport,
  type HermesCompatibility,
  type HermesHealth,
  type HermesProbeResult,
  type HermesRunEvent,
  type HermesRunSteer,
  type HermesRunRequest,
  type HermesRunStart,
  type HermesRunStatus,
  type HermesToolset,
} from "./types";

type FetchLike = typeof fetch;

export type HermesClientOptions = {
  baseUrl?: string;
  apiKey: string;
  requestTimeoutMs?: number;
  fetchImpl?: FetchLike;
  /** Profile-owned toolsets that Hermes 0.21 intentionally omits from /v1/toolsets. */
  declaredToolsets?: HermesToolset[];
};

export type HermesDesktopApiRequest = {
  path: string;
  method?: "DELETE" | "GET" | "POST" | "PUT" | "PATCH";
  body?: unknown;
  timeoutMs?: number;
};

const DEFAULT_BASE_URL = "http://127.0.0.1:8642";
const DEFAULT_TIMEOUT_MS = 15_000;
const RUN_ID_PATTERN = /^run_[a-zA-Z0-9]+$/;
const TERMINAL_STATES = new Set(["completed", "failed", "cancelled"]);

function normalizedBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HermesClientError("invalid-config", "Hermes base URL is invalid");
  }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") {
    throw new HermesClientError("invalid-config", "Hermes must use http://127.0.0.1 on the local machine");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new HermesClientError("invalid-config", "Hermes base URL cannot contain credentials, query, or fragment");
  }
  return url.toString().replace(/\/$/, "");
}

function assertRunId(runId: string): void {
  if (!RUN_ID_PATTERN.test(runId)) {
    throw new HermesClientError("invalid-config", "Hermes run ID is invalid");
  }
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function errorMessageFromBody(body: unknown, status: number): string {
  const root = recordValue(body);
  const nested = recordValue(root?.error);
  return stringValue(nested?.message) || stringValue(root?.message) || `Hermes request failed with HTTP ${status}`;
}

function parseHealth(value: unknown): HermesHealth {
  const root = recordValue(value);
  const status = stringValue(root?.status);
  const platform = stringValue(root?.platform);
  if (!root || !status || !platform) {
    throw new HermesClientError("invalid-response", "Hermes health response is invalid");
  }
  return { status, platform, version: stringValue(root.version) };
}

function parseCapabilities(value: unknown): HermesCapabilities {
  const root = recordValue(value);
  const auth = recordValue(root?.auth);
  const runtime = recordValue(root?.runtime);
  const features = recordValue(root?.features);
  const endpoints = recordValue(root?.endpoints);
  if (!root || !auth || !runtime || !features || !endpoints) {
    throw new HermesClientError("invalid-response", "Hermes capabilities response is invalid");
  }
  return {
    object: stringValue(root.object) || "",
    platform: stringValue(root.platform) || "",
    model: stringValue(root.model),
    auth: { type: stringValue(auth.type), required: auth.required === true },
    runtime: {
      mode: stringValue(runtime.mode),
      tool_execution: stringValue(runtime.tool_execution),
      split_runtime: runtime.split_runtime === true,
    },
    features: { ...features },
    endpoints: { ...endpoints } as HermesCapabilities["endpoints"],
  };
}

function parseRunStatus(value: unknown): HermesRunStatus {
  const root = recordValue(value);
  const runId = stringValue(root?.run_id);
  const status = stringValue(root?.status);
  if (!root || !runId || !status) {
    throw new HermesClientError("invalid-response", "Hermes run status response is invalid");
  }
  return {
    object: stringValue(root.object) || "hermes.run",
    runId,
    status,
    sessionId: stringValue(root.session_id),
    model: stringValue(root.model),
    output: stringValue(root.output),
    error: stringValue(root.error),
    usage: recordValue(root.usage),
    lastEvent: stringValue(root.last_event),
    ...(typeof root.pending_steer === 'string' && root.pending_steer && { pendingSteer: root.pending_steer }),
    createdAt: numberValue(root.created_at),
    updatedAt: numberValue(root.updated_at),
  };
}

function parseToolsets(value: unknown): HermesToolset[] {
  const root = recordValue(value);
  if (!root || !Array.isArray(root.data)) {
    throw new HermesClientError("invalid-response", "Hermes toolsets response is invalid");
  }
  const toolsets: HermesToolset[] = [];
  for (const item of root.data) {
    const record = recordValue(item);
    const name = stringValue(record?.name);
    if (!record || !name) continue;
    toolsets.push({
      name,
      enabled: record.enabled === true,
      tools: Array.isArray(record.tools) ? record.tools.filter((tool): tool is string => typeof tool === "string") : [],
    });
  }
  return toolsets;
}

export function assessHermesCompatibility(capabilities: HermesCapabilities): HermesCompatibility {
  const issues: string[] = [];
  if (capabilities.platform !== "hermes-agent") issues.push("platform must be hermes-agent");
  if (capabilities.auth.type !== "bearer" || capabilities.auth.required !== true) {
    issues.push("bearer authentication must be required");
  }
  if (capabilities.runtime.tool_execution !== "server" || capabilities.runtime.split_runtime !== false) {
    issues.push("runtime must use server-side tool execution without split runtime");
  }
  for (const feature of ["run_submission", "run_status", "run_events_sse", "run_stop"] as const) {
    if (capabilities.features[feature] !== true) issues.push(`missing required feature: ${feature}`);
  }
  return { compatible: issues.length === 0, issues };
}

/** 画布桥与普通运行共用官方 Runs 契约；具体工具由目标 Profile 的 toolsets 决定。 */
export function assessHermesOxlycToolsCompatibility(capabilities: HermesCapabilities): HermesCompatibility {
  return assessHermesCompatibility(capabilities);
}

export function detectHermesFeatureSupport(capabilities: HermesCapabilities): HermesFeatureSupport {
  const browser = recordValue(capabilities.features.browser_extension_control);
  return {
    sessionContinuity: capabilities.features.session_resources === true
      && typeof capabilities.features.session_continuity_header === "string",
    runSteer: capabilities.features.run_steer === true,
    toolProgressEvents: capabilities.features.tool_progress_events === true,
    sessionChat: capabilities.features.session_chat === true,
    browserControl: browser?.enabled === true,
  };
}

export class HermesClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: FetchLike;
  private readonly declaredToolsets: HermesToolset[];

  constructor(options: HermesClientOptions) {
    this.baseUrl = normalizedBaseUrl(options.baseUrl || DEFAULT_BASE_URL);
    this.apiKey = options.apiKey.trim();
    if (!this.apiKey) throw new HermesClientError("invalid-config", "Hermes bearer token is required");
    if (!/^[\x21-\x7e]+$/.test(this.apiKey)) {
      throw new HermesClientError("invalid-config", "Hermes bearer token must contain visible ASCII characters only");
    }
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl || fetch;
    this.declaredToolsets = options.declaredToolsets || [];
  }

  async probe(signal?: AbortSignal): Promise<HermesProbeResult> {
    const health = await this.requestJson("/health", { method: "GET" }, signal).then(parseHealth);
    if (health.status !== "ok" || health.platform !== "hermes-agent") {
      throw new HermesClientError("incompatible", "The local service is not a ready Hermes Agent runtime");
    }
    const capabilities = await this.requestJson("/v1/capabilities", { method: "GET" }, signal).then(parseCapabilities);
    const reportedToolsets = await this.requestJson("/v1/toolsets", { method: "GET" }, signal).then(parseToolsets);
    const toolsets = [...reportedToolsets];
    for (const declared of this.declaredToolsets) {
      const existing = toolsets.find((toolset) => toolset.name === declared.name);
      if (existing) {
        existing.enabled ||= declared.enabled;
        existing.tools = [...new Set([...existing.tools, ...declared.tools])];
      } else {
        toolsets.push({ ...declared, tools: [...declared.tools] });
      }
    }
    const compatibility = assessHermesCompatibility(capabilities);
    return { health, capabilities, toolsets, compatibility };
  }

  async assertCompatible(signal?: AbortSignal): Promise<HermesProbeResult> {
    const result = await this.probe(signal);
    if (!result.compatibility.compatible) {
      throw new HermesClientError(
        "incompatible",
        `Hermes runtime is incompatible: ${result.compatibility.issues.join("; ")}`,
      );
    }
    return result;
  }

  async startRun(request: HermesRunRequest, signal?: AbortSignal): Promise<HermesRunStart> {
    const hasInput = typeof request.input === 'string' ? !!request.input.trim()
      : request.input.some(message => message.content.some(part => part.type === 'text' ? !!part.text.trim() : !!part.image_url.url));
    if (!hasInput) throw new HermesClientError("invalid-config", "Hermes run input is required");
    if (!request.sessionId.trim() || !request.sessionKey.trim()) {
      throw new HermesClientError("invalid-config", "Hermes session ID and session key are required");
    }
    const headers: Record<string, string> = { "X-Hermes-Session-Key": request.sessionKey };
    if (isCanvasProfileUrl(this.baseUrl)) headers['Idempotency-Key'] = randomUUID();
    persistProjectBoardBinding(request);
    const init = {
      method: "POST",
      headers,
      body: JSON.stringify({
        input: request.input,
        session_id: request.sessionId,
        ...(request.instructions ? { instructions: request.instructions } : {}),
        ...(request.model ? { model: request.model } : {}),
        ...(request.provider ? { provider: hermesModelProvider({ provider: request.provider, model: request.model || '', apiType: request.apiType, baseUrl: request.baseUrl }) } : {}),
        ...(request.reasoningEffort && request.reasoningEffort !== 'default'
          ? { model_options: { reasoning: { effort: isAstraModel(request.model || '') ? astraEffort(request.reasoningEffort) : request.reasoningEffort } } } : {}),
        ...(request.baseUrl ? { base_url: request.baseUrl } : {}),
        ...(request.apiKey ? { api_key: request.apiKey } : {}),
        ...(request.conversationHistory ? { conversation_history: request.conversationHistory } : {}),
      }),
    };
    const value = await submitHermesRun(() => this.requestJson("/v1/runs", init, signal), signal);
    const root = recordValue(value);
    const runId = stringValue(root?.run_id);
    const status = stringValue(root?.status);
    if (!runId || !status) throw new HermesClientError("invalid-response", "Hermes run start response is invalid");
    assertRunId(runId);
    return { runId, status };
  }

  async getRun(runId: string, signal?: AbortSignal): Promise<HermesRunStatus> {
    assertRunId(runId);
    const status = parseRunStatus(await this.requestJson(`/v1/runs/${runId}`, { method: "GET" }, signal));
    if (status.runId !== runId) throw new HermesClientError('invalid-response', 'Hermes returned the status of another run');
    return status;
  }

  async streamRun(
    runId: string,
    onEvent: (event: HermesRunEvent) => void | Promise<void>,
    signal?: AbortSignal,
  ): Promise<HermesRunStatus> {
    assertRunId(runId);
    const response = await this.request(`/v1/runs/${runId}/events`, {
      method: "GET",
      headers: { accept: "text/event-stream" },
    }, signal, 0);
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.toLowerCase().startsWith("text/event-stream")) {
      throw new HermesClientError("invalid-response", "Hermes run events response is not SSE");
    }
    if (!response.body) throw new HermesClientError("invalid-response", "Hermes run events response has no body");
    await consumeHermesSse(response.body, onEvent);
    const status = await this.getRun(runId, signal);
    if (!TERMINAL_STATES.has(status.status)) {
      throw new HermesClientError("invalid-response", `Hermes event stream ended while run is ${status.status}`);
    }
    return status;
  }

  async stopRun(runId: string, signal?: AbortSignal): Promise<HermesRunStatus> {
    assertRunId(runId);
    const value = await this.requestJson(`/v1/runs/${runId}/stop`, { method: "POST", body: "{}" }, signal);
    const root = recordValue(value);
    if (root?.run_id && root.status) return parseRunStatus(value);
    return this.getRun(runId, signal);
  }

  async respondRunApproval(runId: string, requestId: string, choice: 'once' | 'deny', signal?: AbortSignal): Promise<void> {
    assertRunId(runId);
    if (!requestId.trim() || requestId.length > 256) throw new HermesClientError('invalid-config', 'Hermes approval request ID is invalid');
    await this.requestJson(`/v1/runs/${runId}/approval`, {
      method: 'POST', body: JSON.stringify({ request_id: requestId, choice }),
    }, signal);
  }

  async steerRun(runId: string, input: string, signal?: AbortSignal): Promise<HermesRunSteer> {
    assertRunId(runId);
    const text = input.trim();
    if (!text) throw new HermesClientError("invalid-config", "Hermes steer input is required");
    if (text.length > 20_000) throw new HermesClientError("invalid-config", "Hermes steer input is too long");
    const value = await this.requestJson(`/v1/runs/${runId}/steer`, {
      method: "POST",
      body: JSON.stringify({ input: text }),
    }, signal);
    const root = recordValue(value);
    if (root?.object !== 'hermes.run.steer' || root.run_id !== runId || typeof root.accepted !== 'boolean') {
      throw new HermesClientError('invalid-response', 'Hermes 未确认追加到当前任务，请核对聊天记录。');
    }
    return { runId, accepted: root.accepted };
  }

  /**
   * Forward a validated Hermes Desktop settings request to this client's
   * profile-scoped gateway. Used by the isolated upstream Capabilities view;
   * the bearer token remains in Electron main and never enters a renderer.
   */
  async requestDesktopApi(request: HermesDesktopApiRequest, signal?: AbortSignal): Promise<unknown> {
    const path = String(request.path || "");
    if (!path.startsWith("/api/") || path.includes("\\") || /[\r\n]/.test(path)) {
      throw new HermesClientError("invalid-config", "Hermes Desktop API path is invalid");
    }
    const method = request.method || "GET";
    if (!["GET", "POST", "PUT", "DELETE"].includes(method)) {
      throw new HermesClientError("invalid-config", "Hermes Desktop API method is invalid");
    }
    const init: RequestInit = { method };
    if (request.body !== undefined && method !== "GET") init.body = JSON.stringify(request.body);
    const timeout = Number.isFinite(request.timeoutMs)
      ? Math.min(120_000, Math.max(1_000, Number(request.timeoutMs)))
      : this.requestTimeoutMs;
    return await this.requestJson(path, init, signal, timeout);
  }

  private async requestJson(path: string, init: RequestInit, signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
    const response = await this.request(path, init, signal, timeoutMs);
    try {
      return await response.json();
    } catch {
      throw new HermesClientError("invalid-response", "Hermes returned invalid JSON", response.status);
    }
  }

  private async request(
    path: string,
    init: RequestInit,
    externalSignal?: AbortSignal,
    timeoutMs = this.requestTimeoutMs,
  ): Promise<Response> {
    const controller = new AbortController();
    const useExternalSignalDirectly = timeoutMs === 0 && externalSignal !== undefined;
    const onAbort = (): void => controller.abort(externalSignal?.reason);
    if (!useExternalSignalDirectly) {
      if (externalSignal?.aborted) onAbort();
      else externalSignal?.addEventListener("abort", onAbort, { once: true });
    }
    const timer = timeoutMs > 0
      ? setTimeout(() => controller.abort(new Error("Hermes request timed out")), timeoutMs)
      : undefined;
    try {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${this.apiKey}`);
      if (init.body != null && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          ...init,
          headers,
          signal: useExternalSignalDirectly ? externalSignal : controller.signal,
          redirect: "error",
        });
      } catch (error) {
        if (externalSignal?.aborted) throw error;
        if (controller.signal.aborted) {
          throw new HermesClientError("timeout", `Hermes request timed out after ${timeoutMs}ms`);
        }
        throw new HermesClientError("network", error instanceof Error ? error.message : "Hermes network request failed");
      }
      if (!response.ok) {
        const body = await response.json().catch(() => undefined);
        if (path === '/v1/runs' && init.method === 'POST' && response.status === 409 && isCanvasProfileUrl(this.baseUrl) && refusedCanvasRun(body)) {
          throw new CanvasProfileAdmissionRefused();
        }
        const code = response.status === 401 || response.status === 403 ? "unauthorized" : "http";
        throw new HermesClientError(code, errorMessageFromBody(body, response.status), response.status);
      }
      return response;
    } finally {
      if (timer) clearTimeout(timer);
      if (!useExternalSignalDirectly) externalSignal?.removeEventListener("abort", onAbort);
    }
  }
}
