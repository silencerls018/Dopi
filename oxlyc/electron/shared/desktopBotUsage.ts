export type DesktopBotTokenUsage = {
  available?: boolean; inputTokens: number; outputTokens: number; totalTokens: number;
};

export type DesktopBotUsage = DesktopBotTokenUsage & { roles: Record<string, DesktopBotTokenUsage> };
