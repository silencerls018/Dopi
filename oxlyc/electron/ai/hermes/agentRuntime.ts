import { HermesClientError, type HermesRunEvent, type HermesRunRequest, type HermesRunStart, type HermesRunStatus, type HermesRunToolMode, type HermesUserContent } from "./types";
import { desktopT } from "../../i18n";
import { canvasCatalogGuard } from './canvasCatalogGuard';

export type HermesRuntimeClient = {
  startRun: (request: HermesRunRequest, signal?: AbortSignal) => Promise<HermesRunStart>;
  streamRun: (
    runId: string,
    onEvent: (event: HermesRunEvent) => void | Promise<void>,
    signal?: AbortSignal,
  ) => Promise<HermesRunStatus>;
  stopRun: (runId: string, signal?: AbortSignal) => Promise<HermesRunStatus>;
  steerRun?: (runId: string, input: string, signal?: AbortSignal) => Promise<{ runId: string; accepted: boolean }>;
  respondRunApproval?: (runId: string, requestId: string, choice: 'once' | 'deny', signal?: AbortSignal) => Promise<void>;
};

export type HermesAgentTurnInput = {
  prompt: string;
  attachmentContent?: HermesUserContent[];
  instructions?: string;
  canvasCatalogCheck?: { profileHome: string; server: string; tool: string };
  sessionId: string;
  sessionKey: string;
  model?: string;
  provider?: string;
  apiType?: 'openai-responses';
  reasoningEffort?: string;
  baseUrl?: string;
  apiKey?: string;
  workingDirectory?: string;
  kanbanBoard?: string;
  kanbanBoardName?: string;
  projectId?: string;
  crewInput?: HermesRunRequest['crewInput'];
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
  /** Phase 4 工具桥：默认 disabled；生成区传 "oxlyc" 开放画布 MCP 工具。 */
  toolMode?: HermesRunToolMode;
};

export type HermesAgentTurnEvent =
  | { type: "content-delta"; delta: string }
  | { type: "runtime-status"; status: "reasoning" | "tool-running" | "tool-completed" | "tool-error"; label: string }
  | { type: "error"; message: string };

export type HermesAgentTurnResult = {
  id: string;
  text: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  finishReason: "stop";
};

