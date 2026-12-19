import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createPromptExportLedgerStore, readPromptExportLedger, type PromptExportLedgerEntry } from './promptExportLedger';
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
it('leaves failure and validation details intact when resetting another project', () => {
  const target = file();
  const failed = { ...entry('b', 'default'), state: 'failed', attempts: 1, nextRetryAt: 10,
    destinations: { project: { status: 'written', path: 'main.txt', updatedAt: 1 },
      desktop: { status: 'failed', path: 'copy.txt', updatedAt: 2, error: 'locked' } } };
  const rejected = { ...entry('b', 'second'), state: 'rejected', lastError: 'final_result_keys: extra key' };
  fs.writeFileSync(target, JSON.stringify({ schema: 'prompt-export-ledger/v2',
    updatedAt: 3, entries: [entry('a', 'default'), failed, rejected] }));
  const store = createPromptExportLedgerStore(target);
  store.clearProject('a');
  expect(store.getLedger().entries).toEqual([failed, rejected]);
});
