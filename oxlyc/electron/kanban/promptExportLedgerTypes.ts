import type { FinalPromptArtifactKey } from './promptExport';

export type PromptExportArtifactLedger = {
  path: string;
  status: "written" | "failed";
  sha256?: string;
  error?: string;
  updatedAt: number;
};

export type PromptExportDestinationLedger = PromptExportArtifactLedger & {
  files?: Partial<Record<FinalPromptArtifactKey, PromptExportArtifactLedger>>;
};

export type PromptExportLedgerEntry = {
  boardId: string;
  taskId: string;
  projectId: string;
  sessionId: string;
  resultHash: string;
  state: "complete" | "failed" | "rejected";
  destinations: Partial<Record<"project" | "desktop", PromptExportDestinationLedger>>;
  attempts: number;
  nextRetryAt?: number;
  lastError?: string;
  validationVersion?: number;
  updatedAt: number;
};

export type PromptExportLedger = {
  schema: "prompt-export-ledger/v2";
  updatedAt: number;
  entries: PromptExportLedgerEntry[];
};

export type PromptExportDestinationSnapshot = {
  path: string | null;
  state: "saved" | "retrying" | "blocked";
  error?: string;
  updatedAt?: number;
};

export type PromptExportTaskSnapshot = {
  boardId: string;
  taskId: string;
  projectId: string;
  state: "saved" | "retrying" | "blocked";
  destinations: {
    project: PromptExportDestinationSnapshot;
    desktop: PromptExportDestinationSnapshot;
  };
  attempts: number;
  nextRetryAt?: number;
  lastError?: string;
  updatedAt: number;
};

export type PromptExportStatusSnapshot = {
  updatedAt: number;
  tasks: PromptExportTaskSnapshot[];
};
