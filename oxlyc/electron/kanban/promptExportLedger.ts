// Historical delivery receipts remain readable after the automatic exporter was retired.
import fs from 'node:fs';
import { writeFileAtomicVerified } from './promptExport';
import type { PromptExportArtifactLedger, PromptExportDestinationLedger, PromptExportDestinationSnapshot, PromptExportLedger, PromptExportLedgerEntry, PromptExportStatusSnapshot, PromptExportTaskSnapshot } from './promptExportLedgerTypes';
export type * from './promptExportLedgerTypes';


function emptyLedger(): PromptExportLedger {
  return { schema: "prompt-export-ledger/v2", updatedAt: 0, entries: [] };
}


function validDestination(value: unknown): value is PromptExportDestinationLedger {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const files = record.files;
  const filesValid = files === undefined || (
    Boolean(files) && typeof files === "object" && !Array.isArray(files) &&
    Object.values(files as Record<string, unknown>).every((item) => validArtifactDestination(item))
  );
  return filesValid && (
    typeof record.path === "string" &&
    (record.status === "written" || record.status === "failed") &&
    typeof record.updatedAt === "number" &&
    (record.sha256 === undefined || typeof record.sha256 === "string") &&
    (record.error === undefined || typeof record.error === "string")
  );
}


function validArtifactDestination(value: unknown): value is PromptExportArtifactLedger {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.path === "string" &&
    (record.status === "written" || record.status === "failed") &&
    typeof record.updatedAt === "number" &&
    (record.sha256 === undefined || typeof record.sha256 === "string") &&
    (record.error === undefined || typeof record.error === "string");
}


function normalizeLedgerEntry(value: unknown, legacy: boolean): PromptExportLedgerEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const destinations = record.destinations as Record<string, unknown> | undefined;
  if (!destinations || typeof destinations !== "object" || Array.isArray(destinations)) return null;
  const valid =
    (legacy || typeof record.boardId === "string") &&
    typeof record.taskId === "string" &&
    typeof record.projectId === "string" &&
    typeof record.sessionId === "string" &&
    typeof record.resultHash === "string" &&
    (record.state === "complete" || record.state === "failed" || record.state === "rejected") &&
    (destinations.project === undefined || validDestination(destinations.project)) &&
    (destinations.desktop === undefined || validDestination(destinations.desktop)) &&
    typeof record.attempts === "number" &&
    typeof record.updatedAt === "number" &&
    (record.nextRetryAt === undefined || typeof record.nextRetryAt === "number") &&
    (record.lastError === undefined || typeof record.lastError === "string") &&
    (record.validationVersion === undefined || typeof record.validationVersion === "number");
  if (!valid) return null;
  return {
    ...(record as Omit<PromptExportLedgerEntry, "boardId">),
    boardId: legacy ? "default" : String(record.boardId),
  };
}


export function readPromptExportLedger(filePath: string): {
  ledger: PromptExportLedger;
  valid: boolean;
  migrated: boolean;
} {
  if (!fs.existsSync(filePath)) return { ledger: emptyLedger(), valid: true, migrated: false };
  try {
    const value = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    const legacy = value.schema === "prompt-export-ledger/v1";
    if ((!legacy && value.schema !== "prompt-export-ledger/v2") || !Array.isArray(value.entries)) {
      return { ledger: emptyLedger(), valid: false, migrated: false };
    }
    const entries = value.entries.map((entry) => normalizeLedgerEntry(entry, legacy));
    if (entries.some((entry) => !entry)) return { ledger: emptyLedger(), valid: false, migrated: false };
    return {
      ledger: {
        schema: "prompt-export-ledger/v2",
        updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : 0,
        entries: entries as PromptExportLedgerEntry[],
      },
      valid: true,
      migrated: legacy,
    };
  } catch {
    return { ledger: emptyLedger(), valid: false, migrated: false };
  }
}


function destinationSnapshot(
  entry: PromptExportLedgerEntry,
  kind: "project" | "desktop",
): PromptExportDestinationSnapshot {
  const destination = entry.destinations[kind];
  if (entry.state === "rejected") {
    return {
      path: destination?.path ?? null,
      state: "blocked",
      error: destination?.error ?? entry.lastError,
      updatedAt: destination?.updatedAt,
    };
  }
  if (destination?.status === "written") {
    return { path: destination.path, state: "saved", updatedAt: destination.updatedAt };
  }
  return {
    path: destination?.path ?? null,
    state: "retrying",
    error: destination?.error ?? entry.lastError,
    updatedAt: destination?.updatedAt,
  };
}


/** Read-only renderer projection. It never upgrades a missing/failed ledger destination to saved. */
export function promptExportStatusSnapshot(ledger: PromptExportLedger, projectId?: string): PromptExportStatusSnapshot {
  const tasks = ledger.entries
    .filter((entry) => !projectId || entry.projectId === projectId)
    .map((entry): PromptExportTaskSnapshot => {
      const project = destinationSnapshot(entry, "project");
      const desktop = destinationSnapshot(entry, "desktop");
      const state =
        entry.state === "rejected"
          ? "blocked"
          : project.state === "saved" && desktop.state === "saved"
            ? "saved"
            : "retrying";
      return {
        boardId: entry.boardId,
        taskId: entry.taskId,
        projectId: entry.projectId,
        state,
        destinations: { project, desktop },
        attempts: entry.attempts,
        nextRetryAt: entry.nextRetryAt,
        lastError: entry.lastError,
        updatedAt: entry.updatedAt,
      };
    })
    .sort((left, right) => right.updatedAt - left.updatedAt || left.taskId.localeCompare(right.taskId));
  return {
    updatedAt: tasks.reduce((latest, task) => Math.max(latest, task.updatedAt), 0),
    tasks,
  };
}

/** No timers or generation: mutate only existing receipts during an explicit project reset. */
export function createPromptExportLedgerStore(filePath: string) {
  const getLedger = (): PromptExportLedger => {
    const value = readPromptExportLedger(filePath);
    if (!value.valid) throw new Error('提示词保存记录已损坏，未修改原文件');
    return value.ledger;
  };
  return { getLedger, clearProject(projectId: string): void {
    if (!fs.existsSync(filePath)) return;
    const ledger = getLedger();
    // Historical boards can be shared (v1 used "default"). Only the explicit
    // project identity authorizes removing its receipts across old/new boards.
    const entries = ledger.entries.filter(entry => entry.projectId !== projectId);
    if (entries.length === ledger.entries.length) return;
    const result = writeFileAtomicVerified(filePath, JSON.stringify({ ...ledger, entries, updatedAt: Date.now() }, null, 2) + '\n');
    if (!result.ok) throw new Error('无法清空提示词保存记录：' + result.error);
  } };
}
