export type QoderAgentStatus = {
  enabled: boolean; running: boolean; baseUrl: string;
  installed: boolean; loggedIn: boolean; message: string;
  executablePath: string; resolvedPath: string; model: string; models?: string[];
  reasoningEffort?: string; reasoningEfforts?: string[];
};
type QoderResult = { ok: boolean; error?: string; cancelled?: boolean; status?: QoderAgentStatus };
export type QoderAgentBridge = {
  status: (force?: boolean) => Promise<QoderAgentStatus>;
  setEnabled: (enabled: boolean) => Promise<QoderResult>;
  login: () => Promise<QoderResult>;
  configure?: (input: { model?: string; executablePath?: string; reasoningEffort?: string }) => Promise<QoderResult>;
  chooseExecutable?: () => Promise<QoderResult>;
};
