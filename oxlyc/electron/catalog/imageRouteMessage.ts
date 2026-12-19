/** Shared text signal only. HTTP status, operation and task type decide whether a fallback is safe. */
export function matchesImageRouteDisabledText(text: string): boolean {
  const lower = String(text || "").toLowerCase();
  return lower.includes("not enabled for this group")
    || lower.includes("image generation is not enabled")
    || lower.includes("images api is not enabled")
    || lower.includes("endpoint is disabled")
    || ((lower.includes("分组") || lower.includes("group"))
      && (lower.includes("未开通") || lower.includes("无权限") || lower.includes("not enabled") || lower.includes("no permission")));
}
