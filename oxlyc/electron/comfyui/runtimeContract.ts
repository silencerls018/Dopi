export type RuntimeTarget = 'cuda12' | 'cuda13' | 'directml' | 'cpu';
export type RuntimeArtifact = { url: string; sha256: string; bytes: number };
export type RuntimePackage = RuntimeArtifact & { id: RuntimeTarget; version: string; installedBytes: number; label: string };
export type RuntimeService = { baseUrl: string; version: string; owned: boolean; directory?: string; root?: string; canStop?: boolean; customNodes?: boolean; pid?: number };
export type RuntimeStopResult = { stopped: true; promptIds: string[] } | { stopped: false; running: number; queued: number };
export type LocalRuntimeMode = 'auto' | 'cpu' | 'directml';
export type LocalRuntimeCandidate = { directory: string; python: string | null; models: string[]; layout: string; installationRoot?: string; pythonCandidates?: string[];
  modelPathGroups?: import('./localRuntimeAssets').ModelPathGroup[]; modelConfigs?: string[]; customNodePaths?: string[]; customNodeCount?: number; pathWarnings?: string[]; modelRootReset?: boolean };
export type LocalRuntimeRequest = { directory: string; python?: string; mode?: LocalRuntimeMode; customNodes?: boolean };
export type LocalRuntimeBinding = LocalRuntimeCandidate & { schema: 1; python: string; root: string; port: number; mode: LocalRuntimeMode; customNodes: boolean; customNodesConfigured?: boolean };
export type RuntimeInstalled = { schema: 1; owner: 'oxlyc-comfyui'; root: string; release: string; target: RuntimeTarget; version: string; port: number };
export type RuntimeState = {
  phase: 'idle' | 'downloading' | 'verifying' | 'extracting' | 'installing' | 'starting' | 'ready' | 'stopped' | 'cancelled' | 'failed';
  message: string; received?: number; total?: number; root?: string; baseUrl?: string; logPath?: string;
};
export type RuntimeInspection = {
  selectedLocalDirectory?: string;
  existingInstallations: import('./runtimeDiscovery').ExistingRuntime[];
  discovery?: { limited: boolean; scanned: number; driveCount: number };
  services: RuntimeService[]; installed: RuntimeInstalled | null; state: RuntimeState;
  localInstallation: LocalRuntimeBinding | null;
  supported: boolean; recommended: RuntimeTarget; hardware: string; packages: RuntimePackage[];
  pythonBytes: number; defaultDirectory: string;
};
export type RuntimeBridge = {
  inspect: (address?: string, rescan?: boolean) => Promise<RuntimeInspection>;
  chooseDirectory: () => Promise<string | null>;
  chooseExisting: () => Promise<string | null>;
  choosePython: () => Promise<string | null>;
  inspectLocal: (directory: string, python?: string) => Promise<LocalRuntimeCandidate>;
  rememberLocal: (directory: string, python?: string) => Promise<LocalRuntimeCandidate>;
  useLocal: (request?: LocalRuntimeRequest) => Promise<RuntimeState>;
  install: (root: string, target: RuntimeTarget) => Promise<RuntimeState>;
  start: () => Promise<RuntimeState>;
  stop: (baseUrl: string, confirmed?: boolean) => Promise<RuntimeStopResult>;
  cancel: () => Promise<RuntimeState>;
  state: () => Promise<RuntimeState>;
};
