export type WorkflowScope = { projectId: string; canvasId: string; nodeId: string };
export type WorkflowGraph = Record<string, unknown> & { nodes: unknown[] };
export type WorkflowTab = {
  path: string; title: string; graph: WorkflowGraph; initialGraph: WorkflowGraph;
  temporary: boolean; modified: boolean;
  view?: { scale: number; offset: [number, number] };
};
export type WorkflowEditorSession = { version: 1; tabs: WorkflowTab[]; activePath: string };
export type WorkflowOutput = {
  id: string; nodeId: string; filename?: string; subfolder?: string; storageType?: string;
  kind: 'image' | 'video' | 'audio' | 'model3d' | 'text'; text?: string;
  url?: string; assetId?: string; error?: string;
};
export type WorkflowRun = {
  id: string; promptId?: string; baseUrl: string;
  state: 'submitting' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'recoverable' | 'not_found';
  createdAt: number; updatedAt: number; outputs: WorkflowOutput[]; error?: string;
};
export type WorkflowDocument = {
  version: 1; revision: number; baseUrl: string; title: string; graph: WorkflowGraph | null;
  updatedAt: number; runs: WorkflowRun[];
  editorMode?: 'single' | 'tabs';
  editorSession?: WorkflowEditorSession;
  previewVersion?: string;
  serviceRoot?: string;
};
// Canvas polling needs the active graph and tab labels, not every background tab's full graph.
export type WorkflowSnapshot = Omit<WorkflowDocument, 'editorSession'> & { editorOpen: boolean;
  importedFiles?: string[];
  service?: import('./workflowService').WorkflowServiceState;
  previewUrl?: string;
  editorSession?: { version: 1; activePath: string; tabs: Array<Pick<WorkflowTab, 'path' | 'title'>> };
};
export type WorkflowStorage = { directory: string; draftFile: string; savedWorkflows: string; libraries?: Array<{ directory: string; label: string }> };
export type WorkflowBridge = {
  runtime: import('./runtimeContract').RuntimeBridge;
  onChanged: (callback: (scope: WorkflowScope) => void) => () => void;
  read: (scope: WorkflowScope) => Promise<WorkflowSnapshot>;
  storage: (scope: WorkflowScope) => Promise<WorkflowStorage>;
  revealStorage: (scope: WorkflowScope) => Promise<void>;
  connect: (scope: WorkflowScope, baseUrl: string) => Promise<{ version: string; nodeCount: number }>;
  prepare: (scope: WorkflowScope, operation?: 'open' | 'run') => Promise<boolean>;
  startService: (scope: WorkflowScope) => Promise<WorkflowSnapshot>;
  warm: (scope: WorkflowScope) => Promise<void>;
  detach: (scope: WorkflowScope) => Promise<void>;
  open: (scope: WorkflowScope) => Promise<WorkflowSnapshot>;
  run: (scope: WorkflowScope) => Promise<WorkflowSnapshot>;
  cancel: (scope: WorkflowScope, runId: string) => Promise<WorkflowSnapshot>;
  import: (scope: WorkflowScope) => Promise<WorkflowSnapshot>;
  export: (scope: WorkflowScope) => Promise<boolean>;
  personalLibrary: (scope: WorkflowScope) => Promise<{ directory: string; files: Array<{ name: string; size: number }> }>;
  revealPersonalLibrary: (scope: WorkflowScope) => Promise<void>;
  usePersonalWorkflow: (scope: WorkflowScope, name: string) => Promise<WorkflowSnapshot>;
  exportPersonalWorkflow: (scope: WorkflowScope, name: string) => Promise<boolean>;
  refresh: (scope: WorkflowScope) => Promise<WorkflowSnapshot>;
  clone: (scope: WorkflowScope, source: WorkflowScope) => Promise<WorkflowSnapshot>;
};
