import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listAllKanbanTasks, promptExportKanbanMtimeMs, resolvePromptExportKanbanBoard } from './promptExportRuntime';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function tempRoots() { const root=fs.mkdtempSync(path.join(os.tmpdir(),'board-resolution-')); roots.push(root); return {root}; }
it('reads the complete archived-inclusive task list without a UI limit', async () => { const tasks=Array.from({length:11},(_,i)=>({id:'task-'+i})); const calls:string[][]=[]; const actual=await listAllKanbanTasks({runCli:async args=>{calls.push(args);return {code:0,stdout:JSON.stringify(tasks),stderr:''};}}); expect(actual).toEqual(tasks); expect(calls).toEqual([['-m','hermes_cli.main','kanban','list','--archived','--json']]); });
describe("kanban board activity resolution", () => {
  it("watches the selected named board and honors a direct DB override", () => {
    const paths = tempRoots();
    const boardRoot = path.join(paths.root, "kanban", "boards", "crew-a");
    fs.mkdirSync(boardRoot, { recursive: true });
    fs.writeFileSync(path.join(boardRoot, "board.json"), "{}");
    fs.writeFileSync(path.join(boardRoot, "kanban.db"), "db");
    fs.mkdirSync(path.join(paths.root, "kanban"), { recursive: true });
    fs.writeFileSync(path.join(paths.root, "kanban", "current"), "crew-a\n");

    const selected = resolvePromptExportKanbanBoard({
      env: { HERMES_KANBAN_HOME: paths.root },
    });
    expect(selected).toMatchObject({
      boardId: "crew-a",
      databasePath: path.join(boardRoot, "kanban.db"),
    });
    expect(promptExportKanbanMtimeMs(undefined, { HERMES_KANBAN_HOME: paths.root })).toBeGreaterThan(0);

    const pinned = path.join(paths.root, "pinned.db");
    const overridden = resolvePromptExportKanbanBoard({
      env: { HERMES_KANBAN_HOME: paths.root, HERMES_KANBAN_DB: pinned },
    });
    expect(overridden.databasePath).toBe(pinned);
    expect(overridden.boardId).toMatch(/^db-[a-f0-9]{16}$/);
  });
});
