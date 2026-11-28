export type AntigravityAgentStatus = {
  installed: boolean; loggedIn: boolean; checkState: 'ready' | 'needs-login' | 'unavailable' | 'error'; message: string;
  enabled: boolean; running: boolean; baseUrl: string; executablePath: string; resolvedPath: string; model: string;
  /** 本后端永不设置该字段（档位由模型名决定），仅为共用设置面板的读取形状保留。 */
  reasoningEffort?: string;
  models?: string[]; modelOptions?: Array<{ id: string; name: string; description?: string }>;
};
export type AntigravityAgentResult = { ok: boolean; error?: string; status?: AntigravityAgentStatus };
export type AntigravityAgentBridge = {
  status: (force?: boolean) => Promise<AntigravityAgentStatus>;
  models: (force?: boolean) => Promise<AntigravityAgentResult>;
  setEnabled: (enabled: boolean) => Promise<AntigravityAgentResult>;
  configure: (input: { model?: string }) => Promise<AntigravityAgentResult>;
  login: () => Promise<AntigravityAgentResult>;
};
