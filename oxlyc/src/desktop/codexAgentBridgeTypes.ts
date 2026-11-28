export type CodexAgentStatus = {
  installed: boolean; loggedIn: boolean; checkState: 'ready' | 'needs-login' | 'unavailable' | 'error'; message: string;
  enabled: boolean; running: boolean; baseUrl: string; executablePath: string; resolvedPath: string; model: string;
  reasoningEffort?: string;
  models?: string[]; modelOptions?: Array<{ id: string; name: string; description?: string; isDefault?: boolean;
    defaultReasoningEffort?: string; supportedReasoningEfforts?: Array<{ reasoningEffort: string; description?: string }> }>;
};
export type CodexAgentResult = { ok: boolean; error?: string; status?: CodexAgentStatus; reasoningReset?: boolean };
export type CodexAgentBridge = {
  status: (force?: boolean) => Promise<CodexAgentStatus>;
  models: (force?: boolean) => Promise<CodexAgentResult>;
  setEnabled: (enabled: boolean) => Promise<CodexAgentResult>;
  configure: (input: { model?: string; reasoningEffort?: string }) => Promise<CodexAgentResult>;
  login: () => Promise<CodexAgentResult>;
};
