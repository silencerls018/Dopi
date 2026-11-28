import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createPromptExportLedgerStore, readPromptExportLedger, promptExportStatusSnapshot, type PromptExportLedgerEntry } from './promptExportLedger';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function file() { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-ledger-')); roots.push(root); return path.join(root, 'ledger.json'); }
function entry(projectId: string, boardId: string): PromptExportLedgerEntry { return { projectId, boardId, taskId: 'same-id', sessionId: 's', resultHash: 'hash', state: 'complete', destinations: {}, attempts: 0, updatedAt: 1 }; }
it('reads legacy receipts without rewriting and migrates missing board identity to default', () => {
 const target = file(); const legacy = { ...entry('a', 'ignored') } as Record<string, unknown>; delete legacy.boardId;
 const bytes = JSON.stringify({ schema: 'prompt-export-ledger/v1', entries: [legacy], updatedAt: 1 }); fs.writeFileSync(target, bytes);
 expect(readPromptExportLedger(target)).toMatchObject({ valid: true, migrated: true, ledger: { schema: 'prompt-export-ledger/v2', entries: [{ boardId: 'default', projectId: 'a' }] } });
 expect(fs.readFileSync(target, 'utf8')).toBe(bytes);
});
it('clears only matching historical receipts and preserves unrelated projects with the same task id', () => {
 const target = file(); fs.writeFileSync(target, JSON.stringify({ schema: 'prompt-export-ledger/v2', updatedAt: 1, entries: [entry('a', 'board-a'),entry('b', 'board-b')] }));
 const store = createPromptExportLedgerStore(target); expect(store.getLedger().entries).toHaveLength(2); store.clearProject('a');
 expect(readPromptExportLedger(target).ledger.entries).toEqual([entry('b', 'board-b')]);
});
it('does not create a missing ledger or overwrite a corrupt existing receipt', () => {
 const target = file(); const store = createPromptExportLedgerStore(target); store.clearProject('a'); expect(fs.existsSync(target)).toBe(false);
 fs.writeFileSync(target, '{broken'); expect(() => store.clearProject('a')).toThrow('已损坏'); expect(fs.readFileSync(target,'utf8')).toBe('{broken');
});
it('preserves another project even when its board and task identities match', () => {
 const target = file();
 const other = entry('b', 'default');
 fs.writeFileSync(target, JSON.stringify({ schema: 'prompt-export-ledger/v2', updatedAt: 1,
   entries: [entry('a', 'default'), entry('a', 'board-a'), other] }));
 createPromptExportLedgerStore(target).clearProject('a');
 expect(readPromptExportLedger(target).ledger.entries).toEqual([other]);
});
it("projects saved, retrying, and validation-blocked states without fabricating paths", () => {
    const snapshot = promptExportStatusSnapshot({
      schema: "prompt-export-ledger/v2",
      updatedAt: 3,
      entries: [
        {
          boardId: "default",
          taskId: "saved",
          projectId: "project-1",
          sessionId: "session",
          resultHash: "a",
          state: "complete",
          destinations: {
            project: { path: "P:/main.txt", status: "written", sha256: "1", updatedAt: 1 },
            desktop: { path: "D:/copy.txt", status: "written", sha256: "1", updatedAt: 1 },
          },
          attempts: 0,
          updatedAt: 1,
        },
        {
          boardId: "default",
          taskId: "retry",
          projectId: "project-1",
          sessionId: "session",
          resultHash: "b",
          state: "failed",
          destinations: {
            project: { path: "P:/main-2.txt", status: "written", sha256: "2", updatedAt: 2 },
            desktop: { path: "D:/copy-2.txt", status: "failed", error: "locked", updatedAt: 2 },
          },
          attempts: 1,
          nextRetryAt: 10,
          lastError: "desktop: locked",
          updatedAt: 2,
        },
        {
          boardId: "default",
          taskId: "blocked",
          projectId: "project-1",
          sessionId: "session",
          resultHash: "c",
          state: "rejected",
          destinations: {},
          attempts: 0,
          lastError: "final_result_keys: extra key",
          updatedAt: 3,
        },
      ],
    });
    expect(snapshot.tasks).toEqual([
      expect.objectContaining({
        taskId: "blocked",
        state: "blocked",
        destinations: {
          project: expect.objectContaining({ state: "blocked", path: null }),
          desktop: expect.objectContaining({ state: "blocked", path: null }),
        },
      }),
      expect.objectContaining({
        taskId: "retry",
        state: "retrying",
        destinations: {
          project: expect.objectContaining({ state: "saved", path: "P:/main-2.txt" }),
          desktop: expect.objectContaining({ state: "retrying", path: "D:/copy-2.txt" }),
        },
      }),
      expect.objectContaining({ taskId: "saved", state: "saved" }),
    ]);
  });
