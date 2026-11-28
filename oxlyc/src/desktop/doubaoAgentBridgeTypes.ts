export type DoubaoAgentStatus = {
  installed: boolean; loggedIn: boolean; checkState: 'ready' | 'needs-login' | 'unavailable' | 'error'; message: string;
  enabled: boolean; running: boolean; baseUrl: string; executablePath: string; resolvedPath: string; model: string;
  models: string[]; modelOptions: Array<{ id: string; name: string; isDefault?: boolean; description?: string }>;
  version?: string; reasoningEffort?: string;
};
type Result = { ok: boolean; error?: string; status?: DoubaoAgentStatus };
export type DoubaoAgentBridge = {
  status: (force?: boolean) => Promise<DoubaoAgentStatus>;
  models: (force?: boolean) => Promise<Result>;
  configure: (input: {model?: string}) => Promise<Result>;
  setEnabled: (enabled: boolean) => Promise<Result>;
  login: () => Promise<Result>;
};
