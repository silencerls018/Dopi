import crypto from 'node:crypto';
import { closeNativeCanvasResources, hasNativeCanvasWork } from '../ai/nativeCanvas/activity';
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { execHermesPython } from '../ai/hermes/portableRuntimeProcess';
import { clearProjectAgentHistory, hasUnsettledProjectAgentWork, listActiveAgentWork } from '../ai/hermes/agentChatIpc';
import { clearPendingFiles } from '../capabilityCore/workspace/pendingFiles';
import { hermesRoot } from '../ai/hermes/hermesHome';
import { hermesRuntimeManager, resolveManagedHermesLaunch } from '../ai/hermes/runtimeManager';
import { writeJsonFileAtomic } from '../jsonFile';
import { createPromptExportLedgerStore } from '../kanban/promptExportLedger';
import { projectBoardContext } from '../kanban/projectBoard';
import { stopWorkerPython } from '../kanban/stopWorker';
import { projectDirById, readProject, saveProject } from './repository';
import { PROJECT_TASK_RESET_SQL } from './projectTaskResetSql';
import { clearProjectDesktopBotWork, hasProjectDesktopBotWork, hasNativeProjectBotWork } from '../bots/desktopBotWorkState';
import { clearProjectBackgroundBotWork } from '../bots/desktopBotBackground';
import { invalidateProjectBotHome, projectBotHome } from '../bots/projectBotHome';
import { withProjectReset } from './projectResetGuard';
import { assertResetPath, projectHistoryFiles } from './projectHistoryFiles';

export type ProjectTaskResetResult = { projectId: string; deletedTasks: number; backupPath: string; resetAt: number };

export function projectTaskResetAt(projectId: string, homeDir?: string): number {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(projectBoardContext(projectId, { homeDir }).boardRoot, 'task-reset.json'), 'utf8'));
    return value.projectId === projectId && Number.isFinite(value.resetAt) ? value.resetAt : 0;
  } catch { return 0; }
}

type ResetDatabaseRequest = { databasePath: string; backupPath: string; projectId: string; legacy: boolean; restore?: boolean };

export async function resetTaskDatabase(request: ResetDatabaseRequest): Promise<{ deleted: number; taskIds: string[] }> {
  const launch = resolveManagedHermesLaunch();
  if (!launch) throw new Error('无法找到 Hermes 运行环境，未清空任务记录');
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: 'utf-8' };
  if (launch.pythonPathEntry) env.PYTHONPATH = [launch.pythonPathEntry, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  try {
    const result = await execHermesPython(stopWorkerPython(launch), ['-X', 'utf8', '-c', PROJECT_TASK_RESET_SQL, JSON.stringify(request)], {
      cwd: launch.cwd, env, windowsHide: true, shell: false, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
    });
    return JSON.parse(result.stdout.trim());
  } catch (error) {
    throw new Error((error as { stderr?: string }).stderr?.trim().split(/\r?\n/).at(-1) || (error as Error).message || '看板清空失败', { cause: error });
  }
}

/** Task-derived fields only: canvas snapshots, event logs, script, timeline and assets retain their exact values. */
export function clearedTaskPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('项目数据不可用，未清空记录');
  return { ...payload as Record<string, unknown>, directorPromptArchive: [], storyboardPlan: null, storyboardPlanCommitted: false };
}

const resets = new Set<string>();

