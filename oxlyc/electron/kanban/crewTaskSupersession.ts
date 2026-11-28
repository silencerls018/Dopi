import { creativeFinalAssignee } from './creativeWorkflow';

type Task = { id: string; assignee?: string | null; body?: string | null; project_id?: string | null; status?: string; created_by?: string | null; parents?: readonly string[] | null };

/** Only explicit, same-project replacement links suppress obsolete failures.
 * Unrelated blocked work remains visible; historical rows are never rewritten. */
export function supersededCrewTaskIds(tasks: readonly Task[]): Set<string> {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const superseded = new Set<string>();
  for (const replacement of tasks) {
    if (!['running', 'todo', 'ready', 'blocked', 'done'].includes(replacement.status || '')) continue;
    const body = replacement.body || '';
    // A shared-plan revision owns the old chain's unresolved conflicts. Keep
    // its genuine blocker visible on the new director card, not on every old
    // department that is now waiting for that same decision.
    const rootId = /^source_root_task_id:\s*([\w-]+)\s*$/m.exec(body)?.[1];
    const root = rootId && byId.get(rootId);
    if (root && replacement.assignee === 'film-director' && /^stage:\s*director_revision\s*$/m.test(body)
      && root.assignee === 'film-director' && root.project_id && root.project_id === replacement.project_id) {
      for (const source of tasks) {
        if (source.status !== 'blocked' || source.project_id !== root.project_id || source.id === replacement.id) continue;
        if (!['cinematographer', 'gaffer', 'production-designer', 'film-director', 'oxlyc-program-assembly'].includes(source.assignee || '')) continue;
        if (/^root_task_id:\s*([\w-]+)\s*$/m.exec(source.body || '')?.[1] === rootId) superseded.add(source.id);
      }
      const belongsTo = (task: Task, root: string) => task.parents?.length === 1 && task.parents[0] === root;
      const finalFor = (candidate: Task, root: string) => candidate.assignee === creativeFinalAssignee(candidate.body)
        && /^stage:\s*final_synthesis\s*$/m.test(candidate.body || '') && candidate.parents?.length === 2
        && candidate.parents.every(id => {
          const parent = byId.get(id);
          return parent && ['cinematographer', 'gaffer'].includes(parent.assignee || '') && belongsTo(parent, root);
        }) && new Set(candidate.parents.map(id => byId.get(id)?.assignee)).size === 2;
      // A completed replacement root + an actual replacement final prove that
      // an old pending final is obsolete even if a model omitted source_final_task_id.
      // Never suppress a running old final, or hide work before handover exists.
      if (replacement.status === 'done' && tasks.some(candidate => candidate.project_id === root.project_id
          && !['archived', 'cancelled', 'failed'].includes(candidate.status || '') && finalFor(candidate, replacement.id))) {
        for (const source of tasks) {
          if (source.project_id === root.project_id && ['todo', 'ready', 'blocked'].includes(source.status || '') && finalFor(source, root.id)) {
            superseded.add(source.id);
          }
        }
      }
    }
    const sources = [
      ...body.matchAll(/^source_final_task_id:\s*([\w-]+)\s*$/gm),
      ...body.matchAll(/^oxlyc-rework\/v1[^\n]*\bsource_task_id=([\w-]+)/gm),
    ].map(match => match[1]);
    for (const id of sources) {
      const source = byId.get(id);
      if (!source || source.id === replacement.id || (source.assignee !== replacement.assignee
        && !(replacement.assignee === 'film-director' && source.assignee === 'oxlyc-program-assembly'
          && /^stage:\s*final_synthesis\s*$/m.test(body)))) continue;
      if (source.project_id && replacement.project_id && source.project_id !== replacement.project_id) continue;
      if (replacement.created_by !== 'oxlyc-production-coordinator' && replacement.assignee !== 'film-director') continue;
      superseded.add(source.id);
    }
  }
  return superseded;
}