function usageFromStatus(status: HermesRunStatus): HermesAgentTurnResult["usage"] {
  const usage = status.usage;
  if (!usage) return undefined;
  const number = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : 0;
  const promptTokens = number(usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokens);
  const completionTokens = number(usage.output_tokens ?? usage.completion_tokens ?? usage.completionTokens);
  const totalTokens = number(usage.total_tokens ?? usage.totalTokens) || promptTokens + completionTokens;
  return promptTokens || completionTokens || totalTokens
    ? { promptTokens, completionTokens, totalTokens }
    : undefined;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/**
 * Translate one Hermes Runs turn into oxlyc's stable assistant semantics.
 *
 * Hermes retains tool execution and its own approval policy. If it asks for
 * approval, display that exact request and resolve it through the native Runs
 * endpoint; a missing approval surface must never silently approve or hang.
 */
export async function runHermesAgentTurn(
  client: HermesRuntimeClient,
  input: HermesAgentTurnInput,
  hooks: { emit: (event: HermesAgentTurnEvent) => void; abortSignal?: AbortSignal; onRunStart?: (runId: string, status: string) => void;
    onRunEnd?: (runId: string, pendingSteer?: string) => void;
    onApproval?: (request: Record<string, unknown>) => Promise<boolean> },
): Promise<HermesAgentTurnResult> {
  let runId = "";
  let approvalBlocked = false;
  let stopRequested = false;
  let toolStarted = false;
  let contentForwarded = false;
  const check = input.canvasCatalogCheck;
  const guard = check && canvasCatalogGuard(check.profileHome, check.server, check.tool);

  const stop = (): void => {
    if (!runId || stopRequested) return;
    stopRequested = true;
    void client.stopRun(runId).catch(() => {});
  };
  const onAbort = (): void => stop();
  hooks.abortSignal?.addEventListener("abort", onAbort, { once: true });

  try {
    const started = await client.startRun({
      input: input.attachmentContent?.length
        ? [{ role: 'user', content: [{ type: 'text', text: input.prompt }, ...input.attachmentContent] }]
        : input.prompt,
      instructions: guard ? [input.instructions, guard.instruction].filter(Boolean).join('\n\n') : input.instructions,
      sessionId: input.sessionId,
      sessionKey: input.sessionKey,
      model: input.model,
      provider: input.provider,
      apiType: input.apiType,
      reasoningEffort: input.reasoningEffort,
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      workingDirectory: input.workingDirectory,
      kanbanBoard: input.kanbanBoard,
      kanbanBoardName: input.kanbanBoardName,
      projectId: input.projectId,
      crewInput: input.crewInput,
      conversationHistory: input.conversationHistory,
      toolMode: input.toolMode || "disabled",
    }, hooks.abortSignal);
    runId = started.runId;
    hooks.onRunStart?.(runId, started.status);
    if (hooks.abortSignal?.aborted) stop();

    const status = await client.streamRun(runId, async (event) => {
      if (event.runId && event.runId !== runId) return;
      if (event.type === 'completed' || event.type === 'failed' || event.type === 'cancelled') {
        hooks.onRunEnd?.(runId, event.pendingSteer);
      }
      switch (event.type) {
        case "content":
          // A local preflight response may arrive as several SSE chunks. It is
          // diagnostic only, and should not become part of a recovered answer.
          if (!contentForwarded && guard?.hasLocalFailure()) return;
          contentForwarded = true;
          hooks.emit({ type: "content-delta", delta: event.delta });
          return;
        case "reasoning":
          hooks.emit({ type: "runtime-status", status: "reasoning", label: desktopT("agent.hermesReasoning") });
          return;
        case "tool-started":
          toolStarted = true;
          hooks.emit({ type: "runtime-status", status: "tool-running", label: event.tool || desktopT("agent.hermesTool") });
          return;
        case "tool-completed":
          toolStarted = true;
          hooks.emit({ type: "runtime-status", status: event.error ? "tool-error" : "tool-completed", label: event.tool || desktopT("agent.hermesTool") });
          return;
        case "approval-request":
          toolStarted = true;
          if (hooks.onApproval && client.respondRunApproval && typeof event.request.request_id === 'string') {
            const approved = await hooks.onApproval(event.request);
            await client.respondRunApproval(runId, event.request.request_id, approved ? 'once' : 'deny', hooks.abortSignal);
            return;
          }
          approvalBlocked = true;
          stop();
          return;
        case "failed":
          hooks.emit({ type: "error", message: event.error });
          return;
        default:
          return;
      }
    }, hooks.abortSignal);

    if (status.runId !== runId) throw new HermesClientError('invalid-response', 'Hermes 返回了另一个任务的状态。');
    hooks.onRunEnd?.(runId, status.pendingSteer);
    if (approvalBlocked) {
      throw new HermesClientError(
        "incompatible",
        "Hermes requested a tool approval, but Dopi project approvals are not connected yet",
      );
    }
    if (status.status === "failed") {
      throw new HermesClientError("http", status.error || "Hermes run failed");
    }
    if (status.status === "cancelled" || hooks.abortSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (status.status !== "completed") {
      throw new HermesClientError("invalid-response", `Hermes run ended with unexpected status: ${status.status}`);
    }

    guard?.verify(status.output || "", toolStarted || contentForwarded);
    return {
      id: runId,
      text: status.output || "",
      usage: usageFromStatus(status),
      finishReason: "stop",
    };
  } catch (error) {
    if (hooks.abortSignal?.aborted && !isAbortError(error)) throw new DOMException("Aborted", "AbortError");
    throw error;
  } finally {
    if (runId) hooks.onRunEnd?.(runId);
    guard?.dispose();
    hooks.abortSignal?.removeEventListener("abort", onAbort);
  }
}
