export type WorkBuddyAgentStatus = {
  enabled: boolean; running: boolean; baseUrl: string;
  installed: boolean; loggedIn: boolean; message: string;
  checkState: 'ready' | 'needs-login' | 'unavailable' | 'error';
  executablePath: string; resolvedPath: string; model: string; models?: string[];
  reasoningEffort?: string; reasoningEfforts?: string[];
  modelOptions?: Array<{ id: string; name: string; description?: string }>;
  modelWarning?: string;
};
type WorkBuddyResult = { ok: boolean; error?: string; cancelled?: boolean; status?: WorkBuddyAgentStatus };
export type WorkBuddyAgentBridge = {
  status: (force?: boolean) => Promise<WorkBuddyAgentStatus>;
  setEnabled: (enabled: boolean) => Promise<WorkBuddyResult>;
  login: () => Promise<WorkBuddyResult>;
  configure: (input: { model?: string; executablePath?: string; reasoningEffort?: string }) => Promise<WorkBuddyResult>;
  chooseExecutable: () => Promise<WorkBuddyResult>;
};
