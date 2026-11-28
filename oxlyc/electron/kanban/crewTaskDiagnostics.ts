import fs from 'node:fs';
import path from 'node:path';
import type { AgentWorkStatus, AgentTaskDetail } from './agentWorkStatus';
import { formatCrewCreationRatio, readCrewCreationRatio, type CrewToolRatio } from './crewCreationRatio';

export type CrewDeliveryDiagnostic = {
  stage: string; summary: string; stopped: boolean; draftSaved: boolean; updatedAt: number;
  creationRatio?: CrewToolRatio | null;
};

const safeSummary = (value: string) => value.replace(/Bearer\s+[^\s"']+/gi, 'Bearer ***')
  .replace(/(api[_ -]?key\s*[:=]\s*)[^\s,;"']+/gi, '$1***').slice(0, 5000);

/** Best-effort model-progress tool_ratio; never throws or blocks the status UI. */
function readProgressRatio(boardRoot: string, task: AgentTaskDetail): CrewToolRatio | null {
  if (!/^[\w-]{1,128}$/.test(task.id)) return null;
  if (task.currentRunId == null || !Number.isFinite(task.currentRunId)) return null;
  try {
    const file = path.join(boardRoot, 'submission-attempts', `${task.id}-${task.currentRunId}.model-progress.json`);
    if (!fs.existsSync(file) || fs.statSync(file).size > 256 * 1024) return null;
    return readCrewCreationRatio(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

function readDiagnostic(boardRoot: string, task: AgentTaskDetail): CrewDeliveryDiagnostic | undefined {
  if (!/^[\w-]{1,128}$/.test(task.id) || !['running', 'blocked', 'triage'].includes(task.status)) return;
  try {
    const file = path.join(boardRoot, 'delivery-diagnostics', `${task.id}.json`);
    if (fs.statSync(file).size > 512 * 1024) return;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.schema !== 'crew-delivery-diagnostic/v1' || data.taskId !== task.id
      || !task.startedAt || data.startedAt !== task.startedAt
      || (task.currentRunId != null && data.runId !== task.currentRunId)
      || typeof data.summary !== 'string' || typeof data.stage !== 'string'
      || !Number.isFinite(data.updatedAt) || typeof data.stopped !== 'boolean') return;
    return { stage: data.stage.slice(0, 100),
      summary: safeSummary(data.summary),
      updatedAt: data.updatedAt, stopped: data.stopped, draftSaved: data.draftSaved === true,
      creationRatio: readProgressRatio(boardRoot, task) };
  } catch { return; } // Missing or partial diagnostics never break the status UI.
}

/** Same board + task + run only. Never interpret a role's global old error as
 * this task's stop reason, or a saved draft as accepted/final delivery. */
export function attachCrewTaskDiagnostics(agents: AgentWorkStatus[], boardRoot: string): AgentWorkStatus[] {
  const tasks = new Map(agents.flatMap(agent => agent.tasks).map(task => [task.id, task]));
  return agents.map(agent => {
    const enriched = agent.tasks.map(task => {
      const nativeReason = ['blocked', 'triage'].includes(task.status) && task.blockReason?.trim();
      const creationRatio = readProgressRatio(boardRoot, task);
      const deliveryDiagnostic = readDiagnostic(boardRoot, task) ?? (nativeReason ? {
        stage: agent.displayName, summary: safeSummary(nativeReason), stopped: true,
        draftSaved: /^[\w-]{1,128}$/.test(task.id) && fs.existsSync(path.join(boardRoot, 'drafts', `${task.id}.json`)),
        updatedAt: (task.updatedAt ?? task.startedAt ?? task.createdAt ?? 0) * 1000,
        creationRatio,
      } : undefined);
      const rootId = /^root_task_id:\s*([\w-]+)\s*$/m.exec(task.body || '')?.[1];
      const root = rootId && tasks.get(rootId);
      const dependencies = task.parents?.map(id => tasks.get(id)).filter((item): item is AgentTaskDetail => Boolean(item))
        ?? (root ? [root] : []);
      const waitingOn = dependencies.filter(item => !['done', 'archived'].includes(item.status));
      const waitingReason = ['todo', 'ready'].includes(task.status) && waitingOn.length
        ? '尚未开始：等待' + waitingOn.map(item => `${item.title}（${item.id}，${['blocked', 'triage'].includes(item.status) ? '已暂停，需处理' : '尚未交付'}）`).join('、')
          + '。本卡尚未进行模型调用，未生成最终交付。' : undefined;
      return { ...task, deliveryDiagnostic, waitingReason };
    });
    const active = enriched.filter(task => task.status === 'running');
    const report = (active.length ? active : enriched).map(task => task.deliveryDiagnostic).filter(Boolean)
      .sort((a, b) => b!.updatedAt - a!.updatedAt)[0];
    const waiting = !agent.counts.running && enriched.find(task => task.waitingReason)?.waitingReason;
    const ratioNote = formatCrewCreationRatio(report?.creationRatio ?? null);
    return { ...agent, tasks: enriched, diagnostic: report ? {
      ...(agent.diagnostic ?? { phase: 'idle' }), phase: report.stopped ? 'blocked' : 'tool',
      latestActivity: report.summary.split('\n')[0] + (ratioNote ? ` · ${ratioNote}` : ''),
      latestActivityAt: report.updatedAt,
      lastError: report.stopped ? report.summary : undefined,
      lastErrorAt: report.stopped ? report.updatedAt : undefined,
    } : waiting ? { ...(agent.diagnostic ?? { phase: 'idle' }), phase: 'waiting',
      latestActivity: waiting, lastError: undefined, lastErrorAt: undefined } : agent.diagnostic };
  });
}
