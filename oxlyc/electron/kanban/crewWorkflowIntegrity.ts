import { creativeBody, creativeFinalAssignee, departmentLinked } from './creativeWorkflow';
import type { CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes';

function field(task: CrewKanbanTaskRow, name: string): unknown {
  const line = task.body?.match(new RegExp(`^\\s*${name}:\\s*([^\\r\\n]+)`, 'm'));
  if (line) return line[1].trim();
  try {
    const body = JSON.parse(task.body || '{}');
    return body[name] ?? body.crew_brief?.[name];
  } catch { return undefined; }
}

/** Dispatch integrity is independent of the optional editorial acceptance. */
export function validateCrewWorkflowIntegrity(source: CrewKanbanTaskRow, tasks: CrewKanbanTaskRow[]): CrewContractIssue[] {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const parents = (task: CrewKanbanTaskRow) => (task.parents ?? task.parent_ids ?? []).map(id => byId.get(id)).filter(Boolean) as CrewKanbanTaskRow[];
  const isRoot = (task: CrewKanbanTaskRow) => task.assignee === 'film-director'
    && ['root_orchestration', 'director_revision'].includes(String(field(task, 'stage')));
  const roots = [...new Map([source, ...parents(source), ...parents(source).flatMap(parents)]
    .filter(isRoot).map(task => [task.id, task])).values()];
  if (!roots.some(root => field(root, 'task_kind') === 'video_prompt')) return [];
  const fail = (message: string): CrewContractIssue[] => [{ code: 'crew_workflow_integrity', taskId: source.id, path: 'task.parents', message }];
  if (roots.length !== 1) return fail('任务必须属于唯一的本轮导演根卡');
  const root = roots[0];
  if ((root.parents ?? root.parent_ids ?? []).length) return fail('导演根卡不能等待下游草稿；请移除反向依赖');
  const creative = creativeBody(root.body);
  const roles = ['cinematographer', 'gaffer', 'production-designer'];
  const children = tasks.filter(task => departmentLinked(task, root.id, tasks, creative) && roles.includes(task.assignee || ''));
  if (source.id === root.id) {
    const declared = String(field(root, 'required_departments') || '');
    const required = declared.includes('production-designer') ? roles : roles.slice(0, 2);
    if (required.some(role => children.filter(task => task.assignee === role).length !== 1)
      || roles.some(role => children.filter(task => task.assignee === role).length > 1)) {
      return fail('导演须创建同轮表演和摄影卡；只有声明资产制作时才必须派发美术卡');
    }
    const expected = children.filter(task => task.assignee !== 'production-designer').map(task => task.id);
    const finals = tasks.filter(task => task.assignee === creativeFinalAssignee(task.body) && field(task, 'stage') === 'final_synthesis'
      && expected.every(id => task.parents?.includes(id)) && task.parents?.every(id => expected.includes(id)
        || id === root.id || children.some(child => child.id === id && child.assignee === 'production-designer')));
    if (finals.length !== 1) return fail('须创建唯一最终组装卡，只依赖本轮摄影和表演卡；美术独立交付');
  } else if (field(source, 'stage') === 'final_synthesis') {
    const all = parents(source);
    const direct = all.filter(task => ['cinematographer', 'gaffer'].includes(task.assignee || ''));
    if (direct.length !== 2 || all.length !== (source.parents ?? source.parent_ids ?? []).length
      || ['cinematographer', 'gaffer'].some(role => direct.filter(task => task.assignee === role).length !== 1)
      || all.some(task => (task.id !== root.id && !departmentLinked(task, root.id, tasks, creative))
        || !['film-director', 'cinematographer', 'gaffer', 'production-designer'].includes(task.assignee || '')
        || task.status !== 'done' || !task.result?.trim())) {
      return fail('最终组装须等待本轮摄影和表演的真实已完成交接');
    }
  } else if (roles.includes(source.assignee || '') && !departmentLinked(source, root.id, tasks, creative)) {
    return fail('部门任务只能依赖当前导演根卡');
  }
  if (creative && source.assignee === 'cinematographer') {
    const actor = parents(source).find(t => t.assignee === 'gaffer');
    if (!actor || actor.status !== 'done' || !actor.result?.trim()) return fail('摄影须等待本轮真实表演交接完成');
  }
  if (creative && field(source, 'stage') === 'final_synthesis') {
    const direct = parents(source), actor = direct.find(t => t.assignee === 'gaffer'), dp = direct.find(t => t.assignee === 'cinematographer');
    if (!actor || !dp?.parents?.includes(actor.id)) return fail('最终摄影和表演必须来自同一条实际依赖链');
  }
  return [];
}
