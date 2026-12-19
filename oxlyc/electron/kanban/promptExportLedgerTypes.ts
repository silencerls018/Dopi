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
