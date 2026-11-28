export type LibtvVideoAction = 'hd' | 'final';
export type LibtvVideoInput = { requestId: string; projectId: string; sourceUrl: string; action: LibtvVideoAction; model?: string };
export type LibtvVideoJob = LibtvVideoInput & {
  state: 'running' | 'success' | 'failed' | 'interrupted';
  startedAt: number;
  canvasUuid?: string;
  nodeId?: string;
  url?: string;
  providerUrl?: string;
  error?: string;
};
export type LibtvVideoModels = { defaultModelKey: string; models: { modelKey: string; modelName: string }[] };
export type LibtvVideoBridge = {
  models: () => Promise<LibtvVideoModels>;
  start: (input: LibtvVideoInput) => Promise<LibtvVideoJob>;
  get: (input: { requestId: string; projectId: string }) => Promise<LibtvVideoJob>;
};