export async function resetProjectTaskHistory(projectId: string): Promise<ProjectTaskResetResult> {
  const id = String(projectId || '').trim();
  if (!id || id === 'local') throw new Error('请先打开一个已保存的项目');
  if (resets.has(id)) throw new Error('正在清空该项目，请稍候');
  resets.add(id);
  try {
    return await withProjectReset(id, async () => {
      const receipts = createPromptExportLedgerStore(path.join(app.getPath('userData'), 'prompt-export-ledger-v1.json'));
      if (hasNativeCanvasWork(id) || hasProjectDesktopBotWork(id) || hasUnsettledProjectAgentWork(id) || listActiveAgentWork().some((work) => work.projectId === id)) throw new Error('当前项目还有运行中的会话，请先停止，再清空记录');
      const record = readProject(id);
      const root = projectDirById(id);
      if (!record || !root) throw new Error('找不到当前项目，未清空记录');
      await closeNativeCanvasResources(id);
      assertResetPath(root, path.join(root, '.oxlyc', 'hermes-bots-native'));
      if (hasNativeProjectBotWork(root)) throw new Error('当前项目还有运行中的 Hermes 后台会话，请先停止，再清空记录');
      const nativeHome = projectBotHome({ dir: root });
      await hermesRuntimeManager.stopHomeDesktop(nativeHome);
      await clearProjectBackgroundBotWork(id);
      // Closing native servers must not mask a detached department worker.
      if (hasNativeProjectBotWork(root, true)) throw new Error('当前项目还有运行中的 Hermes 后台会话，请先停止，再清空记录');
      clearedTaskPayload(record.payload);
      const backupPath = path.join(root, '.oxlyc', 'task-reset-backups', `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}`);
      assertResetPath(root, backupPath);
      fs.mkdirSync(backupPath, { recursive: true });
      writeJsonFileAtomic(path.join(backupPath, 'project.json'), record);
      writeJsonFileAtomic(path.join(backupPath, 'prompt-export-ledger.json'), receipts.getLedger());
      const conversationsPath = path.join(root, '.oxlyc', 'conversations.json');
      const conversationsBefore = fs.existsSync(conversationsPath) ? await fs.promises.readFile(conversationsPath) : null;
      if (conversationsBefore) await fs.promises.writeFile(path.join(backupPath, 'conversations.json'), conversationsBefore);
      const board = projectBoardContext(id);
      assertResetPath(hermesRoot(), board.boardRoot);
      const history = await projectHistoryFiles(root, backupPath, id, record.payload, board.boardRoot);
      const markerPath = path.join(board.boardRoot, 'task-reset.json');
      const previousMarker = fs.existsSync(markerPath) ? fs.readFileSync(markerPath) : null;
      const databases: ResetDatabaseRequest[] = [
        { databasePath: board.databasePath, backupPath: path.join(backupPath, 'kanban.db'), projectId: id, legacy: false },
        { databasePath: path.join(hermesRoot(), 'kanban.db'), backupPath: path.join(backupPath, 'legacy-kanban.db'), projectId: id, legacy: true },
      ].filter((request) => fs.existsSync(request.databasePath));
      const changed: ResetDatabaseRequest[] = [];
      let saved = false;
      let taskFieldsBefore: Record<string, unknown> | undefined;
      let deletedTasks = 0;
      const resetAt = Date.now();
      try {
        for (const request of databases) {
          const result = await resetTaskDatabase(request);
          changed.push(request);
          deletedTasks += result.deleted;
        }
        await history.apply(() => readProject(id)?.payload);
        // Read only after the background work. Never save the snapshot from before
        // clearing: users can keep moving, adding and editing canvas nodes meanwhile.
        const latest = readProject(id);
        if (!latest) throw new Error('项目已关闭或删除，未写入清空结果');
        taskFieldsBefore = Object.fromEntries(['directorPromptArchive', 'storyboardPlan', 'storyboardPlanCommitted'].map(key => [key, (latest.payload as Record<string, unknown>)[key]]));
        saveProject(id, { ...latest, payload: clearedTaskPayload(latest.payload), updatedAt: Date.now() });
        saved = true;
        writeJsonFileAtomic(conversationsPath, { v: 3, roles: {}, committedProposal: null });
        writeJsonFileAtomic(markerPath, { projectId: id, resetAt });
        receipts.clearProject(id);
        clearProjectDesktopBotWork(id);
        clearProjectAgentHistory(id);
        clearPendingFiles(id);
        invalidateProjectBotHome(nativeHome);
        return { projectId: id, deletedTasks, backupPath, resetAt };
      } catch (error) {
        const recoveryErrors: string[] = [];
        for (const request of changed.reverse()) {
          try { await resetTaskDatabase({ ...request, restore: true }); } catch (restoreError) { recoveryErrors.push(String(restoreError)); }
        }
        try {
          await history.rollback();
          if (saved) {
            const latest = readProject(id);
            if (latest) saveProject(id, { ...latest, payload: { ...latest.payload as Record<string, unknown>, ...taskFieldsBefore } });
          }
          if (conversationsBefore) fs.writeFileSync(conversationsPath, conversationsBefore);
          else if (fs.existsSync(conversationsPath)) fs.unlinkSync(conversationsPath);
          if (previousMarker) fs.writeFileSync(markerPath, previousMarker);
          else if (fs.existsSync(markerPath)) fs.unlinkSync(markerPath);
        } catch (restoreError) { recoveryErrors.push(String(restoreError)); }
        if (recoveryErrors.length) throw new Error(`清空失败，恢复未完成。备份：${backupPath}。${recoveryErrors.join('; ')}`, { cause: error });
        throw error;
      }
    });
  } finally { resets.delete(id); }
}
