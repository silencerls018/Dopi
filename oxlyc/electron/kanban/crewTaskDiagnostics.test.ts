import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { attachCrewTaskDiagnostics } from './crewTaskDiagnostics';
import { attachAgentDiagnostics, summarizeAgentStatus } from './agentWorkStatus';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-diagnostic-')); roots.push(root);
  fs.mkdirSync(path.join(root, 'delivery-diagnostics'));
  const agents = summarizeAgentStatus([
    { id: 't_root', title: '导演方案', assignee: 'film-director', status: 'blocked', started_at: 100 },
    { id: 't_camera', title: '摄影', assignee: 'cinematographer', status: 'todo', body: 'root_task_id: t_root' },
  ]);
  const data = { schema: 'crew-delivery-diagnostic/v1', taskId: 't_root', runId: 1, startedAt: 100,
    updatedAt: 101000, stage: '导演方案', summary: '导演方案未通过：站位表缺少林夏。草稿已保留。', stopped: true, draftSaved: true };
  const save = () => fs.writeFileSync(path.join(root, 'delivery-diagnostics/t_root.json'), JSON.stringify(data));
  save();
  return { root, agents, data, save };
}
describe('project/task/run-scoped delivery diagnostics', () => {
  it('explains a final waiting for a blocked department even though the director plan is complete', () => {
    const f = fixture();
    const agents = summarizeAgentStatus([
      { id: 't_root', title: '导演方案', assignee: 'film-director', status: 'done' },
      { id: 't_camera', title: '摄影', assignee: 'cinematographer', status: 'blocked', started_at: 100, block_reason: '输出长度上限，草稿未保存' },
      { id: 't_final', title: '最终提示词', assignee: 'film-director', status: 'todo', parents: ['t_camera'], body: 'root_task_id: t_root' },
    ]);
    const result = attachCrewTaskDiagnostics(agents, f.root);
    expect(result.find(a => a.assignee === 'cinematographer')?.diagnostic?.lastError).toBe('输出长度上限，草稿未保存');
    expect(result.find(a => a.assignee === 'film-director')?.tasks.find(t => t.id === 't_final')?.waitingReason).toContain('摄影（t_camera，已暂停，需处理）');
    expect(agents.find(a => a.assignee === 'film-director')?.tasks.find(t => t.id === 't_final')?.waitingReason).toBeUndefined();
  });
  it('shows exact stop reason and explains why departments have not started', () => {
    const f = fixture();
    const result = attachCrewTaskDiagnostics(f.agents, f.root);
    expect(result.find(a => a.assignee === 'film-director')?.diagnostic).toMatchObject({ phase: 'blocked', lastError: f.data.summary });
    const camera = result.find(a => a.assignee === 'cinematographer')!;
    expect(camera.diagnostic).toMatchObject({ phase: 'waiting', lastError: undefined });
    expect(camera.tasks[0].waitingReason).toContain('t_root');
    expect(camera.tasks[0].status).toBe('todo');
    expect(f.agents[0].tasks[0].deliveryDiagnostic).toBeUndefined();
  });
  it('does not show other-board, previous-run, completed-task or damaged reports', () => {
    const f = fixture();
    expect(attachCrewTaskDiagnostics(f.agents, path.join(f.root, 'other'))[0].tasks[0].deliveryDiagnostic).toBeUndefined();
    const director = f.agents.find(a => a.assignee === 'film-director')!;
    director.tasks[0].currentRunId = 2;
    expect(attachCrewTaskDiagnostics(f.agents, f.root).find(a => a.assignee === 'film-director')?.tasks[0].deliveryDiagnostic).toBeUndefined();
    director.tasks[0].currentRunId = null;
    director.tasks[0].status = 'done';
    expect(attachCrewTaskDiagnostics(f.agents, f.root).find(a => a.assignee === 'film-director')?.tasks[0].deliveryDiagnostic).toBeUndefined();
    director.tasks[0].status = 'blocked';
    fs.writeFileSync(path.join(f.root, 'delivery-diagnostics/t_root.json'), '{');
    expect(() => attachCrewTaskDiagnostics(f.agents, f.root)).not.toThrow();
  });
  it('does not import a shared profile error into a project task without a worker log', () => {
    const f = fixture();
    const logRoot = path.join(f.root, '.hermes/profiles/cinematographer/logs');
    fs.mkdirSync(logRoot, { recursive: true });
    fs.writeFileSync(path.join(logRoot, 'agent.log'), '2026-09-13 12:00:00 ERROR agent.tool_executor: Tool old_task returned error');
    const result = attachAgentDiagnostics(f.agents, { homeDir: f.root, workerLogsRoot: path.join(f.root, 'logs') });
    expect(result.every(a => !a.diagnostic?.lastError && !a.diagnostic?.events?.length)).toBe(true);
  });
});
