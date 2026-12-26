// 按 catalog 里的 Vendor/Model 造一个 AI SDK LanguageModelV1。
//
// 单一真相源(P1):对话引擎(agentChatV2)与文本任务引擎(streamTextTask)都从这里取
// 模型构造,不再各写一份「vendor → baseURL/headers → buildAiSdkModel」的拼装。
import type { LanguageModelV1 } from "ai";
import { buildAiSdkModel, type BuildAiSdkModelInput } from "./buildAiSdkModel";
import { endpoint } from "../vendorEndpoint";
import { extractVendorExtraHeaders, normalizeProviderKind } from "../catalog/catalogStore";
import type { Model, Vendor } from "../catalog/types";
import { isLegacyNativeTextVendor } from "../shared/legacyNativeTextBridge";

// Match resolveCatalogTextApi's SDK placeholder for explicitly keyless text servers.
// Media adapters and account bridges have their own connection and credential checks.
function acceptsKeylessText(vendor: Vendor, model: Model): boolean {
  if (vendor.authType !== "none" || model.kind !== "text" || isLegacyNativeTextVendor(vendor.key)) return false;
  const base = vendor.baseUrlHint?.trim() || "";
  if (!/^https?:\/\/[^/\s]/i.test(base)) return false;
  try {
    const url = new URL(base);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function buildLanguageModelForVendor(vendor: Vendor, model: Model, apiKey: string,
  options?: Pick<BuildAiSdkModelInput, 'redactDiagnostics' | 'responsesToolContext'>): LanguageModelV1 {
  const providerKind = normalizeProviderKind(vendor.providerKind);
  // anthropic 系认 baseUrlHint 原样;其余 provider 统一补 /v1（openai-compatible 形状）。
  const baseURL = providerKind === "anthropic"
    ? (vendor.baseUrlHint || "").trim()
    : endpoint(vendor, "/v1");
  const headers = extractVendorExtraHeaders(vendor);
  return buildAiSdkModel({
    kind: providerKind,
    baseURL,
    apiKey: !apiKey?.trim() && acceptsKeylessText(vendor, model) ? "no-key-required" : apiKey,
    modelId: model.modelAlias || model.modelKey,
    ...(options?.redactDiagnostics && { redactDiagnostics: true }),
    ...(options?.responsesToolContext && { responsesToolContext: options.responsesToolContext }),
    ...(headers ? { headers } : {}),
  });
}
