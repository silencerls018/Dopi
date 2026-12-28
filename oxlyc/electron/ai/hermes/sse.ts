import { HermesClientError, type HermesRunEvent } from "./types";

type HermesRawEvent = Record<string, unknown> & { event?: unknown; run_id?: unknown };

function textValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function normalizeHermesRunEvent(value: unknown): HermesRunEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HermesClientError("invalid-response", "Hermes SSE event is not a JSON object");
  }
  const raw = value as HermesRawEvent;
  const event = textValue(raw.event);
  if (!event) throw new HermesClientError("invalid-response", "Hermes SSE event has no event type");
  const runId = textValue(raw.run_id) || "";
  const pending = typeof raw.pending_steer === 'string' && raw.pending_steer ? { pendingSteer: raw.pending_steer } : {};

  switch (event) {
    case "message.delta":
      return { type: "content", runId, delta: textValue(raw.delta) || "" };
    case "reasoning.available":
      return { type: "reasoning", runId, text: textValue(raw.text) || "" };
    case "tool.started":
      return {
        type: "tool-started",
        runId,
        tool: textValue(raw.tool),
        preview: textValue(raw.preview),
      };
    case "tool.completed":
      return {
        type: "tool-completed",
        runId,
        tool: textValue(raw.tool),
        duration: numberValue(raw.duration),
        error: raw.error === true,
      };
    case "approval.request":
      return { type: "approval-request", runId, request: { ...raw } };
    case "approval.responded":
      return {
        type: "approval-responded",
        runId,
        choice: textValue(raw.choice),
        resolved: numberValue(raw.resolved),
      };
    case "run.completed":
      return {
        type: "completed",
        runId,
        ...pending,
        output: textValue(raw.output) || "",
        usage: recordValue(raw.usage),
      };
    case "run.failed":
      return { type: "failed", runId, error: textValue(raw.error) || "Hermes run failed", ...pending };
    case "run.cancelled":
      return { type: "cancelled", runId, ...pending };
    case "subagent.start":
    case "subagent.complete":
      return {
        type: "subagent",
        runId,
        phase: event === "subagent.start" ? "start" : "complete",
        detail: { ...raw },
      };
    default:
      return { type: "unknown", runId: runId || undefined, event, detail: { ...raw } };
  }
}

function parseData(lines: string[]): HermesRunEvent | undefined {
  const data = lines
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /, ""))
    .join("\n")
    .trim();
  if (!data || data === "[DONE]") return undefined;
  try {
    return normalizeHermesRunEvent(JSON.parse(data));
  } catch (error) {
    if (error instanceof HermesClientError) throw error;
    throw new HermesClientError("invalid-response", "Hermes SSE event contains invalid JSON");
  }
}

export async function consumeHermesSse(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: HermesRunEvent) => void | Promise<void>,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const drain = async (final: boolean): Promise<void> => {
    buffer = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const frames = buffer.split("\n\n");
    buffer = final ? "" : frames.pop() || "";
    for (const frame of frames) {
      const event = parseData(frame.split("\n"));
      if (event) await onEvent(event);
    }
    if (final && buffer.trim()) {
      const event = parseData(buffer.split("\n"));
      if (event) await onEvent(event);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      buffer += decoder.decode(value, { stream: true });
      await drain(false);
    }
    buffer += decoder.decode();
    await drain(true);
  } finally {
    reader.releaseLock();
  }
}
