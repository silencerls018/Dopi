import crypto from "node:crypto";
import type { Model, Vendor } from "../../catalog/types";
import type { RoleApiRuntime } from "../../roles/roleProfileStore";
import type { HermesAgentTurnResult } from "./agentRuntime";

export type DirectTextFallbackInput = {
  apiRuntime: RoleApiRuntime;
  prompt: string;
  instructions?: string;
  conversationHistory: Array<{ role: "user" | "assistant"; content: string }>;
  onDelta: (delta: string) => void;
  abortSignal?: AbortSignal;
};

export function isUpstreamConnectionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || "");
  return /connection error|econnreset|econnrefused|fetch failed|failed to fetch|connect(?:ion)? timed out|winerror\s*1005[48]|remote host.*closed|socket hang up/i.test(message);
}

function fallbackPrompt(input: DirectTextFallbackInput): string {
  const history = input.conversationHistory
    .slice(-80)
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`)
    .join("\n\n");
  return [
    input.instructions && `System instructions:\n${input.instructions}`,
    history && `Conversation history:\n${history}`,
    `Current user message:\n${input.prompt}`,
    "Respond as the assistant described by the system instructions. Return only the answer to the user.",
  ].filter(Boolean).join("\n\n");
}

/**
 * Availability fallback for upstream TLS/network failures inside Hermes.
 * It uses the same oxlyc text path that already passed provider verification.
 */
export async function runDirectTextFallback(input: DirectTextFallbackInput): Promise<HermesAgentTurnResult> {
  if (input.apiRuntime.provider === 'openai-codex') {
    throw new Error('Codex 登录通道需要 Hermes 原生会话，请重试连接。');
  }
  const { streamTextTask } = await import("../streamTextTask");
  const timestamp = new Date().toISOString();
  const vendorKey = "oxlyc-hermes-network-fallback";
  const vendor: Vendor = {
    key: vendorKey,
    name: "oxlyc Hermes network fallback",
    enabled: true,
    baseUrlHint: input.apiRuntime.baseUrl,
    authType: input.apiRuntime.provider === "anthropic" ? "x-api-key" : "bearer",
    providerKind: input.apiRuntime.provider === "anthropic" ? "anthropic" : input.apiRuntime.apiType || "openai-compatible",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const model: Model = {
    vendorKey,
    modelKey: input.apiRuntime.model,
    modelAlias: input.apiRuntime.model,
    labelZh: input.apiRuntime.model,
    kind: "text",
    enabled: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const prompt = fallbackPrompt(input);
  let delivered = false;
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await streamTextTask(
        {
          vendor,
          model,
          apiKey: input.apiRuntime.apiKey,
          prompt,
          temperature: 0.7,
          maxTokens: 8_192,
        },
        {
          abortSignal: input.abortSignal,
          onDelta: (delta) => {
            delivered = true;
            input.onDelta(delta);
          },
        },
      );
      return {
        id: `oxlyc-fallback-${crypto.randomUUID()}`,
        text: result.text,
        finishReason: "stop",
      };
    } catch (error) {
      lastError = error;
      if (delivered || input.abortSignal?.aborted || attempt === 1) throw error;
    }
  }
  throw lastError;
}
