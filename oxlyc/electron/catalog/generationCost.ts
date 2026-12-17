import type { TaskRequest } from "../runtime";
import type { GenerationCost, GenerationCostRequest } from "../shared/generationCost";
import { tapnowPricePreview } from "./tapnowPricePreview";

export async function previewGenerationCost(payload: GenerationCostRequest): Promise<GenerationCost> {
  const { vendor, variants } = payload || {};
  const none = { state: "unavailable" as const };
  if (
    !Number.isInteger(variants) ||
    variants < 1 ||
    variants > 8 ||
    !payload.request ||
    typeof payload.request !== "object"
  )
    return none;
  const request = payload.request as TaskRequest;
  if (typeof request.prompt !== "string" || !request.extras?.modelKey) return none;
  try {
    if (vendor === "tapnow") return await tapnowPricePreview(request, variants, payload.sendInputs === true);
    if (vendor === "updream") {
      const { updreamPricePreview } = await import("./updreamPricePreview");
      return (await updreamPricePreview(request, variants)) ?? none;
    }
    if (vendor === "oiioii") {
      const { oiioiiPricePreview } = await import("./oiioiiPricePreview");
      const result = await oiioiiPricePreview(request, variants);
      if (result) return { state: "price", ...result, variants, amount: result.amount * variants };
    }
    if (vendor === "runninghub") {
      const { runningHubPricePreview } = await import("./runninghubPricePreview");
      const result = await runningHubPricePreview(request);
      if (result) {
        // A single promotional call is not a promise that all variants are free.
        if (result.free && variants > 1 && (result.remainingFree ?? 0) < variants) return none;
        return { state: "price", unit: result.unit, free: result.free, variants, amount: result.amount * variants };
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Never forward a URL, account data or raw provider errors through the tooltip.
    if (
      vendor === "tapnow" &&
      message.length <= 120 &&
      /TapNow/.test(message) &&
      !/https?:|Bearer|token|[a-zA-Z0-9_]{32}/i.test(message)
    )
      return { ...none, message };
  }
  return none;
}
