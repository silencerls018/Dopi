// Stable identities preserve existing Hermes conversations across the retired BOT UI.
export function botSessionPrefix(projectId: string, botId: string): string {
  if (!projectId || !botId || [...projectId + botId].some((char) => char === ":" || char.charCodeAt(0) < 32)) throw new Error("BOT 项目或身份无效");
  return `oxlyc:bot:${projectId}:${botId}:`;
}

export function validateBotThreadId(value: unknown): string {
  const id = String(value || "");
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id) || ["__proto__", "constructor", "prototype"].includes(id)) {
    throw new Error("BOT 会话标识无效");
  }
  return id;
}

/** Preserve the original :active conversation while giving each new chat its own Hermes identity. */
export function botExecutionKey(projectId: string, botId: string, rendererKey: string): string {
  const prefix = `oxlyc:workbench:${projectId}:bot:${botId}:`;
  const epoch = rendererKey.startsWith(prefix) ? rendererKey.slice(prefix.length) : "active";
  return botSessionPrefix(projectId, botId) + validateBotThreadId(epoch === "initial" ? "active" : epoch);
}
